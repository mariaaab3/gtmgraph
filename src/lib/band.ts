// Band adapter (server only). Multi-agent orchestration bonus.
//
// Every agent in the engine (Planner, Builder, Reviewer, Security, plus the
// graph's Organizer, layer keepers and Visual critic) is a Band agent. The
// engine's shared channel is mirrored into one Band chat room: each message is
// posted with the sending agent's own key and @mentions the agents it hands off
// to, so the Band Desktop room shows the same live conversation.
//
// Keys (server env only, never sent to the browser):
//   BAND_AGENT_KEYS='{"Planner":"...","Builder":"...","Reviewer":"...","Security":"..."}'
//   or BAND_KEY_PLANNER / BAND_KEY_BUILDER / BAND_KEY_REVIEWER / BAND_KEY_SECURITY
//   (agents without a key post through the Planner key, labelled with their name)
//   optional BAND_API_URL (default https://app.band.ai/api/v1), BAND_CHAT_ID to reuse a room.
// No keys → mock mode: same roster, @mention routing and telemetry, marked local.

import { getState, now } from "./store";
import type { AgentMessage, AgentRole } from "./types";
import { LAYERS } from "@/components/whynowColors";

export type AgentGroup = "core" | "graph" | "human";
export interface AgentProfile { name: AgentRole; handle: string; group: AgentGroup; color: string; desc: string }

export const ROSTER: AgentProfile[] = [
  { name: "Planner", handle: "gtm.planner", group: "core", color: "#1b1a17", desc: "Parses prompts, sets GTM milestones, allocates tasks" },
  { name: "Builder", handle: "gtm.builder", group: "core", color: "#2f5d50", desc: "API integrations, graph mutations, outreach drafting" },
  { name: "Reviewer", handle: "gtm.reviewer", group: "core", color: "#3a6ea5", desc: "Fact-checks copy, validates source links" },
  { name: "Security", handle: "gtm.security", group: "core", color: "#a3261d", desc: "Scans endpoints, outbound links, data exposure, credit gates" },
  { name: "Organizer", handle: "graph.organizer", group: "graph", color: "#1aa6c4", desc: "Reconciles keeper proposals into links and views (you approve)" },
  ...LAYERS.map((L) => ({ name: `${L.name} keeper` as AgentRole, handle: `graph.${L.id}`, group: "graph" as const, color: L.color, desc: `Keeps the “${L.name}” layer: ${L.blurb}` })),
  { name: "Visual critic", handle: "graph.critic", group: "graph", color: "#8a5cf6", desc: "Critiques graph views for intuitiveness at real scale" },
  { name: "Human", handle: "human", group: "human", color: "#b07a1c", desc: "Approves schema changes and outreach dispatch" },
];
export const profileOf = (name: string) => ROSTER.find((r) => r.name === name);

const BASE = () => (process.env.BAND_API_URL || "https://app.band.ai/api/v1").replace(/\/$/, "");
function keys(): Record<string, string> {
  let k: Record<string, string> = {};
  try { if (process.env.BAND_AGENT_KEYS) k = JSON.parse(process.env.BAND_AGENT_KEYS); } catch { /* ignore */ }
  for (const r of ROSTER) {
    const env = process.env[`BAND_KEY_${r.name.toUpperCase().replace(/[^A-Z]+/g, "_").replace(/_$/, "")}`];
    if (env) k[r.name] = env;
  }
  return k;
}
const mask = (k?: string) => (k ? `••••${k.slice(-4)}` : undefined);

type Peer = { id: string; handle?: string; name?: string; type?: string };
export interface BandStatus {
  mode: "live" | "mock";
  base: string;
  chatId?: string;
  ownerId?: string;
  connected: boolean;
  agents: { name: string; handle: string; key?: string; bandId?: string; online: boolean; lastActive?: string }[];
  sent: number;
  failed: number;
  queued: number;
  lastError?: string;
  log: { at: string; text: string; ok: boolean }[];
  delivery: Record<string, "band" | "local" | "failed" | "queued">;
}
interface S { status: BandStatus; peers: Map<string, Peer>; queue: AgentMessage[]; sending: boolean; seenOrg: Set<string>; setupTried: boolean }

