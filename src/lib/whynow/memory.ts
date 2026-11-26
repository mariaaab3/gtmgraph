// Node memories, the "find" lens and the organizer agent's reasoning.
// Pure TypeScript (runs on the server and in the browser). Neo4j versions of
// every query live next to their in-process twins so both modes agree.
//
// Model in Neo4j:
//   (:Memory {id, text, kind, at, importance, tags, tagText, source, ws})-[:ABOUT]->(any node)
//   (:View {id, name, q, by, ws})                      saved lens
//   (a)-[:RELATED {confidence, warmth, evidence, by:'organizer'}]->(b)   approved organizer link

import type { WNGraph, WNNode } from "./engine";

export type MemoryKind = "note" | "conversation" | "signal" | "fact" | "profile";
export interface Memory { id: string; nodeId: string; text: string; kind: MemoryKind; daysAgo: number; importance: number; tags: string[]; source: string }
export interface SavedView { id: string; name: string; q: string; by: "you" | "organizer" }
export interface Insight { id: string; a: string; b: string; confidence: number; reason: string; tags: string[]; memoryIds: string[] }

type SeedMem = [nodeId: string, text: string, tags: string[], importance: number, daysAgo: number, source: string, kind?: MemoryKind];
// Fictional, like the rest of the seed.
const SEED_MEMORIES: SeedMem[] = [
  ["per_dana_whitfield", "Said on a finance podcast that month-end close takes 12 days and AP is the bottleneck", ["close", "ap", "pain"], 0.9, 21, "podcast"],
  ["per_dana_whitfield", "Spent 4 years in Sysco's finance org before Harborline", ["sysco", "food"], 0.6, 400, "LinkedIn"],
  ["per_dana_whitfield", "First board meeting after the Series B is in 3 weeks. Wants a cost story", ["board", "fundraise"], 0.85, 8, "news"],
  ["per_marco_ruiz", "Runs the Bay Area NetSuite user group on the side", ["netsuite", "community"], 0.75, 60, "meetup page"],
  ["per_marco_ruiz", "Posted the AP Automation Lead job himself", ["ap", "hiring"], 0.7, 6, "job board"],
  ["per_nia_brooks", "Regular at the Bay Area NetSuite user group meetups", ["netsuite", "community"], 0.7, 45, "Nia, on our call"],
  ["per_nia_brooks", "Caught $240k in duplicate invoices with Ledgerline and is happy to talk about it", ["ap", "proof"], 0.85, 20, "CRM"],
  ["per_sam_ortiz", "Gives references happily. Did 2 reference calls for us this year", ["reference", "proof"], 0.8, 12, "CRM"],
  ["per_sam_ortiz", "Sits on the Pacific Food Distributors Association board", ["food", "association"], 0.6, 200, "association site"],
  ["per_carlos_mendez", "Member of the Pacific Food Distributors Association", ["food", "association"], 0.55, 90, "association site"],
  ["per_carlos_mendez", "Hiring a finance systems analyst for the NetSuite AP workflow", ["netsuite", "ap", "hiring"], 0.6, 4, "job board"],
  ["per_lucas_hale", "Hosts a quarterly healthcare CFO roundtable in San Diego", ["healthcare", "cfo", "community"], 0.75, 30, "Lucas, on our QBR"],
  ["per_lucas_hale", "Closed the books 6 days faster after Ledgerline", ["close", "proof"], 0.8, 60, "case study"],
  ["per_jordan_pike", "Attended Lucas Hale's healthcare CFO roundtable last quarter", ["healthcare", "cfo", "community"], 0.7, 70, "event list"],
  ["per_jordan_pike", "Stampli renewal is up in about 60 days. Unhappy with approval routing", ["renewal", "ap", "pain"], 0.8, 15, "review site"],
  ["per_priya_natarajan", "Worked with Dana Whitfield at Sysco for 4 years", ["sysco", "food"], 0.6, 150, "LinkedIn"],
  ["per_priya_natarajan", "New VP Finance at Brightsmile, building a dental finance team", ["healthcare", "hiring"], 0.7, 34, "news"],
  ["per_priya_natarajan", "Told me at the meetup she hates manual invoice coding", ["ap", "pain"], 0.5, 150, "Maya", "note"],
  ["per_elena_park", "Pushes portfolio companies to share finance tooling", ["board", "portfolio"], 0.8, 240, "Maya", "note"],
  ["per_elena_park", "Only met once, at the March portfolio dinner", ["cold"], 0.5, 240, "Maya", "note"],
  ["per_raj_iyer", "Ember Row's healthcare thesis: dental and outpatient roll-ups", ["healthcare", "thesis"], 0.7, 300, "blog"],
  ["per_alicia_monroe", "Joined Kinetic from a freight-audit startup. Data-driven buyer", ["logistics", "cfo"], 0.5, 100, "LinkedIn"],
  ["per_ben_okafor", "Leading the NetSuite migration at Kinetic", ["netsuite"], 0.7, 12, "job board"],
  ["per_greg_halvorsen", "Hiring 3 AP specialists for manual entry. Prefers headcount over software", ["ap", "hiring"], 0.5, 9, "job board"],
  ["pro_harborline", "Series B use of funds: automating back-office finance", ["fundraise", "ap"], 0.9, 9, "press release", "signal"],
  ["pro_coastal", "Opening 12 new clinics this year", ["healthcare", "expansion"], 0.6, 20, "news", "signal"],
  ["pro_brightsmile", "Dental roll-up acquiring about 2 practices a quarter", ["healthcare", "expansion"], 0.6, 40, "news", "signal"],
  ["cus_bayview", "Our happiest healthcare customer. Renewed early", ["healthcare", "proof"], 0.7, 50, "CRM"],
  ["inv_emberrow", "Thesis: healthcare services roll-ups", ["healthcare", "thesis"], 0.7, 200, "fund site"],
  ["inv_ridgeway", "Often co-invests with Ember Row Partners in healthcare deals", ["healthcare", "thesis"], 0.55, 120, "funding database"],
  ["inv_quillstone", "Platform team runs a portfolio CFO dinner every quarter", ["portfolio", "cfo", "community"], 0.7, 90, "fund site"],
  ["inv_tidewell", "Logistics-focused fund. Kinetic is their third freight deal", ["logistics"], 0.5, 16, "funding database"],
];

