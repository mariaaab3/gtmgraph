// Target layout for search / request views.
//   distance from the centre = match strength (best matches closest to the question)
//   angle                    = why it matched (coloured slices)
//   height                   = recency of the memory that matched
//   colour                   = slice colour, fading to a bright pastel near the white core
import type { WhyNowResult } from "@/lib/whynow/engine";
import type { LensResult } from "@/lib/whynow/memory";
import type { TargetLayout } from "./WhyNowGraph3D";

export const SLICES = [
  { id: "warm", name: "Warm connection", color: "#ffb347" },
  { id: "funding", name: "Funding signal", color: "#ff6b9a" },
  { id: "industry", name: "Industry fit", color: "#4fd18b" },
  { id: "investor", name: "Shared investor", color: "#a98bff" },
] as const;
export type SliceId = (typeof SLICES)[number]["id"];

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
/** Mix a category colour toward white. k = 0 keeps it, k = 1 is white. */
export function pastel(c: string, k: number) {
  const [r, g, b] = hex(c);
  const m = (v: number) => Math.round(v + (255 - v) * k).toString(16).padStart(2, "0");
  return `#${m(r)}${m(g)}${m(b)}`;
}

export function whyMatched(res: WhyNowResult, nodeId: string, path: string[]): SliceId {
  const n = res.graph.nodes.find((x) => x.id === nodeId);
  if (!n) return "industry";
  if (n.label === "Investor" || (n.label === "Person" && n.props.role === "partner")) return "investor";
  const links = res.graph.links;
  const warmHops = path.length > 1 && path.slice(1).every((id, i) => links.some((l) => (l.type === "KNOWS" || l.type === "RELATED") && ((l.source === path[i] && l.target === id) || (l.target === path[i] && l.source === id))));
  if (n.label === "Person" && warmHops) return "warm";
  const company = n.label === "Person" ? links.find((l) => l.type === "WORKS_AT" && l.source === n.id)?.target : n.id;
  const fresh = links.some((l) => l.type === "RAISED" && l.source === company && Number(res.graph.nodes.find((r) => r.id === l.target)?.props.days_ago ?? 999) <= 30);
  if (fresh || n.label === "FundingRound") return "funding";
  return "industry";
}

export function targetLayout(res: WhyNowResult, lens: LensResult, title: string): TargetLayout & { slice: Record<string, SliceId>; strength: Record<string, number> } {
  const rings = [60, 115, 170, 225];
  const pos: TargetLayout["pos"] = {}, tint: TargetLayout["tint"] = {}, slice: Record<string, SliceId> = {}, strength: Record<string, number> = {};
  const max = Math.max(...lens.hits.map((h) => h.score), 1e-6);
  const memById = new Map(res.memories.map((m) => [m.id, m]));
  const per = new Map<SliceId, string[]>();
  for (const h of lens.hits) { const s = whyMatched(res, h.nodeId, h.path); slice[h.nodeId] = s; per.set(s, [...(per.get(s) ?? []), h.nodeId]); }
  const sliceAngle = (s: SliceId) => { const i = SLICES.findIndex((x) => x.id === s); return { a0: (i * Math.PI) / 2, a1: ((i + 1) * Math.PI) / 2 }; };
  for (const h of lens.hits) {
    const s = slice[h.nodeId], { a0, a1 } = sliceAngle(s);
    const peers = per.get(s)!, k = peers.indexOf(h.nodeId);
    const a = a0 + ((k + 1) / (peers.length + 1)) * (a1 - a0);
    // Fit sets the score; reachability (a short, warm path from you) pulls it in.
    const st = 0.75 * (h.score / max) + 0.25 * reach(res, h.path);
    strength[h.nodeId] = +st.toFixed(2);
    const r = 34 + (1 - st) * 150;
    const age = Math.min(...h.memoryIds.map((id) => memById.get(id)?.daysAgo ?? 365), 365);
    pos[h.nodeId] = { x: r * Math.cos(a), y: 4 + 26 * (1 - age / 365), z: -r * Math.sin(a) };
    const color = SLICES.find((x) => x.id === s)!.color;
    tint[h.nodeId] = pastel(color, 0.12 + 0.62 * st);
  }
  // Nodes that only connect hits back to you sit on the outer rim, dimmer, near what they connect.
  const hitSet = new Set(lens.hits.map((h) => h.nodeId));
  const others = lens.nodeIds.filter((id) => !hitSet.has(id));
  others.forEach((id, i) => {
    let a: number;
    if (id === res.you.id) a = -Math.PI / 4; // "you are here", front-right of the rim
    else {
      const near = lens.hits.filter((h) => h.path.includes(id)).map((h) => Math.atan2(-pos[h.nodeId].z, pos[h.nodeId].x));
      a = near.length ? Math.atan2(near.reduce((s, x) => s + Math.sin(x), 0), near.reduce((s, x) => s + Math.cos(x), 0)) + ((i % 3) - 1) * 0.12 : (i / Math.max(1, others.length)) * Math.PI * 2;
    }
    const r = id === res.you.id ? 250 : 205 + (i % 2) * 16;
    pos[id] = { x: r * Math.cos(a), y: id === res.you.id ? 30 : 10, z: -r * Math.sin(a) };
    tint[id] = id === res.you.id ? "#fff4d6" : "#6f7890";
  });
  return { title, pos, tint, rings, slices: SLICES.map((s) => ({ name: s.name, color: s.color, ...sliceAngle(s.id) })), slice, strength, links: centreLinks(res.graph.links, lens, strength) };
}

