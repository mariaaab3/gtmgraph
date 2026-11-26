// Load everything else into Neo4j (idempotent MERGEs over the HTTPS Query API or Bolt):
//   1. the core engine's graph (GET <APP_URL>/api/state): Company -> ws:'discovery', the rest -> ws:'core'
//      (same scheme as syncNeo4j in src/lib/graph.ts, which can't reach Aura over Bolt from the cloud)
//   2. HackWithBay 4.0: public event facts + organisers (ws:'hwbay4'), and the fictional rehearsal
//      guest list as ws:'hwbay4', sample:true (never real attendees)
//   3. cross-source links: (a)-[:SAME_AS]->(b) between company nodes in different workspaces that share a domain
//   node scripts/load-all-neo4j.mjs [http://localhost:3000]
const APP = process.argv[2] || process.env.APP_URL || "http://localhost:3000";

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
const okLabel = (l) => /^[A-Za-z][A-Za-z0-9_]*$/.test(l);
const flat = (p) => Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) =>
  ["string", "number", "boolean"].includes(typeof v) || (Array.isArray(v) && v.every((x) => typeof x === "string"))));

// 1. core engine graph
const st = await (await fetch(APP + "/api/state")).json();
const wsOf = new Map();
const byLabel = {};
for (const n of st.nodes) { if (!okLabel(n.label)) continue; const ws = n.label === "Company" ? "discovery" : "core"; wsOf.set(n.id, ws); (byLabel[n.label] ??= []).push({ id: n.id, name: n.name, ws, props: flat(n.props) }); }
for (const [label, rows] of Object.entries(byLabel))
  await run(`UNWIND $rows AS r MERGE (x:${label} {id: r.id, ws: r.ws}) SET x += r.props, x.name = r.name, x.loaded_from = 'core engine /api/state'`, { rows });
const byType = {};
for (const e of st.edges) if (okLabel(e.type) && wsOf.has(e.from) && wsOf.has(e.to)) (byType[e.type] ??= []).push({ a: e.from, aw: wsOf.get(e.from), b: e.to, bw: wsOf.get(e.to), props: flat(e.props) });
for (const [type, rows] of Object.entries(byType))
  await run(`UNWIND $rows AS r MATCH (a {id: r.a, ws: r.aw}), (b {id: r.b, ws: r.bw}) MERGE (a)-[x:${type}]->(b) SET x += r.props`, { rows });
console.log("core", st.nodes.length, "nodes", st.edges.length, "edges");

// 2. HackWithBay 4.0
const EV = { id: "evt_hwbay4", name: "HackwithBay 4.0", date: "2026-11-24", venue: "AWS Builder Loft", city: "San Francisco, CA", theme: "Thoughtful Agents for Productivity", source_url: "https://luma.com/x05cmrqh", source: "luma.com (public event page)" };
await run(`MERGE (e:Event {id: $id, ws: 'hwbay4'}) SET e += $p`, { id: EV.id, p: EV });
const ORGS = [{ id: "org_devnovate", name: "Devnovate", role: "Presenter", url: "https://luma.com/devnovate" }, { id: "org_awsloft", name: "AWS Builder Loft", role: "Host", url: "https://luma.com/user/awsbuilderloft" }];
await run(`UNWIND $rows AS r MERGE (o:Organization {id: r.id, ws: 'hwbay4'}) SET o.name = r.name, o.source_url = r.url, o.source = 'luma.com'
  WITH o, r MATCH (e:Event {id: 'evt_hwbay4', ws: 'hwbay4'}) MERGE (o)-[x:ORGANIZES]->(e) SET x.role = r.role, x.source_url = $src`, { rows: ORGS, src: EV.source_url });
const src = (await import("fs")).readFileSync(new URL("../src/lib/whynow/events.ts", import.meta.url), "utf8");
const list = (src.match(/SAMPLE_GUEST_LIST = `([^`]*)`/)?.[1] ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
const guests = list.map((line, i) => { const [name, rest = ""] = line.split(/\s+[·—]\s+/); return { id: `hw_sample_${i}`, name, line: rest }; });
await run(`UNWIND $rows AS r MERGE (p:Person {id: r.id, ws: 'hwbay4'}) SET p.name = r.name, p.headline = r.line, p.sample = true, p.source = 'fictional rehearsal guest list'
  WITH p MATCH (e:Event {id: 'evt_hwbay4', ws: 'hwbay4'}) MERGE (p)-[x:ATTENDS {sample: true}]->(e)`, { rows: guests });
console.log("hwbay4 event + organisers +", guests.length, "sample guests");

// 3. same company seen by several sources
const same = await run(`MATCH (a), (b) WHERE (a:Company OR a:Prospect) AND (b:Company OR b:Prospect) AND a.domain IS NOT NULL AND a.domain <> '' AND toLower(a.domain) = toLower(b.domain) AND a.ws < b.ws
  MERGE (a)-[x:SAME_AS]->(b) SET x.on = 'domain', x.domain = a.domain RETURN count(x) AS n`);
console.log("SAME_AS links", JSON.stringify(same.values ?? same.records?.length));