const INDUSTRY_TAG: [RegExp, string][] = [[/dental|health|clinic/i, "healthcare"], [/food|farm|refrigerat/i, "food"], [/logistic|freight/i, "logistics"], [/building|industrial/i, "industrial"]];
const KEYWORD_TAG: [RegExp, string][] = [
  [/dental|clinic|health|patient/i, "healthcare"], [/netsuite/i, "netsuite"], [/sysco/i, "sysco"], [/food|grocery|cold chain/i, "food"],
  [/freight|logistic|3pl/i, "logistics"], [/board/i, "board"], [/\bcfo\b|vp finance|controller/i, "cfo"], [/close|month-end/i, "close"],
  [/invoice|\bap\b|payable/i, "ap"], [/rais|series|funding/i, "fundraise"], [/meetup|group|roundtable|dinner|association/i, "community"],
  [/hiring|hire|job/i, "hiring"], [/renewal|renew/i, "renewal"], [/reference|case study/i, "proof"],
];
/** Tags for a free-text memory the user adds. */
export function autoTags(text: string) { return [...new Set(KEYWORD_TAG.filter(([r]) => r.test(text)).map(([, t]) => t))]; }

/** Seed memories, plus a short "profile" memory for every person, company and investor so the lens can find them. */
export function seedMemories(graph: WNGraph): Memory[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const out: Memory[] = SEED_MEMORIES.map(([nodeId, text, tags, importance, daysAgo, source, kind], i) => ({ id: `mem_${i}`, nodeId, text, tags, importance, daysAgo, source, kind: kind ?? "fact" }));
  for (const n of graph.nodes) {
    if (!["Person", "Customer", "Prospect", "Investor"].includes(n.label)) continue;
    const org = graph.links.find((l) => l.source === n.id && (l.type === "WORKS_AT" || l.type === "PARTNER_AT"));
    const orgNode = org ? byId.get(org.target) : undefined;
    const industry = String(n.props.industry ?? orgNode?.props.industry ?? "");
    const text = n.label === "Person"
      ? `${n.name}, ${n.props.title ?? ""}${orgNode ? ` at ${orgNode.name}` : ""}${industry ? ` (${industry})` : ""}`
      : n.label === "Investor" ? `${n.name}, investor` : `${n.name}, ${n.label === "Customer" ? "your customer" : "prospect"} in ${industry}`;
    const tags = [...new Set([...INDUSTRY_TAG.filter(([r]) => r.test(industry)).map(([, t]) => t), ...(n.label === "Person" ? autoTags(String(n.props.title ?? "")) : []), n.label === "Investor" ? "investor" : ""].filter(Boolean))];
    out.push({ id: `mem_profile_${n.id}`, nodeId: n.id, text, kind: "profile", daysAgo: 0, importance: 0.3, tags, source: "graph" });
  }
  return out;
}

