import fs from "fs";
import path from "path";
import type { AppState, AuditEntry, ThinkingStep, Actor, AgentRole } from "./types";

const DATA_FILE = path.join(process.cwd(), "data", "state.json");

export const uid = (p = "id") => `${p}_${Math.random().toString(36).slice(2, 10)}`;
export const now = () => new Date().toISOString();

export const DEFAULT_INTAKE = {
  name: "Ledgerline",
  description:
    "Ledgerline is an AI accounts-payable automation platform for mid-market finance teams. It reads invoices from email and EDI, matches them to POs and receipts (3-way match), flags duplicate or fraudulent invoices, and syncs approved bills to NetSuite, Sage Intacct and Microsoft Dynamics.",
  features:
    "AI invoice capture (98% field accuracy), 3-way PO matching, duplicate/fraud detection, approval workflows in Slack/Teams, ERP sync (NetSuite, Sage Intacct, Dynamics 365), vendor portal, SOC 2 Type II.",
  constraints: "Requires a cloud ERP. Not built for companies with < 200 invoices/month. English & Spanish invoices only.",
  customers:
    "Regional food distributor (450 employees) cut AP cost per invoice from $12 to $3. Multi-site dental group closed books 6 days faster. 3PL logistics company caught $240k in duplicate invoices in year one.",
  pricing: "Platform fee $1,500/mo + $0.60 per invoice processed. Typical ACV $30k–$90k. Annual contracts.",
  regionsExcluded: "EU (no GDPR DPA yet), APAC",
  chat: [],
};

function emptyState(): AppState {
  return {
    mode: {
      llm: process.env.ANTHROPIC_API_KEY ? "live" : "mock",
      search: process.env.TAVILY_API_KEY || process.env.SERPER_API_KEY || process.env.APIFY_TOKEN ? "live" : "mock",
      enrich: process.env.HUNTER_API_KEY || process.env.APOLLO_API_KEY ? "live" : "mock",
      billing: process.env.FLEXPRICE_API_KEY ? "flexprice" : "local",
    },
    intake: { ...DEFAULT_INTAKE },
    icp: null,
    expansions: [],
    companies: [],
    people: [],
    competitors: [],
    signals: [],
    nodes: [],
    edges: [],
    insights: [],
    outreach: [],
    leads: [],
    audit: [],
    thinking: [],
    agentMessages: [],
    usage: [],
    credits: {
      balance: Number(process.env.CREDIT_GRANT ?? 500),
      granted: Number(process.env.CREDIT_GRANT ?? 500),
      gatedThreshold: 10,
    },
    telemetry: { tokens: 0, costUsd: 0, llmCalls: 0 },
    busy: null,
  };
}

const g = globalThis as unknown as { __gtmState?: AppState };

export function getState(): AppState {
  if (!g.__gtmState) {
    try {
      if (fs.existsSync(DATA_FILE)) {
        g.__gtmState = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")) as AppState;
        // refresh provider modes from current env
        g.__gtmState.mode = emptyState().mode;
        g.__gtmState.busy = null;
      }
    } catch {
      /* fall through to fresh state */
    }
    if (!g.__gtmState) g.__gtmState = emptyState();
  }
  return g.__gtmState;
}

export function save() {
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(getState(), null, 1));
  } catch {
    /* read-only FS (e.g. serverless) — state stays in memory */
  }
}

export function resetState() {
  g.__gtmState = emptyState();
  save();
  return g.__gtmState;
}

export function audit(actor: Actor, actorName: string, action: string, target?: string, detail?: string) {
  const e: AuditEntry = { id: uid("aud"), at: now(), actor, actorName, action, target, detail };
  getState().audit.unshift(e);
  return e;
}

export function think(agent: AgentRole, kind: ThinkingStep["kind"], text: string) {
  const s = getState();
  s.thinking.unshift({ id: uid("th"), at: now(), agent, kind, text });
  if (s.thinking.length > 400) s.thinking.length = 400;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