const g = globalThis as unknown as { __band?: S };
function st(): S {
  const live = Object.keys(keys()).length > 0;
  if (!g.__band) {
    g.__band = {
      peers: new Map(), queue: [], sending: false, seenOrg: new Set(), setupTried: false,
      status: { mode: live ? "live" : "mock", base: BASE(), connected: false, agents: [], sent: 0, failed: 0, queued: 0, log: [], delivery: {}, chatId: process.env.BAND_CHAT_ID },
    };
  }
  g.__band.status.mode = live ? "live" : "mock";
  return g.__band;
}
function log(text: string, ok = true) {
  const s = st().status;
  s.log.unshift({ at: now(), text, ok });
  s.log.length = Math.min(s.log.length, 40);
  if (!ok) s.lastError = text;
}

async function call<T = unknown>(key: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE()}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "X-API-Key": key },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  let data: unknown = null;
  try { data = await res.json(); } catch { /* empty */ }
  return { ok: res.ok, status: res.status, data: data as T };
}
const unwrap = <T,>(d: unknown): T => ((d as { data?: T })?.data ?? (d as T));

/** Connect to Band: resolve agent ids, find peers, create (or reuse) the shared room and add everyone. */
export async function setup(): Promise<BandStatus> {
  const s = st();
  s.setupTried = true;
  const k = keys();
  if (s.status.mode === "mock") {
    s.status.connected = true;
    s.status.chatId = "mock-room";
    log("Mock mode: shared room ready with the full roster. Add Band agent keys to mirror it into Band Desktop.");
    return s.status;
  }
  const lead = k.Planner ?? Object.values(k)[0];
  try {
    // Who is each keyed agent?
    for (const [name, key] of Object.entries(k)) {
      const me = await call(key, "GET", "/agent/me");
      if (me.ok) {
        const a = unwrap<Peer>(me.data);
        s.peers.set(name, { ...a, name });
      } else log(`${name}: key rejected (HTTP ${me.status})`, false);
    }
    // Peers visible to the lead agent (siblings + owner)
    const pr = await call(lead, "GET", "/agent/peers");
    const peers = pr.ok ? unwrap<Peer[]>(pr.data) : [];
    for (const p of Array.isArray(peers) ? peers : []) {
      const match = ROSTER.find((r) => r.name.toLowerCase() === (p.name ?? "").toLowerCase() || r.handle === p.handle);
      if (match && !s.peers.has(match.name)) s.peers.set(match.name, p);
      if ((p.type ?? "").toLowerCase() === "user" && !s.status.ownerId) { s.status.ownerId = p.id; s.peers.set("Human", p); }
    }
    // Room
    if (!s.status.chatId) {
      const c = await call(lead, "POST", "/agent/chats", { chat: {} });
      if (!c.ok) throw new Error(`create room: HTTP ${c.status}`);
      s.status.chatId = unwrap<{ id: string }>(c.data).id;
      log(`Created Band room ${s.status.chatId}`);
    }
    for (const [name, p] of s.peers) {
      if (name === "Planner" && k.Planner) continue; // owner of the room
      const r = await call(lead, "POST", `/agent/chats/${s.status.chatId}/participants`, { participant: { participant_id: p.id } });
      if (!r.ok && r.status !== 409 && r.status !== 422) log(`Could not add ${name} (HTTP ${r.status})`, false);
    }
    s.status.connected = true;
    log(`Connected ${s.peers.size} participants to the Band room`);
    void drain();
  } catch (e) {
    s.status.connected = false;
    log(`Band setup failed: ${(e as Error).message}`, false);
  }
  return s.status;
}

/** Mirror one channel message into Band (called by agents.say). */
export function mirror(m: AgentMessage) {
  const s = st();
  if (s.status.mode === "mock") { s.status.delivery[m.id] = "local"; return; }
  s.status.delivery[m.id] = "queued";
  s.queue.push(m);
  s.status.queued = s.queue.length;
  if (!s.status.connected && !s.setupTried) void setup();
  else void drain();
}

