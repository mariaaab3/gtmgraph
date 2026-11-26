// Load data/realdata.json into Neo4j (ws:'realdata'), idempotent MERGEs.
// Uses the HTTPS Query API when NEO4J_TRANSPORT=http (Aura from the cloud), else Bolt.
// Every node and relationship carries source_url, source, date, confidence.
import fs from "fs";

const data = JSON.parse(fs.readFileSync("data/realdata.json", "utf8"));
const WS = "realdata";

async function runner() {
  if (process.env.NEO4J_TRANSPORT === "http") {
    const h = process.env.NEO4J_URI.replace(/^[^:]+:\/\//, "").replace(/[:/].*$/, "");
    const url = `https://${h}/db/${process.env.NEO4J_DATABASE || "neo4j"}/query/v2`;
    const auth = "Basic " + Buffer.from(`${process.env.NEO4J_USER || process.env.NEO4J_USERNAME || "neo4j"}:${process.env.NEO4J_PASSWORD}`).toString("base64");
    return async (statement, parameters = {}) => {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", authorization: auth }, body: JSON.stringify({ statement, parameters }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.errors?.length) throw new Error(`Neo4j ${r.status}: ${j.errors?.[0]?.message}`);
      return j.data;
    };
  }
  const neo4j = (await import("neo4j-driver")).default;
  const d = neo4j.driver(process.env.NEO4J_URI, neo4j.auth.basic(process.env.NEO4J_USER || "neo4j", process.env.NEO4J_PASSWORD));
  return async (statement, parameters = {}) => { const s = d.session(); try { return await s.run(statement, parameters); } finally { await s.close(); } };
}
const run = await runner();
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

const companies = data.companies.map((c) => ({
  id: `rd_co_${c.domain || slug(c.name)}`, name: c.name, domain: c.domain || null, industry: c.industry, hq: c.hq, description: c.description,
  employees: c.employees ?? null, fit: c.fit, intent: c.intent, score: c.score, tier: c.tier,
  source_url: c.round.source_url, source: c.round.source, date: c.round.announcedOn || null, confidence: c.round.confidence,
  round: c.round, leaders: c.leaders ?? [], roles: c.openRoles ?? [],
}));

await run(`UNWIND $rows AS r
MERGE (c:Company {id: r.id}) SET c.name=r.name, c.domain=r.domain, c.industry=r.industry, c.hq=r.hq, c.description=r.description,
  c.employees=r.employees, c.fit=r.fit, c.intent=r.intent, c.score=r.score, c.tier=r.tier,
  c.source_url=r.source_url, c.source=r.source, c.date=r.date, c.confidence=r.confidence, c.ws=$ws
MERGE (f:FundingRound {id: r.id + '_round'}) SET f.name = r.name + ' ' + r.round.round, f.round=r.round.round, f.amount_usd_m=r.round.amountUsdM,
  f.announced_on=r.round.announcedOn, f.evidence=r.round.evidence,
  f.source_url=r.round.source_url, f.source=r.round.source, f.date=r.round.announcedOn, f.confidence=r.round.confidence, f.ws=$ws
MERGE (c)-[x:RAISED]->(f) SET x.source_url=r.round.source_url, x.source=r.round.source, x.date=r.round.announcedOn, x.confidence=r.round.confidence, x.ws=$ws
WITH r, f
UNWIND [i IN r.round.leadInvestors | {name: i, lead: true}] + [i IN r.round.otherInvestors | {name: i, lead: false}] AS inv
MERGE (v:Investor {id: 'rd_inv_' + toLower(replace(inv.name, ' ', '_'))}) SET v.name = inv.name, v.ws=$ws,
  v.source_url=r.round.source_url, v.source=r.round.source, v.date=r.round.announcedOn, v.confidence=r.round.confidence
MERGE (v)-[y:INVESTED_IN]->(f) SET y.lead=inv.lead, y.source_url=r.round.source_url, y.source=r.round.source, y.date=r.round.announcedOn, y.confidence=r.round.confidence, y.ws=$ws`,
  { rows: companies, ws: WS });

const people = companies.flatMap((c) => c.leaders.map((l) => ({ id: `rd_p_${slug(l.name)}_${slug(c.name)}`, cid: c.id, name: l.name, title: l.title,
  email: l.email?.address ?? null, email_status: l.email?.verification ?? null, source_url: l.source_url, source: l.source, date: l.date, confidence: l.confidence })));
if (people.length) await run(`UNWIND $rows AS r MATCH (c:Company {id: r.cid})
MERGE (p:Person {id: r.id}) SET p.name=r.name, p.title=r.title, p.email=r.email, p.email_status=r.email_status,
  p.source_url=r.source_url, p.source=r.source, p.date=r.date, p.confidence=r.confidence, p.ws=$ws
MERGE (p)-[w:works_at]->(c) SET w.source_url=r.source_url, w.source=r.source, w.date=r.date, w.confidence=r.confidence, w.ws=$ws`, { rows: people, ws: WS });

const sigs = companies.flatMap((c) => [
  { id: `${c.id}_sig_funding`, cid: c.id, type: "funding", name: `Raised ${c.round.amountUsdM ? "$" + c.round.amountUsdM + "M " : ""}${c.round.round}`, source_url: c.round.source_url, source: c.round.source, date: c.round.announcedOn || null, confidence: c.round.confidence },
  ...c.roles.map((r, i) => ({ id: `${c.id}_sig_job_${i}`, cid: c.id, type: "job_posting", name: `Hiring: ${r.title}`, source_url: r.source_url, source: r.source, date: r.date, confidence: r.confidence })),
]);
await run(`UNWIND $rows AS r MATCH (c:Company {id: r.cid})
MERGE (s:Signal {id: r.id}) SET s.name=r.name, s.type=r.type, s.source_url=r.source_url, s.source=r.source, s.date=r.date, s.confidence=r.confidence, s.ws=$ws
MERGE (c)-[h:has_signal]->(s) SET h.source_url=r.source_url, h.source=r.source, h.date=r.date, h.confidence=r.confidence, h.ws=$ws`, { rows: sigs, ws: WS });

const comps = data.competitors.map((k) => ({ id: `rd_comp_${slug(k.name)}`, name: k.name, category: k.category, positioning: k.positioning,
  pricing: k.tiers.map((t) => `${t.name}: ${t.price}`).join(" · "), source_url: k.source_url, source: k.source, date: k.date, confidence: k.confidence }));
await run(`MERGE (p:Product {id: 'product'}) ON CREATE SET p.name = 'Ledgerline'
WITH p UNWIND $rows AS r
MERGE (k:Competitor {id: r.id}) SET k.name=r.name, k.category=r.category, k.positioning=r.positioning, k.pricing=r.pricing,
  k.source_url=r.source_url, k.source=r.source, k.date=r.date, k.confidence=r.confidence, k.ws=$ws
MERGE (p)-[e:competes_with]->(k) SET e.source_url=r.source_url, e.source=r.source, e.date=r.date, e.confidence=r.confidence, e.ws=$ws`, { rows: comps, ws: WS });

const count = await run(`MATCH (n {ws:$ws}) RETURN count(n) AS nodes, sum(CASE WHEN n.source_url IS NOT NULL AND n.date IS NOT NULL THEN 1 ELSE 0 END) AS sourced`, { ws: WS });
console.log("Neo4j realdata:", JSON.stringify(count.values ?? count.records?.map((r) => r.toObject())));
