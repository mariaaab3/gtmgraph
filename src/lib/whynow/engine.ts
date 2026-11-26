// Why-now engine: builds the property graph from the seed and finds
// funding-triggered warm paths. Pure TypeScript (no Node APIs) so the browser
// can run it too as a last-resort fallback.

import { WHYNOW_SEED, type Seed, type Feeling, type Sentiment } from "./seed";
import { seedMemories, KEY_MEMORIES_CYPHER, LENS_CYPHER, type Memory, type Insight } from "./memory";

export type WNLabel =
  | "Product" | "Customer" | "Prospect" | "Investor" | "FundingRound" | "Person" | "Outcome" | "Signal" | "Competitor" | "You" | "Event";
export type WNRel =
  | "CUSTOMER_OF" | "RAISED" | "LED" | "PARTICIPATED_IN" | "INVESTED_IN" | "PARTNER_AT" | "SITS_ON_BOARD"
  | "WORKS_AT" | "ACHIEVED" | "HAS_SIGNAL" | "USES" | "KNOWS" | "RELATED"
  | "COMPETES_WITH" | "MATCHED_TO" | "PREVIOUSLY_EMPLOYED_AT"
  | "ATTENDING" | "HOSTS" | "PRESENTS";

export interface WNNode { id: string; label: WNLabel; name: string; props: Record<string, string | number | boolean | null> }
export interface WNLink { id: string; type: WNRel; source: string; target: string; confidence: number; evidence: string }

// How much we trust each kind of relationship, and why. A per-link override can
// lower it (e.g. a stale board page). Shown on hover and on every path hop.
export const REL_CONFIDENCE: Record<WNRel, [number, string]> = {
  CUSTOMER_OF: [1.0, "Your own CRM"],
  ACHIEVED: [0.95, "Customer case study"],
  RAISED: [0.95, "Company press release"],
  LED: [0.92, "Press release names the lead"],
  PARTICIPATED_IN: [0.85, "Press release lists participants"],
  INVESTED_IN: [0.85, "Funding database / portfolio page"],
  PARTNER_AT: [0.9, "Investor team page"],
  SITS_ON_BOARD: [0.8, "Company board page (can be stale)"],
  WORKS_AT: [0.88, "Enrichment (verified email + title)"],
  HAS_SIGNAL: [0.7, "Job board / news extraction"],
  USES: [0.6, "Inferred from job posts and reviews"],
  KNOWS: [0.5, "Relationship"],
  COMPETES_WITH: [0.9, "Competitor research"],
  MATCHED_TO: [0.8, "ICP fit score"],
  PREVIOUSLY_EMPLOYED_AT: [0.85, "Enrichment (work history)"],
  ATTENDING: [0.9, "Calendar / guest list"],
  HOSTS: [0.95, "Event page"],
  PRESENTS: [0.95, "Event page"],
  RELATED: [0.6, "Found by the organizer agent, approved by you"],
};

