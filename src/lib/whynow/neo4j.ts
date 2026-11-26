// Neo4j backend for the why-now view. Server-only.
// When NEO4J_URI is set: seeds the demo graph (idempotent MERGE, dates refreshed
// relative to today), runs WHY_NOW_CYPHER and reads the graph back. Any error or
// timeout falls back to the cached in-process result, so the demo never breaks.

import { WHYNOW_SEED } from "./seed";
import type { Feeling, Sentiment } from "./seed";
import {
  buildGraph, computeCached, rowsToResult, seedRelationships, applyConversation, warmthOf, toWarmPaths,
  WHY_NOW_CYPHER, WARM_PATH_CYPHER, LOG_CONVERSATION_CYPHER, UPDATE_RELATIONSHIP_CYPHER, SENTIMENT_DELTA, FEELING_SCORE,
  type WNGraph, type WNLabel, type WNNode, type WhyNowResult, type WhyNowRow, type Relationship,
} from "./engine";
import {
  seedMemories, autoTags, KEY_MEMORIES_CYPHER, evaluateLens, lensGraph, lensTerms, luceneQuery, LENS_CYPHER,
  type Memory, type Insight, type SavedView, type LensResult, type LensHit,
} from "./memory";

const WS = "whynow"; // tag on every demo node so we never touch other data

// Neo4j label set per graph label (companies carry a role label).
const NEO_LABELS: Record<WNLabel, string> = {
  Product: "Product", Customer: "Company:Customer", Prospect: "Company:Prospect", Investor: "Investor",
  FundingRound: "FundingRound", Person: "Person", Outcome: "Outcome", Signal: "Signal", Competitor: "Competitor", You: "You", Event: "Event",
};

type Driver = import("neo4j-driver").Driver;
const g = globalThis as unknown as { __wnDriver?: Driver; __wnSeededAt?: string; __wnDownUntil?: number; __wnRels?: Relationship[]; __wnMems?: Memory[]; __wnInsights?: Insight[]; __wnViews?: SavedView[] };
/** Cached-mode stores (in memory, per server process). */
const memRels = () => (g.__wnRels ??= seedRelationships());
const memMems = () => (g.__wnMems ??= seedMemories(buildGraph()));
const memInsights = () => (g.__wnInsights ??= []);
const memViews = () => (g.__wnViews ??= []);
const cached = (note: string) => computeCached(note, memRels(), memInsights(), memMems());

// Neo4j's HTTPS Query API (v2), shaped like the bits of the Bolt driver this file uses.
// For hosts that can only reach HTTPS (proxies, serverless). Set NEO4J_TRANSPORT=http and
// NEO4J_DATABASE (Aura's database name, e.g. the instance id, not "neo4j").
const httpMode = () => process.env.NEO4J_TRANSPORT === "http";
function httpDriver(): Driver {
  const host = process.env.NEO4J_URI!.replace(/^[^:]+:\/\//, "").replace(/[:/].*$/, "");
  const url = `https://${host}/db/${process.env.NEO4J_DATABASE || "neo4j"}/query/v2`;
  const auth = "Basic " + Buffer.from(`${process.env.NEO4J_USER || process.env.NEO4J_USERNAME || "neo4j"}:${process.env.NEO4J_PASSWORD || ""}`).toString("base64");
  // neo4j.int(...) values become plain JSON integers.
  const plain = (_k: string, v: unknown) => (v && typeof v === "object" && "low" in v && "high" in v && typeof (v as { toNumber?: unknown }).toNumber === "function" ? (v as unknown as { toNumber: () => number }).toNumber() : v);
  const run = async (statement: string, parameters: Record<string, unknown> = {}) => {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", authorization: auth }, body: JSON.stringify({ statement, parameters }, plain) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.errors?.length) throw new Error(`Neo4j HTTP ${r.status}: ${j.errors?.[0]?.message ?? "error"}`);
    const fields: string[] = j.data?.fields ?? [];
    return { records: (j.data?.values ?? []).map((row: unknown[]) => ({ get: (k: string | number) => row[typeof k === "number" ? k : fields.indexOf(k)], keys: fields, toObject: () => Object.fromEntries(fields.map((f, i) => [f, row[i]])) })) };
  };
  const session = () => ({ run, executeWrite: <T>(fn: (tx: { run: typeof run }) => Promise<T>) => fn({ run }), executeRead: <T>(fn: (tx: { run: typeof run }) => Promise<T>) => fn({ run }), close: async () => undefined });
  return { session, close: async () => undefined } as unknown as Driver;
}

async function driver(): Promise<Driver> {
  if (g.__wnDriver) return g.__wnDriver;
  if (httpMode()) return (g.__wnDriver = httpDriver());
  const neo4j = (await import("neo4j-driver")).default;
  g.__wnDriver = neo4j.driver(
    process.env.NEO4J_URI!,
    neo4j.auth.basic(process.env.NEO4J_USER || process.env.NEO4J_USERNAME || "neo4j", process.env.NEO4J_PASSWORD || ""),
    { disableLosslessIntegers: true, connectionTimeout: 3000 }
  );
  return g.__wnDriver;
}

/** Shared driver (Bolt, or HTTPS when NEO4J_TRANSPORT=http) for other routes. */
export const neoDriver = () => driver();

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  if (httpMode()) ms *= 5; // one HTTPS round trip per statement
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms))]);
}

