import { NextResponse } from "next/server";
import { webSearch } from "@/lib/providers";
import { HWBAY4 } from "@/lib/whynow/events";

export const dynamic = "force-dynamic";

// Events track. Only people the user chooses are stored; the pasted guest list is never saved.
// POST { action: "enrich", people: [{ id, name, hint? }] }   → public headline for names with no headline (needs TAVILY/SERPER key)
// POST { action: "plan", person: { id, name, title, company, score, why } } → (You)-[:WANTS_TO_MEET]->(Person)-[:ATTENDING]->(Event)
// POST { action: "met", id, sentiment, note }              → (You)-[:KNOWS {warmth}]->(Person) after you meet
const WARMTH: Record<string, number> = { great: 0.75, good: 0.55, meh: 0.3, bad: 0.1 };
const g = globalThis as unknown as { __evStore?: Record<string, { plan?: boolean; warmth?: number; note?: string }> };
const store = () => (g.__evStore ??= {});

async function neo(cypher: string, params: Record<string, unknown>) {
  if (!process.env.NEO4J_URI) return false;
  try {
    const neo4j = (await import("neo4j-driver")).default;
    const d = neo4j.driver(process.env.NEO4J_URI, neo4j.auth.basic(process.env.NEO4J_USER || "neo4j", process.env.NEO4J_PASSWORD || ""), { connectionTimeout: 2000 });
    try { await d.executeQuery(cypher, params); return true; } finally { await d.close(); }
  } catch { return false; }
}
const EVENT_CYPHER = `MERGE (y:You {id: 'you_maria'}) SET y.name = 'Maria', y.ws = 'hwbay4'
MERGE (e:Event {id: $eid}) SET e.name = $ename, e.date = date($edate), e.url = $eurl, e.ws = 'hwbay4'
MERGE (y)-[:ATTENDING]->(e)`;

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const ev = { eid: HWBAY4.id, ename: HWBAY4.name, edate: HWBAY4.date, eurl: HWBAY4.url };
  if (b.action === "enrich" && Array.isArray(b.people)) {
    const out: Record<string, { headline: string; url: string; confidence: number } | null> = {};
    for (const p of b.people.slice(0, 20)) {
      if (typeof p?.name !== "string") continue;
      const hits = await webSearch(`"${p.name}" ${p.hint ?? ""} linkedin`, 3);
      if (!hits) { out[p.id] = null; continue; }
      const h = hits.find((x) => x.title.toLowerCase().includes(p.name.toLowerCase().split(" ")[0]));
      out[p.id] = h ? { headline: h.title.replace(/\s*\|\s*LinkedIn.*$/i, "").split(" - ").slice(1).join(" · "), url: h.url, confidence: h.title.toLowerCase().includes(p.name.toLowerCase()) ? 0.7 : 0.4 } : null;
    }
    return NextResponse.json({ enriched: out, available: Object.values(out).some((v) => v !== null) || !!(process.env.TAVILY_API_KEY || process.env.SERPER_API_KEY) });
  }
  if (b.action === "plan" && typeof b.person?.id === "string") {
    const p = b.person;
    store()[p.id] = { ...store()[p.id], plan: true };
    const saved = await neo(`${EVENT_CYPHER}
WITH y, e MERGE (p:Person {id: $id}) SET p.name = $name, p.title = $title, p.ws = 'hwbay4'
MERGE (p)-[a:ATTENDING]->(e) SET a.source = 'guest list you pasted'
MERGE (y)-[w:WANTS_TO_MEET]->(p) SET w.score = $score, w.why = $why
FOREACH (_ IN CASE WHEN $company <> '' THEN [1] ELSE [] END |
  MERGE (c:Company {name: $company, ws: 'hwbay4'}) MERGE (p)-[:WORKS_AT]->(c))`, { ...ev, id: p.id, name: String(p.name).slice(0, 80), title: String(p.title ?? "").slice(0, 120), company: String(p.company ?? "").slice(0, 80), score: Number(p.score) || 0, why: String(p.why ?? "").slice(0, 300) });
    return NextResponse.json({ ok: true, neo4j: saved });
  }
  if (b.action === "met" && typeof b.id === "string" && WARMTH[b.sentiment] !== undefined) {
    const warmth = WARMTH[b.sentiment];
    store()[b.id] = { ...store()[b.id], warmth, note: String(b.note ?? "").slice(0, 300) };
    const saved = await neo(`MATCH (y:You {id: 'you_maria'}), (p:Person {id: $id, ws: 'hwbay4'})
MERGE (y)-[k:KNOWS]->(p) SET k.warmth = $warmth, k.lastContact = date(), k.metAt = $eid
CREATE (c:Conversation {id: randomUUID(), at: datetime(), note: $note, sentiment: $sentiment, ws: 'hwbay4'})
MERGE (y)-[:HAD]->(c) MERGE (c)-[:WITH]->(p)`, { id: b.id, warmth, eid: HWBAY4.id, note: String(b.note ?? ""), sentiment: b.sentiment });
    return NextResponse.json({ ok: true, warmth, neo4j: saved });
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