// ---------------------------------------------------------------------------
// Relationships: Maya's own read of each person, adjusted by logged conversations.
export interface Conversation { id: string; daysAgo: number; note: string; sentiment: Sentiment; delta: number; scoreAfter: number }
export interface Relationship {
  personId: string; aiScore: number; aiWhy: string; userScore: number | null; feeling: Feeling | null; brief: string;
  lastContactDaysAgo: number; conversations: Conversation[]; warmth: number;
}
export const SENTIMENT_DELTA: Record<Sentiment, number> = { great: 0.3, good: 0.15, meh: 0, bad: -0.2 };
export const FEELING_SCORE: Record<Feeling, number> = { close: 0.9, friendly: 0.7, owe_them: 0.6, cold: 0.3, avoid: 0.02 };
const clamp = (x: number) => Math.max(0, Math.min(1, x));
/** Warmth = 60% your score + 40% AI score, cooled if you haven't talked in 90+ days. Mirrors WARMTH_CYPHER. */
export function warmthOf(r: { aiScore: number; userScore: number | null; feeling: Feeling | null; lastContactDaysAgo: number }) {
  if (r.feeling === "avoid") return 0.02;
  const base = r.userScore === null ? r.aiScore : 0.6 * r.userScore + 0.4 * r.aiScore;
  return +clamp(base * (r.lastContactDaysAgo > 90 ? 0.85 : 1)).toFixed(2);
}
export function seedRelationships(seed: Seed = WHYNOW_SEED): Relationship[] {
  return seed.knows.map((k) => {
    let score = k.userScore ?? null;
    const conversations: Conversation[] = (k.conversations ?? []).map((c, i) => ({ id: `cv_${k.personId}_${i}`, daysAgo: c.daysAgo, note: c.note, sentiment: c.sentiment, delta: 0, scoreAfter: score ?? k.aiScore }));
    const r = { personId: k.personId, aiScore: k.aiScore, aiWhy: k.aiWhy, userScore: score, feeling: k.feeling ?? null, brief: k.brief ?? "", lastContactDaysAgo: k.lastContactDaysAgo, conversations, warmth: 0 };
    r.warmth = warmthOf(r);
    score = r.userScore;
    return r;
  });
}
/** Apply a logged conversation (same rule as LOG_CONVERSATION_CYPHER). */
export function applyConversation(r: Relationship, note: string, sentiment: Sentiment): Relationship {
  const before = r.userScore ?? r.aiScore;
  const delta = SENTIMENT_DELTA[sentiment];
  const userScore = +clamp(before + delta).toFixed(2);
  const next = { ...r, userScore, lastContactDaysAgo: 0, conversations: [...r.conversations, { id: `cv_${Date.now().toString(36)}`, daysAgo: 0, note, sentiment, delta, scoreAfter: userScore }] };
  next.warmth = warmthOf(next);
  return next;
}

export const WARM_PATH_CYPHER = `MATCH (y:You {id: $youId}), (c:Prospect)<-[:WORKS_AT]-(b:Person {role: 'buyer'})
MATCH p = (y)-[:KNOWS|RELATED*1..3]-(b)
WHERE ALL(r IN relationships(p) WHERE r.warmth > 0.05)
WITH c, b, p, reduce(w = 1.0, r IN relationships(p) | w * r.warmth) AS warmth
ORDER BY warmth DESC
WITH c, collect({ids: [n IN nodes(p) | n.id], warmth: warmth})[0] AS best
RETURN c.id AS prospect, best.ids AS path, round(best.warmth * 100) / 100 AS warmth`;

export const LOG_CONVERSATION_CYPHER = `MATCH (y:You {id: $youId})-[k:KNOWS]->(p:Person {id: $personId})
CREATE (c:Conversation {id: $cid, at: datetime(), note: $note, sentiment: $sentiment, delta: $delta, ws: 'whynow'})
MERGE (y)-[:HAD]->(c)
MERGE (c)-[:WITH]->(p)
SET k.userScore = round(100 * CASE
      WHEN coalesce(k.userScore, k.aiScore) + $delta > 1 THEN 1.0
      WHEN coalesce(k.userScore, k.aiScore) + $delta < 0 THEN 0.0
      ELSE coalesce(k.userScore, k.aiScore) + $delta END) / 100,
    k.lastContact = date()
SET c.scoreAfter = k.userScore
WITH k
SET k.warmth = CASE WHEN k.feeling = 'avoid' THEN 0.02
  ELSE round(100 * (0.6 * k.userScore + 0.4 * k.aiScore)
       * CASE WHEN duration.inDays(k.lastContact, date()).days > 90 THEN 0.85 ELSE 1 END) / 100 END
RETURN k.warmth AS warmth`;

export const UPDATE_RELATIONSHIP_CYPHER = `MATCH (y:You {id: $youId})-[k:KNOWS]->(p:Person {id: $personId})
SET k.userScore = coalesce($userScore, k.userScore), k.feeling = coalesce($feeling, k.feeling), k.brief = coalesce($brief, k.brief)
SET k.warmth = CASE WHEN k.feeling = 'avoid' THEN 0.02
  ELSE round(100 * (CASE WHEN k.userScore IS NULL THEN k.aiScore ELSE 0.6 * k.userScore + 0.4 * k.aiScore END)
       * CASE WHEN duration.inDays(k.lastContact, date()).days > 90 THEN 0.85 ELSE 1 END) / 100 END
RETURN k.warmth AS warmth`;