/** Seed (or re-date) the demo graph. Idempotent. Runs once per server process per day. */
export async function seedNeo4j(): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  if (g.__wnSeededAt === today) return;
  const neo4j = (await import("neo4j-driver")).default;
  const d = await driver();
  const graph = buildGraph();
  const session = d.session();
  try {
    await session.executeWrite(async (tx) => {
      const byLabel = new Map<WNLabel, WNNode[]>();
      for (const n of graph.nodes) byLabel.set(n.label, [...(byLabel.get(n.label) ?? []), n]);
      for (const [label, nodes] of byLabel) {
        await tx.run(
          `UNWIND $rows AS row MERGE (n:${NEO_LABELS[label]} {id: row.id}) SET n += row.props, n.name = row.name, n.ws = $ws`,
          { ws: WS, rows: nodes.map((n) => ({ id: n.id, name: n.name, props: n.props })) }
        );
      }
      // Real dates, relative to load day ("9 days ago" stays true on demo day).
      await tx.run(
        `MATCH (r:FundingRound {ws: $ws}) SET r.announced_on = date() - duration({days: toInteger(r.days_ago)})`,
        { ws: WS }
      );
      await tx.run(
        `MATCH (s:Signal {ws: $ws}) SET s.date = date() - duration({days: toInteger(s.days_ago)})`,
        { ws: WS }
      );
      const byType = new Map<string, { s: string; t: string; c: number; e: string }[]>();
      for (const l of graph.links) if (!(l.type === "KNOWS" && l.source === WHYNOW_SEED.you.id)) byType.set(l.type, [...(byType.get(l.type) ?? []), { s: l.source, t: l.target, c: l.confidence, e: l.evidence }]);
      for (const [type, rows] of byType) {
        await tx.run(
          `UNWIND $rows AS row MATCH (a {id: row.s, ws: $ws}), (b {id: row.t, ws: $ws}) MERGE (a)-[r:${type}]->(b) SET r.confidence = row.c, r.evidence = row.e${type === "KNOWS" ? ", r.warmth = row.c" : ""}`,
          { ws: WS, rows }
        );
      }
      // Maya's own relationships: create once, never overwrite what she has told us since.
      await tx.run(
        `UNWIND $rows AS row
         MATCH (y:You {id: $you, ws: $ws}), (p:Person {id: row.personId, ws: $ws})
         MERGE (y)-[k:KNOWS]->(p)
         ON CREATE SET k.userScore = row.userScore, k.feeling = row.feeling, k.brief = row.brief,
                       k.lastContact = date() - duration({days: row.lastContactDaysAgo}), k.warmth = row.warmth
         SET k.aiScore = row.aiScore, k.aiWhy = row.aiWhy, k.evidence = 'Your relationship'
         WITH y, p, row
         UNWIND row.conversations AS cv
         MERGE (c:Conversation {id: cv.id})
         ON CREATE SET c.at = datetime() - duration({days: cv.daysAgo}), c.note = cv.note, c.sentiment = cv.sentiment,
                       c.delta = cv.delta, c.scoreAfter = cv.scoreAfter, c.ws = $ws
         MERGE (y)-[:HAD]->(c) MERGE (c)-[:WITH]->(p)`,
        { ws: WS, you: WHYNOW_SEED.you.id, rows: seedRelationships().map((r) => ({ ...r, lastContactDaysAgo: neo4j.int(r.lastContactDaysAgo), conversations: r.conversations.map((c) => ({ ...c, daysAgo: neo4j.int(c.daysAgo) })) })) }
      );
    });
    // Node memories + the full-text index the lens searches.
    await session.run("CREATE FULLTEXT INDEX wn_memory IF NOT EXISTS FOR (m:Memory) ON EACH [m.text, m.tagText]");
    await session.executeWrite((tx) => tx.run(
      `UNWIND $rows AS row
       MATCH (n {id: row.nodeId, ws: $ws})
       MERGE (m:Memory {id: row.id})
       ON CREATE SET m.at = datetime() - duration({days: row.daysAgo})
       SET m.text = row.text, m.kind = row.kind, m.importance = row.importance, m.tags = row.tags,
           m.tagText = reduce(s = '', t IN row.tags | s + ' ' + t), m.source = row.source, m.ws = $ws
       MERGE (m)-[:ABOUT]->(n)`,
      { ws: WS, rows: seedMemories(graph).map((m) => ({ ...m, daysAgo: neo4j.int(m.daysAgo) })) }
    ));
    await session.run("CALL db.awaitIndexes(3)").catch(() => undefined);
    g.__wnSeededAt = today;
  } finally {
    await session.close();
  }
}

