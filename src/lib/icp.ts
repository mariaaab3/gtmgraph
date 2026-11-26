import { z } from "zod";
import { getState, uid, now, audit, think } from "./store";
import { upsertNode, addEdge, syncNeo4j } from "./graph";
import type { ICP, ExpansionSegment, Persona } from "./types";

// Module 1 · ICP engine: output schema, validation and graph write-back.
// The schema is sent to Claude as a structured-output format, so a live
// response is guaranteed to parse; we still validate + clamp before use.

const field = <T extends z.ZodType>(value: T) =>
  z.object({
    value,
    confidence: z.number().describe("0.00-1.00 certainty for this field"),
    rationale: z.string().describe("One sentence citing the intake evidence behind this field"),
  });

const SENIORITY = ["C-Level", "VP", "Director", "Manager", "IC"] as const;

export const IcpOutputSchema = z.object({
  icp: z.object({
    summary: z.string(),
    industries: field(z.array(z.object({ name: z.string(), naics: z.string().describe("2-6 digit NAICS code") }))),
    companySize: field(
      z.object({
        minEmployees: z.number(),
        maxEmployees: z.number(),
        revenueBand: z.string(),
        headcountTiers: z.array(z.string()).describe('e.g. "201-500", "501-1000"'),
        revenueBands: z.array(z.string()).describe('e.g. "$50M-$100M"'),
      })
    ),
    geographies: field(z.array(z.string())),
    personas: field(
      z.array(
        z.object({
          title: z.string(),
          function: z.string(),
          seniority: z.enum(SENIORITY),
          pains: z.array(z.string()),
          tone: z.string(),
          maxWords: z.number(),
          cta: z.string(),
        })
      )
    ),
    triggers: field(z.array(z.string()).describe("High-value trigger events: tech stack changes, exec hires, funding, etc.")),
    negativeSignals: field(z.array(z.string())),
    valueProps: field(z.array(z.string())),
  }),
  expansions: z.array(
    z.object({
      name: z.string(),
      naics: z.string(),
      reasoning: z.string(),
      evidenceSnippet: z.string().describe("Quote from the intake that supports this segment"),
      confidence: z.number(),
    })
  ),
});
export type IcpOutput = z.infer<typeof IcpOutputSchema>;

const FIELDS = ["industries", "companySize", "geographies", "personas", "triggers", "negativeSignals", "valueProps"] as const;
const clamp = (n: unknown) => Math.round(Math.min(1, Math.max(0, Number(n) || 0)) * 100) / 100;

const TIERS: [number, number, string][] = [
  [1, 50, "1-50"], [51, 200, "51-200"], [201, 500, "201-500"], [501, 1000, "501-1000"], [1001, 5000, "1001-5000"], [5001, 1e9, "5000+"],
];
export function tiersFor(min: number, max: number) {
  return TIERS.filter(([lo, hi]) => hi > min && lo <= max).map(([, , t]) => t);
}

/** Validate + normalise whatever came back (live or heuristic) into an ICP. */
export function normalizeIcp(raw: unknown, version: number, engine: ICP["engine"]): { icp: ICP; expansions: ExpansionSegment[] } {
  const r = raw as { icp: ICP; expansions: (Partial<ExpansionSegment> & { evidenceSnippet?: string })[] };
  const icp = { ...r.icp, version, approved: false, engine } as ICP;
  for (const k of FIELDS) {
    const f = icp[k] as { confidence: number; rationale: string };
    f.confidence = clamp(f.confidence);
    f.rationale ||= "No rationale given.";
  }
  const cs = icp.companySize.value;
  cs.headcountTiers = cs.headcountTiers?.length ? cs.headcountTiers : tiersFor(cs.minEmployees, cs.maxEmployees);
  cs.revenueBands = cs.revenueBands?.length ? cs.revenueBands : [cs.revenueBand];
  icp.personas.value = icp.personas.value.map((p) => ({
    ...p,
    seniority: (SENIORITY as readonly string[]).includes(p.seniority) ? p.seniority : "Director",
    maxWords: Math.min(200, Math.max(50, Number(p.maxWords) || 110)),
  })) as Persona[];
  icp.overallConfidence = clamp(FIELDS.reduce((a, k) => a + (icp[k] as { confidence: number }).confidence, 0) / FIELDS.length);
  const expansions: ExpansionSegment[] = (r.expansions ?? []).map((e) => ({
    id: e.id ?? uid("exp"),
    name: e.name ?? "Unnamed segment",
    naics: e.naics ?? "—",
    reasoning: e.reasoning ?? "",
    evidence: e.evidence ?? [{ url: "intake://customers", title: "Founder-supplied intake", snippet: e.evidenceSnippet ?? "", retrievedAt: now() }],
    confidence: clamp(e.confidence),
    status: "suggested",
  }));
  return { icp, expansions };
}