export interface WarmPath { prospectId: string; nodeIds: string[]; names: string[]; linkIds: string[]; warmth: number; hops: number; ties: string[] }

/** In-process version of WARM_PATH_CYPHER: best product-of-warmth path You → buyer (≤3 hops). */
export function evaluateWarmPaths(g: WNGraph, youId: string): { prospect: string; path: string[]; warmth: number }[] {
  const knows = g.links.filter((l) => l.type === "KNOWS" || (l.type === "RELATED" && g.nodes.find((n) => n.id === l.source)?.label === "Person"));
  const adj = new Map<string, { to: string; w: number }[]>();
  for (const l of knows) {
    adj.set(l.source, [...(adj.get(l.source) ?? []), { to: l.target, w: l.confidence }]);
    adj.set(l.target, [...(adj.get(l.target) ?? []), { to: l.source, w: l.confidence }]);
  }
  const best = new Map<string, { path: string[]; w: number }>();
  const walk = (path: string[], w: number) => {
    const at = path.at(-1)!;
    if (path.length > 1) { const cur = best.get(at); if (!cur || cur.w < w) best.set(at, { path, w }); }
    if (path.length > 3) return;
    for (const e of adj.get(at) ?? []) if (!path.includes(e.to) && e.w > 0.05) walk([...path, e.to], w * e.w);
  };
  walk([youId], 1);
  const out: { prospect: string; path: string[]; warmth: number }[] = [];
  for (const p of g.nodes.filter((n) => n.label === "Prospect")) {
    const buyers = g.links.filter((l) => l.type === "WORKS_AT" && l.target === p.id).map((l) => l.source);
    const cand = buyers.map((b) => best.get(b)).filter(Boolean).sort((a, b) => b!.w - a!.w)[0];
    if (cand) out.push({ prospect: p.id, path: cand.path, warmth: +cand.w.toFixed(2) });
  }
  return out;
}

export function toWarmPaths(g: WNGraph, rows: { prospect: string; path: string[]; warmth: number }[]): Record<string, WarmPath> {
  const node = new Map(g.nodes.map((n) => [n.id, n]));
  const res: Record<string, WarmPath> = {};
  for (const r of rows) {
    const linkIds: string[] = [], ties: string[] = [];
    for (let i = 1; i < r.path.length; i++) {
      const a = r.path[i - 1], b = r.path[i];
      const l = g.links.find((x) => (x.type === "KNOWS" || x.type === "RELATED") && ((x.source === a && x.target === b) || (x.source === b && x.target === a)));
      if (l) { linkIds.push(l.id); ties.push(l.evidence); }
    }
    res[r.prospect] = { prospectId: r.prospect, nodeIds: r.path, names: r.path.map((id) => node.get(id)?.name ?? id), linkIds, warmth: r.warmth, hops: r.path.length - 1, ties };
  }
  return res;
}
export interface WNGraph { nodes: WNNode[]; links: WNLink[] }

export interface PathStep { text: string; nodeIds: string[]; linkIds: string[]; confidence: number; evidence: string }
export interface ImpactSide { title: string; from: string; timing: string; proof: string; subject: string; body: string; replyRate: number }
export interface WhyNowLead {
  prospectId: string; prospectName: string; industry: string;
  confidence: { path: number; weakest: string };
  score: number; parts: { recency: number; shared: number; led: number; board: number };
  daysAgo: number; round: { id: string; stage: string; amountUsd: number; sourceUrl: string };
  investor: { id: string; name: string; role: "LED" | "PARTICIPATED_IN" };
  shared: { id: string; name: string; outcome?: string }[];
  partner?: { id: string; name: string; title: string };
  buyer?: { id: string; name: string; title: string };
  steps: PathStep[]; narrative: string;
  impact: { before: ImpactSide; after: ImpactSide; acv: string; assumptionLabel: string };
}
export interface Excluded { prospectId: string; prospectName: string; reason: string; round: string; daysAgo: number }
export interface WhyNowResult {
  source: "neo4j" | "cached"; note?: string; generatedAt: string;
  product: { id: string; name: string; founder: string };
  graph: WNGraph; leads: WhyNowLead[]; excluded: Excluded[]; cypher: string; ms: number;
  you: { id: string; name: string };
  relationships: Relationship[]; warm: Record<string, WarmPath>; warmCypher: string; logCypher: string;
  memories: Memory[]; keyCypher: string; lensCypher: string;
}