const LABEL_PRIORITY: WNLabel[] = ["You", "Customer", "Prospect", "Product", "Investor", "FundingRound", "Person", "Outcome", "Signal", "Competitor"];

async function readGraph(): Promise<WNGraph> {
  const d = await driver();
  const session = d.session({ defaultAccessMode: "READ" });
  try {
    const nodesRes = await session.run(`MATCH (n {ws: $ws}) WHERE NOT n:Conversation AND NOT n:Memory AND NOT n:View RETURN n.id AS id, labels(n) AS labels, n.name AS name, properties(n) AS props`, { ws: WS });
    const linksRes = await session.run(`MATCH (a {ws: $ws})-[r]->(b {ws: $ws}) WHERE NOT type(r) IN ['HAD', 'WITH', 'ABOUT'] RETURN a.id AS s, type(r) AS type, b.id AS t, coalesce(r.warmth, r.confidence) AS c, r.evidence AS e`, { ws: WS });
    const nodes: WNNode[] = nodesRes.records.map((r) => {
      const labels = r.get("labels") as string[];
      const label = LABEL_PRIORITY.find((l) => labels.includes(l)) ?? "Signal";
      const raw = r.get("props") as Record<string, unknown>;
      const props: WNNode["props"] = {};
      for (const [k, v] of Object.entries(raw)) {
        if (k === "id" || k === "name" || k === "ws") continue;
        props[k] = v === null || ["string", "number", "boolean"].includes(typeof v) ? (v as string | number | boolean | null) : String(v);
      }
      return { id: r.get("id"), label, name: r.get("name"), props };
    });
    const links = linksRes.records.map((r) => ({ id: `${r.get("s")}|${r.get("type")}|${r.get("t")}`, type: r.get("type"), source: r.get("s"), target: r.get("t"), confidence: Number(r.get("c") ?? 1), evidence: String(r.get("e") ?? "") }));
    return { nodes, links };
  } finally {
    await session.close();
  }
}