/** Founder edits a suggested segment, then it is accepted as a new ICP version. */
export function adjustExpansion(id: string, edits: { name?: string; naics?: string; reasoning?: string }) {
  const s = getState();
  const e = s.expansions.find((x) => x.id === id);
  if (!e) return null;
  if (!e.original) e.original = { name: e.name, naics: e.naics };
  if (edits.name?.trim()) e.name = edits.name.trim();
  if (edits.naics?.trim()) e.naics = edits.naics.trim();
  if (edits.reasoning?.trim()) e.reasoning = edits.reasoning.trim();
  e.adjusted = true;
  audit("rep", "Founder", "Expansion adjusted", `${e.original.name} → ${e.name} (${e.naics})`);
  return e;
}

/**
 * Write the approved ICP into the main graph (mirrored to Neo4j):
 * (:Product)-[:has_icp]->(:ICP)-[:targets]->(:Segment)
 *                              -[:for_persona]->(:Persona)
 *                              -[:watches_for]->(:Signal {kind:'trigger'})
 */
export function writeIcpToGraph() {
  const s = getState();
  const icp = s.icp;
  if (!icp) return;
  const productId = "product";
  upsertNode("Product", productId, s.intake.name, { pricing: s.intake.pricing, description: s.intake.description });
  const icpId = `icp_v${icp.version}`;
  upsertNode("ICP", icpId, `ICP v${icp.version}`, {
    version: icp.version,
    summary: icp.summary,
    confidence: icp.overallConfidence ?? null,
    minEmployees: icp.companySize.value.minEmployees,
    maxEmployees: icp.companySize.value.maxEmployees,
    headcountTiers: icp.companySize.value.headcountTiers ?? [],
    revenueBand: icp.companySize.value.revenueBand,
    geographies: icp.geographies.value,
    engine: icp.engine ?? "heuristic",
    approvedAt: now(),
  });
  addEdge("has_icp", productId, icpId, { active: true });
  for (const ind of icp.industries.value) {
    const sid = `seg_${ind.naics.replace(/\W/g, "") || ind.name.toLowerCase().replace(/\W+/g, "_")}`;
    const exp = s.expansions.find((e) => e.status === "accepted" && e.name === ind.name);
    upsertNode("Segment", sid, ind.name, { naics: ind.naics, status: exp ? "expansion" : "core", adjusted: !!exp?.adjusted });
    addEdge("targets", icpId, sid, { confidence: exp?.confidence ?? icp.industries.confidence });
  }
  for (const p of icp.personas.value) {
    const pid = `persona_${p.title.toLowerCase().replace(/\W+/g, "_")}`;
    upsertNode("Persona", pid, p.title, { function: p.function, seniority: p.seniority, tone: p.tone, maxWords: p.maxWords });
    addEdge("for_persona", icpId, pid, { confidence: icp.personas.confidence });
  }
  icp.triggers.value.forEach((t, i) => {
    const tid = `trigger_${icp.version}_${i}`;
    upsertNode("Signal", tid, t, { kind: "trigger" });
    addEdge("watches_for", icpId, tid, { confidence: icp.triggers.confidence });
  });
  think("Builder", "graph", `MERGE (:Product)-[:has_icp]->(:ICP {version:${icp.version}}) with ${icp.industries.value.length} segments, ${icp.personas.value.length} personas, ${icp.triggers.value.length} triggers`);
  void syncNeo4j();
}