// ---------------------------------------------------------------------------
// The query. Run as-is on Neo4j; the in-process evaluator below has the same
// semantics (same filters, same score) so cached mode ranks identically.
export const WHY_NOW_CYPHER = `MATCH (me:Product {id: $productId})
MATCH (p:Prospect)-[:RAISED]->(r:FundingRound)<-[inv_rel:LED|PARTICIPATED_IN]-(inv:Investor)
WHERE r.announced_on >= date() - duration({days: $windowDays})
MATCH (inv)-[:INVESTED_IN]->(c:Customer)-[:CUSTOMER_OF]->(me)
WITH me, p, r, inv, type(inv_rel) AS role, collect(DISTINCT c) AS shared
OPTIONAL MATCH (partner:Person)-[:PARTNER_AT]->(inv), (partner)-[:SITS_ON_BOARD]->(p)
WITH p, r, inv, role, shared, collect(partner)[0] AS partner
OPTIONAL MATCH (buyer:Person {role: 'buyer'})-[:WORKS_AT]->(p)
WITH p, r, inv, role, shared, partner, buyer ORDER BY buyer.rank
WITH p, r, inv, role, shared, partner, collect(buyer)[0] AS buyer,
     duration.inDays(r.announced_on, date()).days AS days_ago
WITH p, r, inv, role, shared, partner, buyer, days_ago,
     round(40.0 * (1 - toFloat(days_ago) / $windowDays)) AS recency,
     15 * CASE WHEN size(shared) > 2 THEN 2 ELSE size(shared) END AS shared_pts,
     CASE role WHEN 'LED' THEN 10 ELSE 0 END AS led_pts,
     CASE WHEN partner IS NULL THEN 0 ELSE 20 END AS board_pts
RETURN p.id AS prospect, r.id AS round, inv.id AS investor, role,
       [c IN shared | c.id] AS shared, partner.id AS partner, buyer.id AS buyer, days_ago,
       recency, shared_pts, led_pts, board_pts,
       recency + shared_pts + led_pts + board_pts AS why_now
ORDER BY why_now DESC`;