async function runQuery(): Promise<WhyNowRow[]> {
  const neo4j = (await import("neo4j-driver")).default;
  const d = await driver();
  const session = d.session({ defaultAccessMode: "READ" });
  try {
    const res = await session.run(WHY_NOW_CYPHER, { productId: WHYNOW_SEED.product.id, windowDays: neo4j.int(WHYNOW_SEED.windowDays) });
    return res.records.map((r) => ({
      prospect: r.get("prospect"), round: r.get("round"), investor: r.get("investor"), role: r.get("role"),
      shared: r.get("shared"), partner: r.get("partner"), buyer: r.get("buyer"), days_ago: Number(r.get("days_ago")),
      recency: Number(r.get("recency")), shared_pts: Number(r.get("shared_pts")), led_pts: Number(r.get("led_pts")),
      board_pts: Number(r.get("board_pts")), why_now: Number(r.get("why_now")),
    }));
  } finally {
    await session.close();
  }
}

async function readRelationships(): Promise<Relationship[]> {
  const d = await driver();
  const session = d.session({ defaultAccessMode: "READ" });
  try {
    const res = await session.run(
      `MATCH (y:You {id: $you})-[k:KNOWS]->(p:Person)
       OPTIONAL MATCH (y)-[:HAD]->(c:Conversation)-[:WITH]->(p)
       WITH p, k, c ORDER BY c.at
       RETURN p.id AS personId, k.aiScore AS aiScore, k.aiWhy AS aiWhy, k.userScore AS userScore, k.feeling AS feeling,
              coalesce(k.brief, '') AS brief, duration.inDays(k.lastContact, date()).days AS lastContactDaysAgo, k.warmth AS warmth,
              [x IN collect(c) | {id: x.id, note: x.note, sentiment: x.sentiment, delta: x.delta, scoreAfter: x.scoreAfter,
                                  daysAgo: duration.inDays(date(x.at), date()).days}] AS conversations`,
      { you: WHYNOW_SEED.you.id }
    );
    return res.records.map((r) => ({
      personId: r.get("personId"), aiScore: Number(r.get("aiScore")), aiWhy: r.get("aiWhy") ?? "", userScore: r.get("userScore") === null ? null : Number(r.get("userScore")),
      feeling: r.get("feeling"), brief: r.get("brief"), lastContactDaysAgo: Number(r.get("lastContactDaysAgo")), warmth: Number(r.get("warmth")),
      conversations: (r.get("conversations") as Relationship["conversations"]).map((c) => ({ ...c, daysAgo: Number(c.daysAgo), delta: Number(c.delta), scoreAfter: Number(c.scoreAfter) })),
    }));
  } finally {
    await session.close();
  }
}

async function runWarmPaths(): Promise<{ prospect: string; path: string[]; warmth: number }[]> {
  const d = await driver();
  const session = d.session({ defaultAccessMode: "READ" });
  try {
    const res = await session.run(WARM_PATH_CYPHER, { youId: WHYNOW_SEED.you.id });
    return res.records.map((r) => ({ prospect: r.get("prospect"), path: r.get("path"), warmth: Number(r.get("warmth")) }));
  } finally {
    await session.close();
  }
}

async function readMemories(): Promise<Memory[]> {
  const d = await driver();
  const session = d.session({ defaultAccessMode: "READ" });
  try {
    const res = await session.run(
      `MATCH (m:Memory {ws: $ws})-[:ABOUT]->(n)
       RETURN m.id AS id, n.id AS nodeId, m.text AS text, m.kind AS kind, m.importance AS importance, m.tags AS tags,
              coalesce(m.source, '') AS source, duration.inDays(date(m.at), date()).days AS daysAgo
       ORDER BY m.at DESC`, { ws: WS });
    return res.records.map((r) => ({ id: r.get("id"), nodeId: r.get("nodeId"), text: r.get("text"), kind: r.get("kind"), importance: Number(r.get("importance")), tags: r.get("tags") ?? [], source: r.get("source"), daysAgo: Number(r.get("daysAgo")) }));
  } finally { await session.close(); }
}

