import { getState, uid, think } from "./store";
import { meter } from "./billing";
import type { EdgeType, GraphNode, Insight } from "./types";

// Dynamic Knowledge Graph.
// An in-process property graph (labels + directed typed edges) that mirrors
// to Neo4j when NEO4J_URI is set. The reasoning queries below are expressed
// as Cypher (shown in the UI) and evaluated with the same semantics in-process.

export function upsertNode(label: GraphNode["label"], id: string, name: string, props: Record<string, unknown> = {}) {
  const s = getState();
  const existing = s.nodes.find((n) => n.id === id);
  if (existing) {
    existing.props = { ...existing.props, ...props };
    existing.name = name;
    return existing;
  }
  const n: GraphNode = { id, label, name, props };
  s.nodes.push(n);
  return n;
}

export function addEdge(type: EdgeType, from: string, to: string, props: Record<string, unknown> = {}) {
  const s = getState();
  if (s.edges.some((e) => e.type === type && e.from === from && e.to === to)) return;
  s.edges.push({ id: uid("e"), type, from, to, props });
}

const node = (id: string) => getState().nodes.find((n) => n.id === id);
const out = (id: string, type?: EdgeType) => getState().edges.filter((e) => e.from === id && (!type || e.type === type));
const into = (id: string, type?: EdgeType) => getState().edges.filter((e) => e.to === id && (!type || e.type === type));