// ---------------------------------------------------------------------------
export function buildGraph(seed: Seed = WHYNOW_SEED, rels: Relationship[] = seedRelationships(seed), insights: Insight[] = []): WNGraph {
  const nodes: WNNode[] = [];
  const links: WNLink[] = [];
  const n = (label: WNLabel, id: string, name: string, props: WNNode["props"] = {}) => nodes.push({ id, label, name, props: { source: "demo", ...props } });
  const l = (type: WNRel, source: string, target: string, conf?: number, ev?: string) => {
    if (links.some((x) => x.id === `${source}|${type}|${target}`)) return;
    const [c, e] = REL_CONFIDENCE[type];
    links.push({ id: `${source}|${type}|${target}`, type, source, target, confidence: conf ?? c, evidence: ev ?? e });
  };

  const P = seed.product;
  n("Product", P.id, P.name, { founder: P.founder, pricing: P.pricing, acv_min_usd: P.acvMinUsd, acv_max_usd: P.acvMaxUsd });
  for (const c of seed.competitors) { n("Competitor", c.id, c.name); l("COMPETES_WITH", c.id, P.id); }
  for (const c of seed.customers) {
    n("Customer", c.id, c.name, { domain: c.domain, industry: c.industry, employees: c.employees, hq: c.hq, acv_usd: c.acvUsd });
    l("CUSTOMER_OF", c.id, P.id);
    n("Person", c.champion.id, c.champion.name, { title: c.champion.title, role: "champion" });
    l("WORKS_AT", c.champion.id, c.id);
    n("Outcome", c.outcome.id, `${c.outcome.metric}: ${c.outcome.before} → ${c.outcome.after}`, { metric: c.outcome.metric, before: c.outcome.before, after: c.outcome.after, summary: c.outcome.summary });
    l("ACHIEVED", c.id, c.outcome.id);
  }
  for (const p of seed.prospects) {
    n("Prospect", p.id, p.name, { domain: p.domain, industry: p.industry, employees: p.employees, hq: p.hq });
    for (const b of p.buyers) { n("Person", b.id, b.name, { title: b.title, role: "buyer", rank: b.rank }); l("WORKS_AT", b.id, p.id); }
    for (const s of p.signals) { n("Signal", s.id, s.description, { type: s.type, days_ago: s.daysAgo }); l("HAS_SIGNAL", p.id, s.id, +(0.75 * (s.daysAgo <= 14 ? 1 : s.daysAgo <= 45 ? 0.8 : 0.55)).toFixed(2), `Job board / news extraction, ${s.daysAgo} days old`); }
    if (p.usesCompetitor) l("USES", p.id, p.usesCompetitor);
    if (p.fit !== undefined) l("MATCHED_TO", p.id, P.id, +(p.fit / 100).toFixed(2), `ICP fit ${p.fit}/100`);
  }
  for (const i of seed.investors) {
    n("Investor", i.id, i.name, { kind: i.kind });
    for (const pf of i.portfolio) l("INVESTED_IN", i.id, pf.companyId);
  }
  for (const pt of seed.partners) {
    n("Person", pt.id, pt.name, { title: pt.title, role: "partner" });
    l("PARTNER_AT", pt.id, pt.investorId);
    for (const b of pt.boards) l("SITS_ON_BOARD", pt.id, b);
  }
  for (const r of seed.rounds) {
    n("FundingRound", r.id, `${money(r.amountUsd)} ${r.stage}`, { stage: r.stage, amount_usd: r.amountUsd, days_ago: r.daysAgo, source_url: r.sourceUrl });
    l("RAISED", r.companyId, r.id);
    l("LED", r.lead, r.id);
    l("INVESTED_IN", r.lead, r.companyId);
    for (const pid of r.participants) { l("PARTICIPATED_IN", pid, r.id); l("INVESTED_IN", pid, r.companyId); }
  }
  // Maya and her relationships (People layer).
  n("You", seed.you.id, seed.you.name, { role: "you" });
  for (const r of rels) l("KNOWS", seed.you.id, r.personId, r.warmth, `Your relationship: warmth ${r.warmth.toFixed(2)} (you ${r.userScore ?? "–"}, AI ${r.aiScore})`);
  for (const t of seed.ties) l("KNOWS", t.a, t.b, t.score, t.why);
  for (const j of seed.pastJobs) l("PREVIOUSLY_EMPLOYED_AT", j.personId, j.companyId, undefined, j.why);
  // Connections the organizer agent proposed and you approved.
  for (const i of insights) l("RELATED", i.a, i.b, i.confidence, i.reason);
  return { nodes, links };
}

export function money(usd: number) {
  if (usd >= 1e6) return `$${+(usd / 1e6).toFixed(1)}M`;
  if (usd >= 1e3) return `$${Math.round(usd / 1e3)}k`;
  return `$${usd}`;
}

/** One raw query row, the shape both Neo4j and the in-process evaluator return. */
export interface WhyNowRow {
  prospect: string; round: string; investor: string; role: "LED" | "PARTICIPATED_IN"; shared: string[];
  partner: string | null; buyer: string | null; days_ago: number;
  recency: number; shared_pts: number; led_pts: number; board_pts: number; why_now: number;
}

