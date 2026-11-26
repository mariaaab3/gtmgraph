import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import { fetchRounds, ingestParams, INGEST_CYPHER, roundsGraph, type FRRound, type FROptions } from "@/lib/whynow/fireround";

export const dynamic = "force-dynamic";

// Fireround funding feed.
// GET                                   → cached rounds + graph (live cache if pulled, else labelled sample)
// POST { action: "pull", q?, since?, stage?, limit?, pages? } → live Fireround (needs FIRECRAWL_API_KEY), caches, upserts to Neo4j
// POST { action: "ingest" }             → upsert whatever is cached into Neo4j
const CACHE = path.join(process.cwd(), "data", "fireround-cache.json");
const SAMPLE = path.join(process.cwd(), "data", "fireround-sample.json");
const MAX_PAGES = 5; // 5 credits per call

async function readJson(p: string) { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return null; } }
async function loadCache(): Promise<{ rounds: FRRound[]; fetchedAt: string | null; query: FROptions | null; sample: boolean }> {
  const live = await readJson(CACHE);
  if (live?.rounds?.length) return { ...live, sample: false };
  const s = await readJson(SAMPLE);
  return { rounds: s?.rounds ?? [], fetchedAt: null, query: null, sample: true };
}

async function ingest(rounds: FRRound[]): Promise<{ neo4j: boolean; rounds?: number; error?: string }> {
  if (!process.env.NEO4J_URI) return { neo4j: false };
  try {
    // Same driver as the main model: Bolt locally, HTTPS Query API where only HTTPS gets out.
    const { neoDriver } = await import("@/lib/whynow/neo4j");
    const session = (await neoDriver()).session();
    try {
      for (const c of ["CREATE CONSTRAINT fr_round IF NOT EXISTS FOR (f:FundingRound) REQUIRE f.id IS UNIQUE", "CREATE CONSTRAINT fr_inv IF NOT EXISTS FOR (i:Investor) REQUIRE i.id IS UNIQUE"]) await session.run(c).catch(() => {});
      const r = await session.run(INGEST_CYPHER, ingestParams(rounds));
      return { neo4j: true, rounds: Number(r.records[0]?.get("rounds") ?? 0) };
    } finally { await session.close(); }
  } catch (e) { return { neo4j: false, error: (e as Error).message.slice(0, 200) }; }
}

export async function GET() {
  const c = await loadCache();
  return NextResponse.json({ ...c, live: !!process.env.FIRECRAWL_API_KEY, graph: roundsGraph(c.rounds) });
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  if (b.action === "pull") {
    const query: FROptions = { q: b.q, since: b.since, stage: b.stage, limit: Math.min(50, Number(b.limit) || 20) };
    const pages = Math.min(MAX_PAGES, Math.max(1, Number(b.pages) || 1));
    const rounds: FRRound[] = [];
    let cursor: string | undefined;
    try {
      for (let p = 0; p < pages; p++) {
        const { rounds: rs, next } = await fetchRounds({ ...query, cursor });
        rounds.push(...rs);
        if (!next) break;
        cursor = next;
      }
    } catch (e) {
      const c = await loadCache();
      return NextResponse.json({ error: (e as Error).message, fallback: true, ...c, graph: roundsGraph(c.rounds) }, { status: 200 });
    }
    const uniq = [...new Map(rounds.map((r) => [r.id, r])).values()];
    const fetchedAt = new Date().toISOString();
    await fs.mkdir(path.dirname(CACHE), { recursive: true });
    await fs.writeFile(CACHE, JSON.stringify({ rounds: uniq, fetchedAt, query }, null, 1));
    const neo = await ingest(uniq);
    return NextResponse.json({ rounds: uniq, fetchedAt, query, sample: false, credits: pages * 5, neo4j: neo.neo4j, ingested: neo.rounds ?? 0, ...(neo.error ? { neo4jError: neo.error } : {}), graph: roundsGraph(uniq) });
  }
  if (b.action === "ingest") {
    const c = await loadCache();
    return NextResponse.json({ sample: c.sample, count: c.rounds.length, ...(await ingest(c.rounds)) });
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