const WARM = new Set(["KNOWS", "RELATED"]);
/** 1 for a one-hop warm path from you, falling with each hop; colder paths count less. */
export function reach(res: WhyNowResult, path: string[]): number {
  if (path.length < 2) return 0;
  const warm = path.slice(1).every((id, i) => res.graph.links.some((l) => WARM.has(l.type) && ((l.source === path[i] && l.target === id) || (l.target === path[i] && l.source === id))));
  return (warm ? 1 : 0.5) / (path.length - 1);
}

/** Which links matter most between the matches in the centre. Signals show as badges, not lines. */
export const LINK_PRIORITY: Record<string, number> = {
  REPLIED_TO: 1, CONTACTED_VIA: 0.95, KNOWS: 0.9, RELATED: 0.85,
  LED: 0.75, PARTICIPATED_IN: 0.75, INVESTED_IN: 0.75, SITS_ON_BOARD: 0.75, PARTNER_AT: 0.7,
  WORKS_AT: 0.65, PREVIOUSLY_EMPLOYED_AT: 0.6, MATCHED_TO: 0.5, COMPETES_WITH: 0.4, CUSTOMER_OF: 0.4, RAISED: 0.35,
};

/**
 * Links drawn between the centre's nodes: every link on a best path from you, then the
 * highest-priority links among the matches, at most `cap` per node. Returns link id → weight 0..1.
 */
export function centreLinks(links: { id: string; type: string; source: string; target: string; confidence: number }[], lens: LensResult, strength: Record<string, number>, cap = 3): Record<string, number> {
  const inView = new Set(lens.nodeIds);
  const onPath = new Set<string>();
  for (const h of lens.hits) for (let i = 1; i < h.path.length; i++) onPath.add([h.path[i - 1], h.path[i]].sort().join("|"));
  const out: Record<string, number> = {};
  const deg = new Map<string, number>();
  const cand = links.filter((l) => inView.has(l.source) && inView.has(l.target) && l.type in LINK_PRIORITY);
  for (const l of cand) if (onPath.has([l.source, l.target].sort().join("|"))) out[l.id] = 1;
  const rank = (l: (typeof cand)[number]) => LINK_PRIORITY[l.type] * (0.5 + 0.5 * l.confidence) * (0.4 + 0.6 * Math.min(strength[l.source] ?? 0.3, strength[l.target] ?? 0.3));
  for (const l of cand.filter((l) => !(l.id in out)).sort((a, b) => rank(b) - rank(a))) {
    if ((deg.get(l.source) ?? 0) >= cap || (deg.get(l.target) ?? 0) >= cap) continue;
    out[l.id] = +rank(l).toFixed(2);
    deg.set(l.source, (deg.get(l.source) ?? 0) + 1); deg.set(l.target, (deg.get(l.target) ?? 0) + 1);
  }
  return out;
}