/** In-process evaluation of WHY_NOW_CYPHER over the graph. */
export function evaluateWhyNow(g: WNGraph, productId: string, windowDays: number): WhyNowRow[] {
  const node = new Map(g.nodes.map((x) => [x.id, x]));
  const out = (id: string, ...t: WNRel[]) => g.links.filter((x) => x.source === id && t.includes(x.type));
  const into = (id: string, ...t: WNRel[]) => g.links.filter((x) => x.target === id && t.includes(x.type));
  const rows: WhyNowRow[] = [];
  for (const p of g.nodes.filter((x) => x.label === "Prospect")) {
    for (const raised of out(p.id, "RAISED")) {
      const r = node.get(raised.target)!;
      const daysAgo = Number(r.props.days_ago);
      if (daysAgo > windowDays) continue;
      for (const invRel of into(r.id, "LED", "PARTICIPATED_IN")) {
        const inv = invRel.source;
        const shared = [...new Set(out(inv, "INVESTED_IN").map((x) => x.target))].filter(
          (c) => node.get(c)?.label === "Customer" && out(c, "CUSTOMER_OF").some((x) => x.target === productId)
        );
        if (!shared.length) continue;
        const partner = into(inv, "PARTNER_AT").map((x) => x.source).find((pt) => out(pt, "SITS_ON_BOARD").some((x) => x.target === p.id)) ?? null;
        const buyer = into(p.id, "WORKS_AT").map((x) => node.get(x.source)!).filter((x) => x.props.role === "buyer")
          .sort((a, b) => Number(a.props.rank) - Number(b.props.rank))[0]?.id ?? null;
        const recency = Math.round(40 * (1 - daysAgo / windowDays));
        const shared_pts = 15 * Math.min(2, shared.length);
        const led_pts = invRel.type === "LED" ? 10 : 0;
        const board_pts = partner ? 20 : 0;
        rows.push({ prospect: p.id, round: r.id, investor: inv, role: invRel.type as WhyNowRow["role"], shared, partner, buyer, days_ago: daysAgo, recency, shared_pts, led_pts, board_pts, why_now: recency + shared_pts + led_pts + board_pts });
      }
    }
  }
  return rows.sort((a, b) => b.why_now - a.why_now);
}