// --- Key memories -----------------------------------------------------------
/** How much a memory matters right now: importance, fading with age (120-day time constant). */
export const keyScore = (m: Memory) => +(m.importance * Math.exp(-m.daysAgo / 120)).toFixed(3);
/** The organizer's fast index: top memories per node, profiles excluded. Mirrors KEY_MEMORIES_CYPHER. */
export function keyMemories(mems: Memory[], perNode = 3): Map<string, Memory[]> {
  const m = new Map<string, Memory[]>();
  for (const x of [...mems].filter((x) => x.kind !== "profile").sort((a, b) => keyScore(b) - keyScore(a))) {
    const arr = m.get(x.nodeId) ?? [];
    if (arr.length < perNode) arr.push(x);
    m.set(x.nodeId, arr);
  }
  return m;
}
export const KEY_MEMORIES_CYPHER = `MATCH (m:Memory {ws: 'whynow'})-[:ABOUT]->(n)
WHERE m.kind <> 'profile'
WITH n, m, m.importance * exp(-duration.inDays(date(m.at), date()).days / 120.0) AS key
ORDER BY key DESC
WITH n, collect({id: m.id, text: m.text, tags: m.tags, key: key})[0..3] AS top
RETURN n.id AS node, top`;

// --- Lens ---------------------------------------------------------------------
const STOP = new Set("a an the to of in on for and or me my i who whom can could would should will is are was were be with at by from that this which what show find get give list all any some do does did into about our us we you your their them they has have had it its how why when where there here someone somebody people person intro introduce introduction".split(" "));
const SYNONYMS: Record<string, string[]> = {
  cfo: ["cfo", "finance", "controller"], finance: ["finance", "cfo", "controller"], healthcare: ["healthcare", "dental", "clinic", "health"],
  health: ["healthcare", "dental", "clinic"], dental: ["dental", "healthcare"], logistics: ["logistics", "freight"], freight: ["freight", "logistics"],
  investors: ["investor"], investor: ["investor"], vc: ["investor"], funds: ["investor"], backed: ["investor", "fundraise"], raised: ["fundraise"],
  money: ["fundraise"], funding: ["fundraise"], netsuite: ["netsuite"], food: ["food", "sysco"], events: ["community"], meetup: ["community"],
  cold: ["cold"], warm: ["proof", "reference"], references: ["reference", "proof"], reference: ["reference", "proof"], pain: ["pain"],
};
/** Query → search terms (stopwords dropped, synonyms added). */
export function lensTerms(q: string): string[] {
  const words = q.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));
  return [...new Set(words.flatMap((w) => SYNONYMS[w] ?? [w.replace(/s$/, "")]))].slice(0, 12);
}
/** Lucene query for the Neo4j full-text index. Terms are [a-z0-9] only, so nothing to escape. */
export const luceneQuery = (terms: string[]) => terms.map((t) => `${t}^2 OR ${t}*`).join(" OR ");

export const LENS_CYPHER = `CALL db.index.fulltext.queryNodes('wn_memory', $lucene) YIELD node AS m, score
MATCH (m)-[:ABOUT]->(n)
WITH n, collect(m.id)[0..3] AS mems, sum(score) AS s
ORDER BY s DESC LIMIT 8
MATCH (y:You {id: $you})
OPTIONAL MATCH p = shortestPath((y)-[:KNOWS|RELATED|WORKS_AT|PREVIOUSLY_EMPLOYED_AT|SITS_ON_BOARD|PARTNER_AT|INVESTED_IN|CUSTOMER_OF|RAISED|LED|PARTICIPATED_IN*..5]-(n))
RETURN n.id AS id, mems, s AS score, [x IN nodes(p) | x.id] AS path`;