async function write(cypher: string, params: Record<string, unknown>) {
  const d = await driver();
  const session = d.session();
  try { await withTimeout(session.run(cypher, params), 3000, "Neo4j write"); } finally { await session.close(); }
}

const neoOn = () => !!process.env.NEO4J_URI && (g.__wnDownUntil ?? 0) <= Date.now();

/** Log a conversation with a person: shifts your score, refreshes warmth (Cypher on Neo4j, same rule in memory). */
export async function logConversation(personId: string, note: string, sentiment: Sentiment): Promise<WhyNowResult> {
  if (neoOn()) {
    try {
      const d = await driver();
      const session = d.session();
      try {
        await withTimeout(session.run(LOG_CONVERSATION_CYPHER, { youId: WHYNOW_SEED.you.id, personId, cid: `cv_${Date.now().toString(36)}`, note, sentiment, delta: SENTIMENT_DELTA[sentiment] }), 3000, "Neo4j write");
      } finally { await session.close(); }
      if (note.trim()) await write(ADD_MEMORY_CYPHER, memRow(personId, note, "conversation", `Conversation (${sentiment})`));
      return computeWhyNow();
    } catch { g.__wnDownUntil = Date.now() + 60_000; }
  }
  g.__wnRels = memRels().map((r) => (r.personId === personId ? applyConversation(r, note, sentiment) : r));
  if (note.trim()) memMems().unshift(toMemory(memRow(personId, note, "conversation", `Conversation (${sentiment})`)));
  return cached("Cached mode: changes are kept in memory");
}

/** Brief the AI: set your own score, how you feel, and context notes for a person. */
export async function updateRelationship(personId: string, patch: { userScore?: number | null; feeling?: Feeling | null; brief?: string }): Promise<WhyNowResult> {
  const userScore = patch.userScore ?? (patch.feeling ? FEELING_SCORE[patch.feeling] : null);
  if (neoOn()) {
    try {
      const d = await driver();
      const session = d.session();
      try {
        await withTimeout(session.run(UPDATE_RELATIONSHIP_CYPHER, { youId: WHYNOW_SEED.you.id, personId, userScore, feeling: patch.feeling ?? null, brief: patch.brief ?? null }), 3000, "Neo4j write");
      } finally { await session.close(); }
      return computeWhyNow();
    } catch { g.__wnDownUntil = Date.now() + 60_000; }
  }
  g.__wnRels = memRels().map((r) => {
    if (r.personId !== personId) return r;
    const next = { ...r, userScore: userScore ?? r.userScore, feeling: patch.feeling ?? r.feeling, brief: patch.brief ?? r.brief };
    return { ...next, warmth: warmthOf(next) };
  });
  return cached("Cached mode: changes are kept in memory");
}