/** Turn query rows into ranked leads (best row per prospect) with path steps and impact card. */
export function rowsToResult(g: WNGraph, rows: WhyNowRow[], seed: Seed = WHYNOW_SEED): { leads: WhyNowLead[]; excluded: Excluded[] } {
  const node = new Map(g.nodes.map((x) => [x.id, x]));
  const linkId = (s: string, t: WNRel, d: string) => `${s}|${t}|${d}`;
  const name = (id: string | null) => (id ? node.get(id)?.name ?? id : "");
  const productId = seed.product.id;
  const outcomeOf = (cid: string) => g.links.find((x) => x.source === cid && x.type === "ACHIEVED")?.target;

  const best = new Map<string, WhyNowRow>();
  for (const r of rows) if (!best.has(r.prospect) || best.get(r.prospect)!.why_now < r.why_now) best.set(r.prospect, r);

  const leads: WhyNowLead[] = [...best.values()].sort((a, b) => b.why_now - a.why_now).map((r) => {
    const p = node.get(r.prospect)!, rnd = node.get(r.round)!, inv = node.get(r.investor)!;
    const partner = r.partner ? node.get(r.partner) : undefined;
    const buyer = r.buyer ? node.get(r.buyer) : undefined;
    const amount = Number(rnd.props.amount_usd), stage = String(rnd.props.stage);
    const sharedNames = r.shared.map((c) => name(c));
    const shared = r.shared.map((c) => {
      const o = outcomeOf(c);
      return { id: c, name: name(c), outcome: o ? String(node.get(o)?.props.summary ?? "") : undefined };
    });
    const proof = shared.find((s) => s.outcome) ?? shared[0];
    const proofOutcome = proof ? outcomeOf(proof.id) : undefined;
    const roleWord = r.role === "LED" ? "led by" : "joined by";
    const short = (s: string) => s.split(" ")[0];

    const steps: PathStep[] = [
      { text: `${p.name} raised ${/^\$8/.test(money(amount)) ? "an" : "a"} ${money(amount)} ${stage} ${r.days_ago} days ago`, nodeIds: [p.id, rnd.id], linkIds: [linkId(p.id, "RAISED", rnd.id)], confidence: 1, evidence: "" },
      { text: `${roleWord} ${inv.name}`, nodeIds: [inv.id], linkIds: [linkId(inv.id, r.role, rnd.id)], confidence: 1, evidence: "" },
      { text: `who also backs ${list(sharedNames)}`, nodeIds: [...r.shared], linkIds: r.shared.map((c) => linkId(inv.id, "INVESTED_IN", c)), confidence: 1, evidence: "" },
      { text: `${r.shared.length === 2 ? "both" : r.shared.length > 2 ? "all" : "a"} ${seed.product.name} customer${r.shared.length > 1 ? "s" : ""}`, nodeIds: [productId, ...(proofOutcome ? [proofOutcome] : [])], linkIds: [...r.shared.map((c) => linkId(c, "CUSTOMER_OF", productId)), ...(proof && proofOutcome ? [linkId(proof.id, "ACHIEVED", proofOutcome)] : [])], confidence: 1, evidence: "" },
    ];
    if (partner) steps.push({ text: `${partner.name}, a ${short(inv.name)} ${String(partner.props.title).toLowerCase()}, sits on ${short(p.name)}'s board`, nodeIds: [partner.id], linkIds: [linkId(partner.id, "PARTNER_AT", inv.id), linkId(partner.id, "SITS_ON_BOARD", p.id)], confidence: 1, evidence: "" });
    if (buyer) steps.push({ text: partner ? `warm intro to ${buyer.name}, ${buyer.props.title}` : `reach ${buyer.name}, ${buyer.props.title}, naming ${inv.name}`, nodeIds: [buyer.id], linkIds: [linkId(buyer.id, "WORKS_AT", p.id)], confidence: 1, evidence: "" });

    const linkById = new Map(g.links.map((x) => [x.id, x]));
    for (const st of steps) {
      const ls = st.linkIds.map((id) => linkById.get(id)).filter(Boolean) as WNLink[];
      const weakest = ls.sort((a, b) => a.confidence - b.confidence)[0];
      st.confidence = weakest?.confidence ?? 1;
      st.evidence = weakest ? `${weakest.type}: ${weakest.evidence}` : "";
    }
    const weakStep = [...steps].sort((a, b) => a.confidence - b.confidence)[0];
    const first = buyer ? String(buyer.name).split(" ")[0] : "there";
    const proofLine = proof?.outcome ? `${proof.name} ${proof.outcome}` : `${seed.product.name} customers run AP on autopilot`;
    const before: ImpactSide = {
      title: "Before: cold outbound", from: `${seed.product.founder}, a stranger, to ${buyer ? buyer.name : "a generic inbox"}`,
      timing: "No reason to write today", proof: "Generic product claims",
      subject: `${seed.product.name} for ${p.name}?`,
      body: `Hi ${first},\n\nI'm ${seed.product.founder}, founder of ${seed.product.name}. We help finance teams automate accounts payable with AI invoice capture and 3-way matching.\n\nWould you be open to a 20-minute demo next week?\n\n${seed.product.founder}`,
      replyRate: seed.assumptions.coldReplyRate,
    };
    const after: ImpactSide = partner
      ? {
          title: "After: graph-sourced warm intro", from: `${partner.name} (${inv.name}, on ${p.name}'s board) introduces ${seed.product.founder}`,
          timing: `${r.days_ago} days after the ${money(amount)} ${stage}, while new budget is being planned`, proof: proofLine,
          subject: `Intro: ${seed.product.founder} (${seed.product.name}) ↔ ${buyer?.name ?? p.name}`,
          body: `Hi ${partner.name.split(" ")[0]},\n\nCongrats on leading ${p.name}'s ${stage}. As they scale after the raise, AP volume usually jumps. ${proofLine} with ${seed.product.name}, and you saw that up close as their investor.\n\nWould you be open to introducing me to ${buyer?.name ?? "their finance lead"}? Happy to send a two-line blurb you can forward.\n\n${seed.product.founder}`,
          replyRate: seed.assumptions.warmIntroReplyRate,
        }
      : {
          title: "After: timed, investor-referenced email", from: `${seed.product.founder} to ${buyer?.name ?? p.name}, naming ${inv.name}`,
          timing: `${r.days_ago} days after the ${money(amount)} ${stage}`, proof: proofLine,
          subject: `${inv.name} portfolio + AP after your ${stage}`,
          body: `Hi ${first},\n\nCongrats on the ${money(amount)} ${stage}. ${inv.name} also backs ${list(sharedNames)}, and ${proofLine} with ${seed.product.name}.\n\nWorth comparing notes before AP volume grows?\n\n${seed.product.founder}`,
          replyRate: (seed.assumptions.coldReplyRate + seed.assumptions.warmIntroReplyRate) / 3,
        };

    return {
      prospectId: p.id, prospectName: p.name, industry: String(p.props.industry ?? ""),
      confidence: { path: weakStep?.confidence ?? 1, weakest: weakStep?.evidence ?? "" },
      score: r.why_now, parts: { recency: r.recency, shared: r.shared_pts, led: r.led_pts, board: r.board_pts },
      daysAgo: r.days_ago, round: { id: rnd.id, stage, amountUsd: amount, sourceUrl: String(rnd.props.source_url ?? "") },
      investor: { id: inv.id, name: inv.name, role: r.role }, shared,
      partner: partner ? { id: partner.id, name: partner.name, title: String(partner.props.title) } : undefined,
      buyer: buyer ? { id: buyer.id, name: buyer.name, title: String(buyer.props.title) } : undefined,
      steps, narrative: steps.map((s) => s.text).join(" → "),
      impact: { before, after, acv: `${money(seed.product.acvMinUsd)}–${money(seed.product.acvMaxUsd)} typical ACV`, assumptionLabel: seed.assumptions.label },
    };
  });

  // Prospects with a raise that did not light a path, and why.
  const excluded: Excluded[] = [];
  for (const rnd of g.nodes.filter((x) => x.label === "FundingRound")) {
    const pid = g.links.find((x) => x.type === "RAISED" && x.target === rnd.id)?.source;
    if (!pid || best.has(pid)) continue;
    const days = Number(rnd.props.days_ago);
    excluded.push({
      prospectId: pid, prospectName: name(pid), round: rnd.name, daysAgo: days,
      reason: days > seed.windowDays ? `Raise is ${days} days old, outside the ${seed.windowDays}-day window` : "No investor in common with any customer",
    });
  }
  return { leads, excluded };
}

