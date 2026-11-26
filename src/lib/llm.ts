import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { getState, think } from "./store";
import { meter } from "./billing";
import type { AgentRole } from "./types";

// Reasoning & synthesis layer. Uses Claude when ANTHROPIC_API_KEY is set,
// otherwise a deterministic heuristic fallback so the demo always runs.

const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
const PRICE_IN = 4 / 1_000_000;
const PRICE_OUT = 20 / 1_000_000;

let client: Anthropic | null = null;
function getClient() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  if (!client) client = new Anthropic();
  return client;
}

export function extractJSON<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : text;
  const start = Math.min(...["{", "["].map((c) => raw.indexOf(c)).filter((i) => i >= 0));
  const end = Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]"));
  return JSON.parse(raw.slice(start, end + 1)) as T;
}

function track(agent: AgentRole, usage: { input_tokens: number; output_tokens: number }) {
  const s = getState();
  const tokens = usage.input_tokens + usage.output_tokens;
  const cost = usage.input_tokens * PRICE_IN + usage.output_tokens * PRICE_OUT;
  s.telemetry.tokens += tokens;
  s.telemetry.costUsd += cost;
  s.telemetry.llmCalls += 1;
  return { tokens, cost };
}

export interface LLMResult<T> {
  data: T;
  tokens: number;
  costUsd: number;
  live: boolean;
  citations?: { url: string; title: string; snippet: string }[];
}

/**
 * Ask Claude for JSON. `webSearch` lets Claude ground the answer with the
 * server-side web_search tool (returns real URLs we keep as citations).
 */
export async function llmJSON<T>(opts: {
  agent: AgentRole;
  task: string;
  system: string;
  prompt: string;
  mock: () => T;
  webSearch?: boolean;
  maxTokens?: number;
  /** Zod schema: sent as a structured-output format (when no web search) and used to validate the reply. */
  schema?: z.ZodType<T>;
}): Promise<LLMResult<T>> {
  const c = getClient();
  if (!c) {
    think(opts.agent, "llm", `[heuristic engine] ${opts.task}`);
    const est = Math.round((opts.prompt.length + 1200) / 4);
    return { data: opts.mock(), tokens: est, costUsd: 0, live: false };
  }
  think(opts.agent, "llm", `[${MODEL}] ${opts.task}${opts.webSearch ? " (with live web search)" : ""}`);
  try {
    const params: Record<string, unknown> = {
      model: MODEL,
      max_tokens: opts.maxTokens ?? 16000,
      system: opts.system + "\n\nRespond with a single JSON object only, no prose before or after it.",
      messages: [{ role: "user", content: opts.prompt }],
      output_config: {
        effort: opts.webSearch ? "medium" : "low",
        ...(opts.schema && !opts.webSearch ? { format: zodOutputFormat(opts.schema) } : {}),
      },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    };
    if (opts.webSearch) params.tools = [{ type: "web_search_20260209", name: "web_search", max_uses: 6 }];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stream = (c.beta.messages as any).stream(params);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const msg: any = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("model declined");
    const { tokens, cost } = track(opts.agent, msg.usage);
    meter("llm_call", 1, { tokens });
    const citations: LLMResult<T>["citations"] = [];
    let text = "";
    for (const b of msg.content) {
      if (b.type === "text") {
        text += b.text;
        for (const ct of b.citations ?? []) {
          if (ct.url) citations.push({ url: ct.url, title: ct.title ?? ct.url, snippet: ct.cited_text ?? "" });
        }
      }
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        for (const r of b.content) citations.push({ url: r.url, title: r.title, snippet: "" });
        meter("search_query", 1);
      }
    }
    let data = extractJSON<T>(text);
    if (opts.schema) {
      const parsed = opts.schema.safeParse(data);
      if (!parsed.success) throw new Error(`schema validation failed: ${parsed.error.issues.slice(0, 3).map((i) => i.path.join(".") + " " + i.message).join("; ")}`);
      data = parsed.data;
      think(opts.agent, "validation", `Response validated against ${opts.task} schema ✓`);
    }
    return { data, tokens, costUsd: cost, live: true, citations };
  } catch (e) {
    think(opts.agent, "validation", `LLM call failed (${(e as Error).message}); using heuristic fallback.`);
    return { data: opts.mock(), tokens: 0, costUsd: 0, live: false };
  }
}