export async function computeWhyNow(): Promise<WhyNowResult> {
  if (!process.env.NEO4J_URI) return cached("NEO4J_URI not set: showing the cached demo graph");
  // After a failure, skip Neo4j for a minute so a dead connection never stalls the demo.
  if ((g.__wnDownUntil ?? 0) > Date.now()) return cached("Neo4j unreachable a moment ago: showing the cached demo graph");
  const t0 = Date.now();
  try {
    await withTimeout(seedNeo4j(), 4000, "Neo4j seed");
    const [graph, rows, rels, warmRows, memories] = await withTimeout(Promise.all([readGraph(), runQuery(), readRelationships(), runWarmPaths(), readMemories()]), 3000, "Neo4j query");
    // Neo4j stores days_ago but computes the age from announced_on; keep the UI consistent.
    for (const n of graph.nodes) if (n.label === "FundingRound") n.props.days_ago = rows.find((r) => r.round === n.id)?.days_ago ?? n.props.days_ago;
    const { leads, excluded } = rowsToResult(graph, rows);
    return {
      source: "neo4j", generatedAt: new Date().toISOString(),
      product: { id: WHYNOW_SEED.product.id, name: WHYNOW_SEED.product.name, founder: WHYNOW_SEED.product.founder },
      graph, leads, excluded, cypher: WHY_NOW_CYPHER, ms: Date.now() - t0,
      you: WHYNOW_SEED.you, relationships: rels, warm: toWarmPaths(graph, warmRows),
      warmCypher: WARM_PATH_CYPHER, logCypher: LOG_CONVERSATION_CYPHER,
      memories, keyCypher: KEY_MEMORIES_CYPHER, lensCypher: LENS_CYPHER,
    };
  } catch (err) {
    g.__wnDownUntil = Date.now() + 60_000;
    return cached(`Neo4j unavailable (${(err as Error).message}): showing the cached demo graph`);
  }
}