/** Resolve a free-text employer name to a Company node id (creating one if new). */
export function companyNodeByName(name: string) {
  const s = getState();
  const found = s.nodes.find((n) => n.label === "Company" && n.name.toLowerCase() === name.toLowerCase());
  if (found) return found.id;
  const id = `co_ext_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
  upsertNode("Company", id, name, { external: true });
  return id;
}

export const CYPHER = {
  warm_intro: `MATCH (connector:Person)-[:works_at|previously_employed_at|studied_at]->(bridge)
      <-[:previously_employed_at|studied_at|works_at]-(target:Person)-[:works_at]->(c:Company)
WHERE connector <> target AND NOT (connector)-[:works_at]->(c)
RETURN connector, bridge, target, c`,
  job_to_cycle: `MATCH (c:Company)-[:has_signal]->(s:Signal {type:'job_posting'}),
      (p:Product)-[:matched_to]->(c)
WHERE s.date > date() - duration('P30D')
RETURN c, s ORDER BY s.strength DESC`,
  displacement: `MATCH (c:Company)-[:uses]->(k:Competitor)<-[:competes_with]-(p:Product),
      (c)-[:has_signal]->(s:Signal)
WHERE s.type IN ['renewal','churn']
RETURN c, k, s`,
};

export function runReasoning(): Insight[] {
  const s = getState();
  const insights: Insight[] = [];
  const productId = s.nodes.find((n) => n.label === "Product")?.id;
  const matched = new Set(productId ? out(productId, "matched_to").map((e) => e.to) : []);

  // 1. Warm intro paths (multi-hop: Person → shared employer/school → Person → target Company)
  meter("graph_query", 1, { query: "warm_intro" });
  think("Builder", "graph", "Traversing (Person)-[:previously_employed_at|studied_at]->()<-[...]-(Person) for warm-intro paths");
  const people = s.nodes.filter((n) => n.label === "Person");
  for (const target of people) {
    const targetCo = out(target.id, "works_at")[0]?.to;
    if (!targetCo || !matched.has(targetCo)) continue;
    const bridges = [
      ...out(target.id, "previously_employed_at"),
      ...out(target.id, "studied_at"),
      ...out(target.id, "works_at"),
    ];
    for (const b of bridges) {
      const connectors = [
        ...into(b.to, "previously_employed_at"),
        ...into(b.to, "studied_at"),
        ...into(b.to, "works_at"),
      ].filter((e) => e.from !== target.id);
      for (const ce of connectors) {
        const connector = node(ce.from);
        const connectorCo = out(ce.from, "works_at")[0]?.to;
        if (!connector || connector.label !== "Person" || connectorCo === targetCo) continue;
        // Skip "both currently work there" – that's same-company, not an intro
        if (b.type === "works_at" && ce.type === "works_at") continue;
        const bridge = node(b.to)!;
        const key = [connector.id, target.id].sort().join("|");
        if (insights.some((i) => i.kind === "warm_intro" && i.pathIds.slice().sort().join("|").includes(key))) continue;
        const rel = (t: EdgeType) => (t === "studied_at" ? "studied at" : t === "works_at" ? "works at" : "previously at");
        insights.push({
          id: uid("ins"),
          kind: "warm_intro",
          title: `${connector.name} can introduce ${target.name} (${node(targetCo)?.name})`,
          path: [connector.name, `${rel(ce.type)} ${bridge.name}`, `${rel(b.type)} ← ${target.name}`, node(targetCo)?.name ?? ""],
          pathIds: [connector.id, bridge.id, target.id, targetCo],
          cypher: CYPHER.warm_intro,
          targetCompanyId: targetCo,
        });
      }
    }
  }

  // 2. Job requisitions → active buying cycle
  meter("graph_query", 1, { query: "job_to_cycle" });
  think("Builder", "graph", "Linking recent (:Signal {type:'job_posting'}) nodes to matched accounts");
  for (const cid of matched) {
    for (const e of out(cid, "has_signal")) {
      const sig = node(e.to);
      if (sig?.props.type === "job_posting") {
        insights.push({
          id: uid("ins"),
          kind: "job_to_cycle",
          title: `${node(cid)?.name} is likely in an active AP evaluation`,
          path: [node(cid)?.name ?? "", "has_signal", String(sig.name)],
          pathIds: [cid, sig.id],
          cypher: CYPHER.job_to_cycle,
          targetCompanyId: cid,
        });
      }
    }
  }

  // 3. Competitor displacement (uses competitor + renewal/churn signal)
  meter("graph_query", 1, { query: "displacement" });
  think("Builder", "graph", "Evaluating (Company)-[:uses]->(Competitor) ∧ renewal/churn signals for displacement");
  for (const cid of matched) {
    const uses = out(cid, "uses");
    if (!uses.length) continue;
    const sigs = out(cid, "has_signal").map((e) => node(e.to)).filter((n) => n && ["renewal", "churn"].includes(String(n.props.type)));
    for (const u of uses) {
      for (const sig of sigs) {
        insights.push({
          id: uid("ins"),
          kind: "displacement",
          title: `Displace ${node(u.to)?.name} at ${node(cid)?.name}`,
          path: [node(cid)?.name ?? "", `uses ${node(u.to)?.name}`, String(sig!.name)],
          pathIds: [cid, u.to, sig!.id],
          cypher: CYPHER.displacement,
          targetCompanyId: cid,
        });
      }
    }
  }
  s.insights = insights;
  think("Builder", "graph", `Graph reasoning produced ${insights.length} insights (${s.nodes.length} nodes, ${s.edges.length} edges)`);
  void syncNeo4j();
  return insights;
}

/** Mirror the graph to Neo4j if configured (MERGE is idempotent). */
export async function syncNeo4j() {
  if (!process.env.NEO4J_URI) return;
  try {
    const neo4j = (await import("neo4j-driver")).default;
    const driver = neo4j.driver(
      process.env.NEO4J_URI,
      neo4j.auth.basic(process.env.NEO4J_USER || "neo4j", process.env.NEO4J_PASSWORD || "")
    );
    const session = driver.session();
    const s = getState();
    for (const n of s.nodes) {
      await session.run(`MERGE (x:${n.label} {id:$id}) SET x.name=$name, x += $props, x.ws=$ws`, {
        id: n.id,
        name: n.name,
        ws: n.label === "Company" ? "discovery" : "core",
        props: Object.fromEntries(Object.entries(n.props).filter(([, v]) =>
          ["string", "number", "boolean"].includes(typeof v) || (Array.isArray(v) && v.every((x) => typeof x === "string")))),
      });
    }
    for (const e of s.edges) {
      const props = Object.fromEntries(Object.entries(e.props).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v)));
      await session.run(`MATCH (a {id:$from}),(b {id:$to}) MERGE (a)-[r:${e.type}]->(b) SET r += $props`, { from: e.from, to: e.to, props });
    }
    await session.close();
    await driver.close();
    think("Builder", "graph", `Synced ${s.nodes.length} nodes / ${s.edges.length} edges to Neo4j`);
  } catch (err) {
    think("Builder", "validation", `Neo4j sync skipped: ${(err as Error).message}`);
  }
}
