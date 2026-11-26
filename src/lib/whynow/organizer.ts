// Organizer agent. Server-only. It keeps working while the app is open: every
// poll advances it (one step per ~3 s), so it also runs on serverless hosts.
// It reads the key-memory index (top memories per node), proposes new links and
// new views, and never writes to the main model on its own: every proposal is
// schema-checked, then waits for your approval.

import { computeWhyNow, approveInsight, saveView, listViews } from "./neo4j";
import { linkCandidates, viewCandidates, keyMemories, validateInsight, KEY_MEMORIES_CYPHER, type Insight, type ViewCandidate, type SavedView } from "./memory";
import type { WhyNowResult } from "./engine";
import { layerOf, LAYERS } from "@/components/whynowColors";

/** One keeper agent per layer; the organizer reconciles what they propose. */
export const KEEPERS: Record<string, { name: string; color: string }> = {
  ...Object.fromEntries(LAYERS.map((L) => [L.id, { name: `${L.name} keeper`, color: L.color }])),
  organizer: { name: "Organizer", color: "#3ee0ff" },
};
const keeperOf = (res: WhyNowResult, id: string) => { const n = res.graph.nodes.find((x) => x.id === id); return n ? layerOf(n.label) : "organizer"; };

export interface Activity { id: string; at: number; kind: "scan" | "link" | "view" | "idle" | "approved" | "dismissed" | "handoff"; text: string; path: string[]; keeper: string }
export interface Proposal {
  id: string; kind: "link" | "view"; status: "pending" | "approved" | "dismissed"; at: number;
  title: string; detail: string; checks: string[]; insight?: Insight; view?: ViewCandidate; keeper: string;
}
export interface OrganizerState { running: boolean; feed: Activity[]; proposals: Proposal[]; views: SavedView[]; agentPath: string[]; agentKey: string; agentColor: string; keepers: typeof KEEPERS; keyIndexSize: number; keyCypher: string }

type Step = { kind: "scan"; nodeId: string; text: string } | { kind: "link"; c: Insight } | { kind: "view"; v: ViewCandidate };
interface S { running: boolean; feed: Activity[]; proposals: Proposal[]; queue: Step[]; seen: Set<string>; last: number; idle: boolean; keySize: number }
const g = globalThis as unknown as { __wnOrg?: S };
const st = (): S => (g.__wnOrg ??= { running: true, feed: [], proposals: [], queue: [], seen: new Set(), last: 0, idle: false, keySize: 0 });
const STEP_MS = 3000;
const poss = (s: string) => (s.endsWith("s") ? `${s}'` : `${s}'s`);
const nm = (res: WhyNowResult, id: string) => res.graph.nodes.find((n) => n.id === id)?.name ?? id;

function plan(s: S, res: WhyNowResult) {
  const key = keyMemories(res.memories);
  s.keySize = [...key.values()].reduce((a, m) => a + m.length, 0);
  const links = linkCandidates(res.graph, res.memories).filter((c) => !s.seen.has(c.id));
  const views = viewCandidates(res.memories).filter((v) => !s.seen.has(v.id));
  const steps: Step[] = [];
  links.forEach((c, i) => {
    steps.push({ kind: "scan", nodeId: c.a, text: `Reading ${poss(nm(res, c.a))} key memories (${key.get(c.a)?.length ?? 0})` });
    steps.push({ kind: "scan", nodeId: c.b, text: `Comparing with ${nm(res, c.b)}${c.tags.length ? `: shared ${c.tags.join(", ")}` : ""}` });
    steps.push({ kind: "link", c });
    if (i % 2 === 1 && views.length) steps.push({ kind: "view", v: views.shift()! });
  });
  for (const v of views) steps.push({ kind: "view", v });
  s.queue = steps;
}

function push(s: S, a: Omit<Activity, "id" | "at" | "keeper"> & { keeper?: string }) {
  a = { keeper: "organizer", ...a };
  s.feed.unshift({ ...a, keeper: a.keeper ?? "organizer", id: `act_${Date.now().toString(36)}_${s.feed.length}`, at: Date.now() });
  s.feed = s.feed.slice(0, 30);
}