/** Plain Cypher script of the seed, for pasting into Neo4j Browser / Aura console. */
export function seedCypherScript(): string {
  const graph = buildGraph();
  const lit = (v: unknown): string => (typeof v === "string" ? `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'` : v === null ? "null" : String(v));
  const lines = [
    "// Why-now demo seed (fictional companies). Safe to run more than once.",
    "// Generated from src/lib/whynow/seed.ts",
    "",
  ];
  for (const n of graph.nodes) {
    const props = Object.entries({ ...n.props, name: n.name, ws: WS }).map(([k, v]) => `n.${k} = ${lit(v)}`).join(", ");
    lines.push(`MERGE (n:${NEO_LABELS[n.label]} {id: ${lit(n.id)}}) SET ${props};`);
  }
  lines.push(`MATCH (r:FundingRound {ws: '${WS}'}) SET r.announced_on = date() - duration({days: toInteger(r.days_ago)});`);
  lines.push(`MATCH (s:Signal {ws: '${WS}'}) SET s.date = date() - duration({days: toInteger(s.days_ago)});`);
  for (const l of graph.links) lines.push(`MATCH (a {id: ${lit(l.source)}, ws: '${WS}'}), (b {id: ${lit(l.target)}, ws: '${WS}'}) MERGE (a)-[r:${l.type}]->(b) SET r.confidence = ${l.confidence}, r.evidence = ${lit(l.evidence)};`);
  lines.push("", "// The why-now query (set params first):", `// :param productId => '${WHYNOW_SEED.product.id}'`, `// :param windowDays => ${WHYNOW_SEED.windowDays}`, WHY_NOW_CYPHER + ";");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Memories, lens, saved views and approved organizer links.
const ADD_MEMORY_CYPHER = `MATCH (n {id: $nodeId, ws: 'whynow'})
CREATE (m:Memory {id: $id, text: $text, kind: $kind, importance: $importance, tags: $tags,
                  tagText: reduce(s = '', t IN $tags | s + ' ' + t), source: $source, at: datetime(), ws: 'whynow'})
CREATE (m)-[:ABOUT]->(n)`;
const memRow = (nodeId: string, text: string, kind: Memory["kind"], source: string) => ({ id: `mem_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, nodeId, text, kind, importance: kind === "conversation" ? 0.7 : 0.6, tags: autoTags(text), source });
const toMemory = (r: ReturnType<typeof memRow>): Memory => ({ ...r, daysAgo: 0 });

/** "Remember this" on any node. */
export async function addMemory(nodeId: string, text: string): Promise<WhyNowResult> {
  if (neoOn()) {
    try { await write(ADD_MEMORY_CYPHER, memRow(nodeId, text, "note", "Maya")); return computeWhyNow(); } catch { g.__wnDownUntil = Date.now() + 60_000; }
  }
  memMems().unshift(toMemory(memRow(nodeId, text, "note", "Maya")));
  return cached("Cached mode: changes are kept in memory");
}

export const APPROVE_INSIGHT_CYPHER = `MATCH (a {id: $a, ws: 'whynow'}), (b {id: $b, ws: 'whynow'})
MERGE (a)-[r:RELATED]->(b)
SET r.confidence = $confidence, r.warmth = $confidence, r.evidence = $reason, r.by = 'organizer', r.approvedAt = datetime()`;
/** Write an approved organizer link into the main model. */
export async function approveInsight(i: Insight): Promise<void> {
  if (neoOn()) {
    try { await write(APPROVE_INSIGHT_CYPHER, { a: i.a, b: i.b, confidence: i.confidence, reason: i.reason }); return; } catch { g.__wnDownUntil = Date.now() + 60_000; }
  }
  if (!memInsights().some((x) => x.id === i.id)) memInsights().push(i);
}

export async function listViews(): Promise<SavedView[]> {
  if (neoOn()) {
    try {
      const d = await driver();
      const session = d.session({ defaultAccessMode: "READ" });
      try {
        const res = await withTimeout(session.run(`MATCH (v:View {ws: 'whynow'}) RETURN v.id AS id, v.name AS name, v.q AS q, v.by AS by ORDER BY v.createdAt`), 2000, "Neo4j read");
        return res.records.map((r) => ({ id: r.get("id"), name: r.get("name"), q: r.get("q"), by: r.get("by") }));
      } finally { await session.close(); }
    } catch { g.__wnDownUntil = Date.now() + 60_000; }
  }
  return memViews();
}
export async function saveView(v: SavedView): Promise<void> {
  if (neoOn()) {
    try { await write(`MERGE (v:View {id: $id}) SET v.name = $name, v.q = $q, v.by = $by, v.ws = 'whynow', v.createdAt = coalesce(v.createdAt, datetime())`, { ...v }); return; } catch { g.__wnDownUntil = Date.now() + 60_000; }
  }
  if (!memViews().some((x) => x.id === v.id)) memViews().push(v);
}

/** The lens: full-text search over node memories in Neo4j, then shortest paths back to you. */
export async function runLens(q: string): Promise<LensResult> {
  const t0 = Date.now();
  const res = await computeWhyNow();
  const terms = lensTerms(q);
  let hits: LensHit[] | null = null;
  if (res.source === "neo4j" && terms.length) {
    try {
      const neo4j = (await import("neo4j-driver")).default;
      void neo4j;
      const d = await driver();
      const session = d.session({ defaultAccessMode: "READ" });
      try {
        const r = await withTimeout(session.run(LENS_CYPHER, { lucene: luceneQuery(terms), you: WHYNOW_SEED.you.id }), 3000, "Neo4j lens");
        hits = r.records.map((x) => ({ nodeId: x.get("id"), memoryIds: x.get("mems"), score: +Number(x.get("score")).toFixed(2), path: x.get("path") ?? [] }));
      } finally { await session.close(); }
    } catch { hits = null; }
  }
  const source = hits ? "neo4j" : "cached";
  hits ??= evaluateLens(q, res.graph, res.memories, res.you.id);
  const { nodeIds, linkIds } = lensGraph(res.graph, hits);
  return { q, terms, hits, nodeIds, linkIds, source, cypher: LENS_CYPHER, ms: Date.now() - t0 };
}

/** Put the demo back to its starting state (only touches nodes tagged ws:'whynow'). */
export async function resetDemo(): Promise<WhyNowResult> {
  g.__wnRels = undefined; g.__wnMems = undefined; g.__wnInsights = undefined; g.__wnViews = undefined;
  (globalThis as { __wnOrg?: unknown }).__wnOrg = undefined;
  if (neoOn()) {
    try { await write(`MATCH (n {ws: 'whynow'}) DETACH DELETE n`, {}); g.__wnSeededAt = undefined; } catch { g.__wnDownUntil = Date.now() + 60_000; }
  }
  return computeWhyNow();
}