// ---- Event view: the event at the core, attendees placed by how worth meeting they are.
import type { Ranked } from "@/lib/whynow/events";
export const EVENT_SLICES = [
  { id: "buyer", name: "Buyer fit", color: "#5ea8ff" },
  { id: "interest", name: "Shared interests", color: "#4fd18b" },
  { id: "warm", name: "Already met", color: "#ffb347" },
  { id: "organizer", name: "Organizers", color: "#a98bff" },
] as const;
export function eventTarget(graph: { nodes: { id: string; label: string }[]; links: { source: string; target: string; type: string }[] }, ranked: Ranked[], eventId: string, title: string): TargetLayout {
  const rings = [60, 115, 170, 225];
  const pos: TargetLayout["pos"] = {}, tint: TargetLayout["tint"] = {};
  const angle = (s: string) => { const i = EVENT_SLICES.findIndex((x) => x.id === s); return { a0: (i * Math.PI) / 2, a1: ((i + 1) * Math.PI) / 2 }; };
  const byId = new Map(ranked.map((r) => [r.id, r]));
  const groups = new Map<string, string[]>();
  for (const n of graph.nodes) {
    const r = byId.get(n.id);
    const s = r ? r.slice : n.label === "Person" || (n.label === "Prospect" && graph.links.some((l) => l.source === n.id && (l.type === "HOSTS" || l.type === "PRESENTS"))) ? "organizer" : null;
    if (s) groups.set(s, [...(groups.get(s) ?? []), n.id]);
  }
  for (const [s, ids] of groups) {
    const { a0, a1 } = angle(s);
    const color = EVENT_SLICES.find((x) => x.id === s)!.color;
    ids.forEach((id, k) => {
      const r = byId.get(id);
      const st = r ? r.score / 100 : 0.55;
      const rad = 30 + (1 - st) * 190 + (k % 2) * 14;
      const a = a0 + ((k + 1) / (ids.length + 1)) * (a1 - a0);
      pos[id] = { x: rad * Math.cos(a), y: r ? 10 + 40 * st : 24, z: -rad * Math.sin(a) };
      tint[id] = pastel(color, 0.12 + 0.62 * st);
    });
  }
  // Companies sit just outside their person; you sit on the rim.
  for (const n of graph.nodes) {
    if (pos[n.id]) continue;
    if (n.id === eventId) { pos[n.id] = { x: 0, y: 0, z: 0 }; tint[n.id] = "#ffffff"; continue; }
    if (n.label === "You") { pos[n.id] = { x: 250 * Math.cos(-Math.PI / 4), y: 30, z: -250 * Math.sin(-Math.PI / 4) }; tint[n.id] = "#fff4d6"; continue; }
    const owner = graph.links.find((l) => l.type === "WORKS_AT" && l.target === n.id)?.source;
    const p = owner ? pos[owner] : undefined;
    if (p) { const d = Math.hypot(p.x, p.z) || 1; pos[n.id] = { x: p.x * (1 + 26 / d), y: p.y - 8, z: p.z * (1 + 26 / d) }; }
    else pos[n.id] = { x: 0, y: -10, z: 240 };
    tint[n.id] = "#6f7890";
  }
  return { title, pos, tint, rings, slices: EVENT_SLICES.map((s) => ({ name: s.name, color: s.color, ...angle(s.id) })) };
}