function list(xs: string[]) {
  return xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;
}

/** Full cached computation (no database). */
export function computeCached(note?: string, rels: Relationship[] = seedRelationships(), insights: Insight[] = [], memories?: Memory[]): WhyNowResult {
  const t0 = Date.now();
  const graph = buildGraph(WHYNOW_SEED, rels, insights);
  const warm = toWarmPaths(graph, evaluateWarmPaths(graph, WHYNOW_SEED.you.id));
  const rows = evaluateWhyNow(graph, WHYNOW_SEED.product.id, WHYNOW_SEED.windowDays);
  const { leads, excluded } = rowsToResult(graph, rows);
  return {
    source: "cached", note, generatedAt: new Date().toISOString(),
    product: { id: WHYNOW_SEED.product.id, name: WHYNOW_SEED.product.name, founder: WHYNOW_SEED.product.founder },
    graph, leads, excluded, cypher: WHY_NOW_CYPHER, ms: Date.now() - t0,
    you: WHYNOW_SEED.you, relationships: rels, warm, warmCypher: WARM_PATH_CYPHER, logCypher: LOG_CONVERSATION_CYPHER,
    memories: memories ?? seedMemories(graph), keyCypher: KEY_MEMORIES_CYPHER, lensCypher: LENS_CYPHER,
  };
}