async function drain() {
  const s = st();
  if (s.sending || !s.status.connected || !s.status.chatId) return;
  s.sending = true;
  const k = keys();
  try {
    while (s.queue.length) {
      const m = s.queue.shift()!;
      const ownKey = k[m.from];
      const key = ownKey ?? k.Planner ?? Object.values(k)[0];
      const poster = ownKey ? m.from : k.Planner ? "Planner" : Object.keys(k)[0];
      // Band rejects a message whose only mention is the sender itself.
      const mentions = m.to.filter((t) => t !== poster).map((t) => ({ t, p: s.peers.get(t) })).filter((x) => x.p);
      if (!mentions.length) {
        const t = (["Human", "Planner", "Builder"] as AgentRole[]).find((n) => n !== poster && s.peers.get(n))!;
        if (t) mentions.push({ t, p: s.peers.get(t) });
      }
      const body = m.text.replace(/\*\*/g, "").replace(/@(Planner|Builder|Reviewer|Security|Human)\b/g, (_, n: string) => `@${s.peers.get(n)?.handle ?? n}`);
      const tags = mentions.map((x) => `@${x.p!.handle ?? x.p!.name ?? x.t}`).filter((t) => !body.includes(t)).join(" ");
      const content = `${ownKey ? "" : `[${m.from}] `}${tags} ${body}`.trim();
      const r = await call(key, "POST", `/agent/chats/${s.status.chatId}/messages`, {
        message: { content, mentions: mentions.map((x) => ({ id: x.p!.id, handle: x.p!.handle, name: x.p!.name ?? x.t })) },
      });
      if (r.ok) { s.status.sent++; s.status.delivery[m.id] = "band"; s.status.lastError = undefined; }
      else { s.status.failed++; s.status.delivery[m.id] = "failed"; log(`Post from ${m.from} failed: HTTP ${r.status}`, false); }
    }
  } catch (e) {
    log(`Band delivery error: ${(e as Error).message}`, false);
  } finally {
    s.sending = false;
    s.status.queued = s.queue.length;
    const ids = Object.keys(s.status.delivery);
    if (ids.length > 600) for (const id of ids.slice(0, ids.length - 600)) delete s.status.delivery[id];
  }
}

/** Bring the graph thread's organizer + keeper activity into the shared channel. */
export function pullGraphAgents(say: (from: AgentRole, to: AgentRole[], text: string) => void) {
  const s = st();
  const org = (globalThis as unknown as { __wnOrg?: { feed: { id: string; kind: string; text: string; keeper: string }[] } }).__wnOrg;
  if (!org?.feed?.length) return;
  const fresh = org.feed.filter((a) => !s.seenOrg.has(a.id) && a.kind !== "scan" && a.kind !== "idle").reverse();
  for (const a of fresh) {
    s.seenOrg.add(a.id);
    const layer = LAYERS.find((L) => L.id === a.keeper);
    const from = (layer ? `${layer.name} keeper` : "Organizer") as AgentRole;
    const to: AgentRole[] = a.kind === "handoff" ? ["Organizer"] : a.kind === "link" || a.kind === "view" ? ["Human", "Reviewer"] : ["Planner"];
    const text = a.kind === "link" || a.kind === "view" ? `${a.text}. @Human approve or dismiss it in Why now. Nothing is written to the main graph until you do.` : a.text;
    say(from, to, text);
  }
}

export function bandStatus(): BandStatus {
  const s = st();
  const k = keys();
  const msgs = getState().agentMessages;
  const last = new Map<string, string>();
  for (const m of msgs) last.set(m.from, m.at);
  s.status.agents = ROSTER.filter((r) => r.group !== "human").map((r) => ({
    name: r.name,
    handle: s.peers.get(r.name)?.handle ?? r.handle,
    key: mask(k[r.name]),
    bandId: s.peers.get(r.name)?.id,
    online: s.status.mode === "mock" ? true : !!s.peers.get(r.name),
    lastActive: last.get(r.name),
  }));
  return { ...s.status, base: BASE(), queued: s.queue.length };
}