export interface LensHit { nodeId: string; score: number; memoryIds: string[]; path: string[] }
export interface LensResult { q: string; terms: string[]; hits: LensHit[]; nodeIds: string[]; linkIds: string[]; source: "neo4j" | "cached"; cypher: string; ms: number }

const PATH_RELS = new Set(["KNOWS", "RELATED", "WORKS_AT", "PREVIOUSLY_EMPLOYED_AT", "SITS_ON_BOARD", "PARTNER_AT", "INVESTED_IN", "CUSTOMER_OF", "RAISED", "LED", "PARTICIPATED_IN"]);
/** Shortest undirected path You → node over the business graph (BFS). */
function shortestPath(g: WNGraph, from: string, to: string, maxHops = 5): string[] {
  const adj = new Map<string, string[]>();
  for (const l of g.links) {
    if (!PATH_RELS.has(l.type)) continue;
    adj.set(l.source, [...(adj.get(l.source) ?? []), l.target]); adj.set(l.target, [...(adj.get(l.target) ?? []), l.source]); }
  const prev = new Map<string, string>([[from, ""]]);
  let frontier = [from];
  for (let d = 0; d < maxHops && frontier.length; d++) {
    const next: string[] = [];
    for (const a of frontier) for (const b of adj.get(a) ?? []) if (!prev.has(b)) { prev.set(b, a); next.push(b); }
    if (prev.has(to)) break;
    frontier = next;
  }
  if (!prev.has(to)) return [];
  const path = [to];
  while (path[0] !== from) path.unshift(prev.get(path[0])!);
  return path;
}

/** In-process lens: score memories against the terms, keep the best nodes, connect each back to You. */
export function evaluateLens(q: string, g: WNGraph, mems: Memory[], youId: string): LensHit[] {
  const terms = lensTerms(q);
  if (!terms.length) return [];
  const nodeIds = new Set(g.nodes.map((n) => n.id));
  const per = new Map<string, { score: number; mems: string[] }>();
  for (const m of mems) {
    if (!nodeIds.has(m.nodeId)) continue;
    const hay = (m.text + " " + m.tags.join(" ")).toLowerCase();
    let s = 0;
    for (const t of terms) { if (m.tags.includes(t)) s += 2; else if (new RegExp(`\\b${t}`).test(hay)) s += 1; }
    if (!s) continue;
    s *= 0.6 + 0.4 * m.importance;
    const cur = per.get(m.nodeId) ?? { score: 0, mems: [] };
    cur.score += s; cur.mems.push(m.id);
    per.set(m.nodeId, cur);
  }
  return [...per.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, 8)
    .map(([nodeId, v]) => ({ nodeId, score: +v.score.toFixed(2), memoryIds: v.mems.slice(0, 3), path: shortestPath(g, youId, nodeId) }));
}

/** Assemble the lens graph: hits, the paths that connect them to you, and each hit company's buyers. */
export function lensGraph(g: WNGraph, hits: LensHit[]): { nodeIds: string[]; linkIds: string[] } {
  const ids = new Set<string>();
  for (const h of hits) { ids.add(h.nodeId); for (const p of h.path) ids.add(p); }
  for (const h of hits) for (const l of g.links) if (l.type === "WORKS_AT" && l.target === h.nodeId) ids.add(l.source);
  const linkIds = g.links.filter((l) => ids.has(l.source) && ids.has(l.target)).map((l) => l.id);
  return { nodeIds: [...ids], linkIds };
}

// --- Organizer agent ------------------------------------------------------------
export interface LinkCandidate extends Insight { score: number }
export interface ViewCandidate { id: string; name: string; q: string; tag: string; nodeIds: string[] }
const VIEW_TAGS: Record<string, string> = {
  healthcare: "Your healthcare map", netsuite: "Who's moving to NetSuite", community: "Rooms you could be in", sysco: "The ex-Sysco network", proof: "Your proof points",
};
const WEAK_TAGS = new Set(["ap", "pain", "hiring", "proof", "cold"]);