function run(s: S, res: WhyNowResult, step: Step) {
  s.idle = false;
  if (step.kind === "scan") { const k = keeperOf(res, step.nodeId); push(s, { kind: "scan", keeper: k, text: `${KEEPERS[k].name}: ${step.text}`, path: [step.nodeId] }); return; }
  if (step.kind === "link") {
    const c = step.c;
    s.seen.add(c.id);
    const ka = keeperOf(res, c.a), kb = keeperOf(res, c.b);
    if (ka !== kb) push(s, { kind: "handoff", keeper: ka, text: `${KEEPERS[ka].name} → ${KEEPERS[kb].name}: outlining a cross-layer link to ${nm(res, c.b)}`, path: [c.a, c.b] });
    const errs = validateInsight(res.graph, c);
    if (errs.length) { push(s, { kind: "dismissed", text: `Dropped ${nm(res, c.a)} ↔ ${nm(res, c.b)}: ${errs.join("; ")}`, path: [c.a, c.b] }); return; }
    s.proposals.unshift({
      id: c.id, kind: "link", status: "pending", at: Date.now(), insight: c, keeper: ka,
      title: `${nm(res, c.a)} ↔ ${nm(res, c.b)}`, detail: c.reason,
      checks: ["✓ both nodes exist in the main model", "✓ RELATED allowed for these types", `✓ cites ${c.memoryIds.length} memories`, `confidence ${c.confidence.toFixed(2)}`],
    });
    push(s, { kind: "link", keeper: "organizer", text: `Organizer reconciled ${KEEPERS[ka].name}'s proposal. Waiting for you: ${nm(res, c.a)} ↔ ${nm(res, c.b)} (${c.confidence.toFixed(2)})`, path: [c.a, c.b] });

    return;
  }
  const v = step.v;
  s.seen.add(v.id);
  s.proposals.unshift({
    id: v.id, kind: "view", status: "pending", at: Date.now(), view: v, keeper: "organizer",
    title: v.name, detail: `${v.nodeIds.length} nodes share “${v.tag}” in their key memories: ${v.nodeIds.slice(0, 4).map((id) => nm(res, id)).join(", ")}${v.nodeIds.length > 4 ? "…" : ""}`,
    checks: ["✓ read-only view, nothing is written to the main model"],
  });
  push(s, { kind: "view", text: `Proposed a new view: ${v.name}`, path: v.nodeIds.slice(0, 5) });
}

/** Advance the agent by however many steps are due, then return its state. */
export async function organizerTick(): Promise<OrganizerState> {
  const s = st();
  const due = s.running ? Math.min(2, Math.floor((Date.now() - s.last) / STEP_MS)) : 0;
  if (due > 0) {
    const res = await computeWhyNow();
    for (let i = 0; i < due; i++) {
      if (!s.queue.length) plan(s, res);
      const step = s.queue.shift();
      if (step) run(s, res, step);
      else if (!s.idle) { s.idle = true; push(s, { kind: "idle", text: "All caught up. Watching for new memories and conversations.", path: [] }); }
    }
    s.last = Date.now();
  }
  return snapshot(s);
}

async function snapshot(s: S): Promise<OrganizerState> {
  const latest = s.feed[0];
  return {
    running: s.running, feed: s.feed.slice(0, 12), proposals: s.proposals.slice(0, 12), views: await listViews(),
    agentPath: latest?.path ?? [], agentKey: latest?.id ?? "", agentColor: KEEPERS[latest?.keeper ?? "organizer"]?.color ?? "#3ee0ff", keepers: KEEPERS, keyIndexSize: s.keySize, keyCypher: KEY_MEMORIES_CYPHER,
  };
}

export async function organizerAct(action: "approve" | "dismiss" | "pause" | "resume" | "reset", id?: string): Promise<OrganizerState> {
  const s = st();
  if (action === "pause") s.running = false;
  if (action === "resume") { s.running = true; s.last = 0; }
  if (action === "reset") { g.__wnOrg = undefined; return organizerTick(); }
  const p = s.proposals.find((x) => x.id === id);
  if (p && p.status === "pending") {
    if (action === "approve") {
      if (p.insight) await approveInsight(p.insight);
      if (p.view) await saveView({ id: p.view.id, name: p.view.name, q: p.view.q, by: "organizer" });
      p.status = "approved";
      push(s, { kind: "approved", text: p.kind === "link" ? `You approved ${p.title}. Written to the main model as RELATED.` : `You saved the view “${p.title}”.`, path: p.insight ? [p.insight.a, p.insight.b] : [] });
    } else if (action === "dismiss") {
      p.status = "dismissed";
      push(s, { kind: "dismissed", text: `You dismissed ${p.title}. I won't suggest it again.`, path: [] });
    }
  }
  return snapshot(s);
}