/** Pairs of nodes whose key memories point at each other but have no edge yet. */
export function linkCandidates(g: WNGraph, mems: Memory[]): LinkCandidate[] {
  const key = keyMemories(mems);
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const linked = new Set(g.links.flatMap((l) => [`${l.source}|${l.target}`, `${l.target}|${l.source}`]));
  const employer = new Map(g.links.filter((l) => l.type === "WORKS_AT").map((l) => [l.source, l.target]));
  const df = new Map<string, number>();
  for (const ms of key.values()) for (const t of new Set(ms.flatMap((m) => m.tags))) df.set(t, (df.get(t) ?? 0) + 1);
  const N = key.size;
  const ids = [...key.keys()].filter((id) => byId.has(id));
  const out: LinkCandidate[] = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = ids[i], b = ids[j];
    if (linked.has(`${a}|${b}`) || (employer.get(a) && employer.get(a) === employer.get(b))) continue;
    const A = key.get(a)!, B = key.get(b)!;
    const ta = new Set(A.flatMap((m) => m.tags)), tb = new Set(B.flatMap((m) => m.tags));
    const shared = [...ta].filter((t) => tb.has(t) && !WEAK_TAGS.has(t));
    const nameA = byId.get(a)!.name, nameB = byId.get(b)!.name;
    const mention = A.find((m) => m.text.includes(nameB)) ?? B.find((m) => m.text.includes(nameA));
    if (!mention && shared.length < 2) continue;
    let score = shared.reduce((s, t) => s + Math.log(N / (df.get(t) ?? 1)), 0) + (mention ? 2 : 0);
    if (byId.get(a)!.label !== byId.get(b)!.label) score *= 0.6;
    const ma = A.find((m) => m.tags.some((t) => shared.includes(t))) ?? mention ?? A[0];
    const mb = B.find((m) => m.tags.some((t) => shared.includes(t))) ?? B[0];
    const confidence = +Math.min(0.8, (mention ? 0.55 : 0.35) + 0.1 * shared.length).toFixed(2);
    const reason = mention ? `${mention.nodeId === a ? nameA : nameB}'s memory names ${mention.nodeId === a ? nameB : nameA}: “${mention.text}”` : `Both: “${ma.text}” / “${mb.text}”`;
    out.push({ id: `ins_${a}__${b}`, a, b, confidence, reason, tags: shared, memoryIds: [ma.id, mb.id], score: +score.toFixed(2) });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, 6);
}

/** Tags that tie 3+ nodes together become proposed views. */
export function viewCandidates(mems: Memory[]): ViewCandidate[] {
  const key = keyMemories(mems);
  const nodesByTag = new Map<string, Set<string>>();
  for (const [id, ms] of key) for (const t of ms.flatMap((m) => m.tags)) nodesByTag.set(t, (nodesByTag.get(t) ?? new Set()).add(id));
  return Object.entries(VIEW_TAGS).filter(([t]) => (nodesByTag.get(t)?.size ?? 0) >= 3)
    .map(([t, name]) => ({ id: `view_${t}`, name, q: t, tag: t, nodeIds: [...nodesByTag.get(t)!] }))
    .sort((a, b) => b.nodeIds.length - a.nodeIds.length);
}

export const nodeName = (byId: Map<string, WNNode>, id: string) => byId.get(id)?.name ?? id;

// --- Controlled writes: every agent proposal is schema-checked before you can approve it.
const LINKABLE: [string, string][] = [["Person", "Person"], ["Investor", "Investor"], ["Person", "Prospect"], ["Person", "Customer"], ["Person", "Investor"]];
export function validateInsight(g: WNGraph, i: Insight): string[] {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const a = byId.get(i.a), b = byId.get(i.b);
  const errs: string[] = [];
  if (!a || !b) errs.push("both ends must exist in the main model");
  else if (!LINKABLE.some(([x, y]) => (a.label === x && b.label === y) || (a.label === y && b.label === x))) errs.push(`RELATED is not allowed between ${a.label} and ${b.label}`);
  if (!(i.confidence > 0 && i.confidence <= 1)) errs.push("confidence must be in (0, 1]");
  if (!i.reason.trim()) errs.push("a reason is required");
  if (!i.memoryIds.length) errs.push("must cite at least one memory");
  if (g.links.some((l) => (l.source === i.a && l.target === i.b) || (l.source === i.b && l.target === i.a))) errs.push("already connected");
  return errs;
}
