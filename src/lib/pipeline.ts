import { getState, save, uid, now, audit, think, sleep, DEFAULT_INTAKE } from "./store";
import { llmJSON } from "./llm";
import { loadRealData, realProspects, realCompetitors } from "./realdata";
import { apifyReady, apifyCrawlCompanies, companyDomains } from "./apify";
import { unipileReady, unipileEmail, unipileLinkedIn, resetUnipileRun } from "./unipile";
import { IcpOutputSchema, normalizeIcp, writeIcpToGraph, type IcpOutput } from "./icp";
import { meter, requireCredits, CreditError } from "./billing";
import { upsertNode, addEdge, companyNodeByName, runReasoning } from "./graph";
import { webSearch, checkMX, enrichPerson, demoEnrich } from "./providers";
import { say, askHuman, resolveHuman, reviewDraft, securityScan } from "./agents";
import { DEMO_COMPANIES, DEMO_COMPETITORS } from "./mockdata";
import type { ICP, ExpansionSegment, Company, Person, Competitor, Signal, OutreachStep, Lead, Stage, Citation, Persona } from "./types";

const isDemoProduct = () => getState().intake.name === DEFAULT_INTAKE.name;
const pause = () => sleep(process.env.ANTHROPIC_API_KEY ? 0 : 350); // keeps the demo "thinking" feed readable

// ───────────────────────────── Module 1: ICP ─────────────────────────────

function heuristicICP(): { icp: ICP; expansions: ExpansionSegment[] } {
  const s = getState();
  const text = `${s.intake.description} ${s.intake.features} ${s.intake.customers}`.toLowerCase();
  const excluded = s.intake.regionsExcluded.split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  const cite = (snippet: string): Citation[] => [{ url: "intake://customers", title: "Founder-supplied reference wins", snippet, retrievedAt: now() }];

  if (isDemoProduct() || /invoice|accounts.payable|\bap\b/.test(text)) {
    return {
      icp: {
        summary: "US/Canada mid-market companies with high PO-backed invoice volume on a cloud ERP, where finance leaders are scaling without adding AP headcount.",
        industries: {
          value: [
            { name: "Wholesale / Distribution", naics: "4244" },
            { name: "Third-Party Logistics", naics: "4885" },
            { name: "Multi-site Healthcare (DSO, clinics)", naics: "6212" },
            { name: "Building Materials Wholesale", naics: "4233" },
          ],
          confidence: 0.86,
          rationale: "All three reference wins (food distributor, dental group, 3PL) are invoice-heavy, multi-location operators.",
        },
        companySize: { value: { minEmployees: 200, maxEmployees: 2000, revenueBand: "$50M–$500M" }, confidence: 0.78, rationale: "Constraint '<200 invoices/month not a fit' + ACV $30–90k maps to mid-market." },
        geographies: { value: ["United States", "Canada"], confidence: 0.82, rationale: `Excluded regions: ${excluded.join(", ") || "none"}; English/Spanish only.` },
        personas: {
          value: [
            { title: "CFO / VP Finance", function: "Finance", seniority: "C-Level", pains: ["Scaling AP without headcount", "Fraud & duplicate payments", "Close speed"], tone: "concise, ROI-led, peer-to-peer", maxWords: 110, cta: "15-min ROI walkthrough" },
            { title: "Controller / Director of Accounting", function: "Accounting", seniority: "Director", pains: ["Month-end close", "3-way match exceptions", "Audit trail"], tone: "practical, process-specific", maxWords: 130, cta: "See a 3-way match demo on your ERP" },
            { title: "AP Manager", function: "Accounts Payable", seniority: "Manager", pains: ["Manual keying", "Approval chasing"], tone: "friendly, empathetic", maxWords: 90, cta: "Quick look at Slack approvals" },
          ],
          confidence: 0.84,
          rationale: "Economic buyer = CFO; champion = Controller; user = AP Manager.",
        },
        triggers: {
          value: ["Hiring AP / finance-systems roles", "ERP migration to NetSuite / Sage Intacct / Dynamics", "New CFO / VP Finance / Controller hire", "Funding or PE recap", "M&A / new locations (invoice volume spike)", "Competitor contract renewal window"],
          confidence: 0.8,
          rationale: "Each trigger increases invoice volume or opens a tooling evaluation.",
        },
        negativeSignals: { value: ["Hiring freeze / layoffs", "On-prem ERP only (SAP ECC, Oracle EBS)", ...excluded.map((r) => `HQ in ${r}`), "< 200 employees"], confidence: 0.75, rationale: "From technical constraints and excluded regions." },
        valueProps: { value: ["Cut cost per invoice 60–75%", "Catch duplicate & fraudulent invoices", "Close books days faster", "Approve in Slack/Teams"], confidence: 0.83, rationale: "Quantified in reference wins." },
        version: 1,
        approved: false,
      },
      expansions: [
        { id: uid("exp"), name: "Multi-location veterinary groups", naics: "541940", reasoning: "Same operating model as the dental DSO win: roll-up M&A, many vendors, centralised AP.", evidence: cite("Multi-site dental group closed books 6 days faster"), confidence: 0.72, status: "suggested" },
        { id: uid("exp"), name: "Refrigerated warehousing / cold chain", naics: "493120", reasoning: "Adjacent to food distribution + 3PL; high utility & carrier invoice volume.", evidence: cite("Regional food distributor cut AP cost per invoice from $12 to $3"), confidence: 0.68, status: "suggested" },
        { id: uid("exp"), name: "PE-backed roll-ups (any vertical)", naics: "—", reasoning: "Post-acquisition AP consolidation across many ERPs is a non-obvious, urgent pain; duplicate detection maps to the $240k win.", evidence: cite("3PL logistics company caught $240k in duplicate invoices"), confidence: 0.61, status: "suggested" },
      ],
    };
  }
  // Generic heuristic for arbitrary products
  return {
    icp: {
      summary: `Mid-market B2B companies that match ${s.intake.name}'s reference customers.`,
      industries: { value: [{ name: "B2B Software", naics: "5112" }, { name: "Professional Services", naics: "5416" }], confidence: 0.45, rationale: "Heuristic engine (add ANTHROPIC_API_KEY for full inference)." },
      companySize: { value: { minEmployees: 50, maxEmployees: 1000, revenueBand: "$10M–$250M" }, confidence: 0.5, rationale: "Inferred from pricing text." },
      geographies: { value: ["United States"], confidence: 0.5, rationale: "Default." },
      personas: { value: [{ title: "VP Operations", function: "Operations", seniority: "VP", pains: ["Efficiency"], tone: "concise", maxWords: 110, cta: "15-min call" }], confidence: 0.4, rationale: "Default persona." },
      triggers: { value: ["Funding round", "Leadership hire", "Relevant job postings"], confidence: 0.55, rationale: "Common B2B triggers." },
      negativeSignals: { value: ["Hiring freeze", ...excluded.map((r) => `HQ in ${r}`)], confidence: 0.6, rationale: "From intake." },
      valueProps: { value: s.intake.features.split(/[,.]/).slice(0, 3).map((x) => x.trim()).filter(Boolean), confidence: 0.5, rationale: "From feature list." },
      version: 1,
      approved: false,
    },
    expansions: [],
  };
}

export async function runICP() {
  const s = getState();
  say("Planner", ["Builder", "Reviewer", "Security"], `New GTM run for **${s.intake.name}**. Milestones: (1) infer ICP, (2) discover accounts + competitors, (3) build graph, (4) enrich, (5) draft outreach, (6) HITL review. @Builder start with ICP inference.`);
  think("Planner", "reasoning", "Parsing intake: features, constraints, reference wins, pricing → ICP dimensions");
  await pause();
  const r = await llmJSON<IcpOutput>({
    agent: "Builder",
    task: "Infer structured ICP + adjacent expansion segments",
    system:
      "You are a B2B go-to-market strategist. Infer an Ideal Customer Profile from a product intake. Use real NAICS codes. Give headcount tiers and revenue bands. Every field carries a confidence 0.00-1.00 and a one-sentence rationale grounded in the intake; lower the confidence where the intake is vague. Triggers are concrete buying events (tech stack changes, key executive hires, funding, M&A, job postings). Suggest 2-4 expansion segments that are adjacent or non-obvious, each tied to a quoted intake snippet as evidence.",
    prompt: `Product intake:\n${JSON.stringify({ ...s.intake, chat: undefined }, null, 2)}`,
    schema: IcpOutputSchema,
    mock: heuristicICP as unknown as () => IcpOutput,
  });
  const { icp, expansions } = normalizeIcp(r.data, (s.icp?.version ?? 0) + 1, r.live ? "claude" : "heuristic");
  s.icp = icp;
  s.expansions = expansions;
  say("Builder", ["Reviewer"], `ICP v${icp.version} drafted: ${icp.industries.value.length} industries, ${icp.personas.value.length} personas, ${s.expansions.length} expansion segments. @Reviewer please sanity-check confidence scores.`, r.tokens, r.costUsd);
  const low = Object.entries(icp).filter(([, v]) => typeof v === "object" && v && "confidence" in v && (v as { confidence: number }).confidence < 0.6);
  say("Reviewer", ["Planner"], low.length ? `Low-confidence fields: ${low.map(([k]) => k).join(", ")} — recommend founder review.` : "All ICP fields ≥ 0.60 confidence. Grounded in intake evidence. ✓");
  askHuman("Planner", `ICP v${icp.version} schema is ready. Approve it before discovery runs?`, `icp_v${icp.version}`);
  audit("ai", "Builder", "ICP inferred", `v${icp.version}`, r.live ? "Claude" : "heuristic engine");
}

export function approveICP(edits?: Partial<ICP>) {
  const s = getState();
  if (!s.icp) return;
  if (edits) s.icp = { ...s.icp, ...edits };
  s.icp.approved = true;
  resolveHuman(`icp_v${s.icp.version}`, "approved");
  writeIcpToGraph();
  audit("rep", "Founder", "ICP approved", `v${s.icp.version}`);
}

export function setExpansion(id: string, status: ExpansionSegment["status"]) {
  const s = getState();
  const e = s.expansions.find((x) => x.id === id);
  if (!e || !s.icp) return;
  e.status = status;
  if (status === "accepted" && e.original) s.icp.industries.value = s.icp.industries.value.filter((i) => i.name !== e.original!.name);
  if (status === "accepted" && !s.icp.industries.value.some((i) => i.name === e.name)) {
    s.icp.industries.value.push({ name: e.name, naics: e.naics });
    s.icp.version += 1;
    s.icp.approved = false;
    askHuman("Planner", `Schema change: adding segment "${e.name}" creates ICP v${s.icp.version}. Approve?`, `icp_v${s.icp.version}`);
  }
  audit("rep", "Founder", `Expansion ${status}`, e.name);
}

// ───────────────────────── Module 2: Discovery ─────────────────────────

interface RawProspect {
  name: string; domain: string; industry: string; naics: string; employees: number; revenueBand: string; hq: string;
  description: string; usesCompetitor?: string;
  citations: Citation[];
  signals: { type: Signal["type"]; description: string; date: string; url: string; title?: string }[];
  people: { name: string; title: string; seniority: Persona["seniority"]; linkedin?: string; url?: string; prev?: string[]; school?: string; email?: { address: string; score: number | null; verification: string } }[];
}

function demoProspects(): RawProspect[] {
  const day = (d: number) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
  return DEMO_COMPANIES.map((c) => ({
    ...c,
    citations: [
      { url: `https://${c.domain}/about`, title: `${c.name} — About`, snippet: c.description, retrievedAt: now() },
      { url: `https://${c.domain}/careers`, title: `${c.name} — Careers`, snippet: c.signals.find((x) => x.type === "job_posting")?.description ?? "Open roles", retrievedAt: now() },
    ],
    signals: c.signals.map((x, i) => ({
      type: x.type, description: x.description, date: day(x.daysAgo),
      url: x.type === "job_posting" ? `https://${c.domain}/careers` : `https://${c.domain}/news/${i + 1}`,
      title: x.type === "job_posting" ? "Job posting" : "Press release",
    })),
    people: c.people.map((p) => ({
      ...p,
      url: `https://${c.domain}/leadership`,
    })),
  }));
}

async function liveProspects(icp: ICP): Promise<RawProspect[] | null> {
  const s = getState();
  const shape = `{"companies":[{"name","domain","industry","naics","employees":int,"revenueBand","hq","description","usesCompetitor":str|null,"citations":[{"url","title","snippet"}],"signals":[{"type":"funding|exec_hire|job_posting|tech_change|renewal|churn|expansion|negative","description","date":"YYYY-MM-DD","url","title"}],"people":[{"name","title","seniority":"C-Level|VP|Director|Manager|IC","linkedin":str|null,"url","prev":[str],"school":str|null}]}]}`;
  const sys =
    "You are a B2B prospect researcher. Only include companies and people that appear in the provided/retrieved sources. Every company, signal and person MUST carry a source URL copied exactly from the sources. Never invent people or URLs; if a buyer can't be found, return an empty people list. Include negative signals (hiring freeze, layoffs) when you see them.";
  const brief = `ICP:\n${JSON.stringify({ summary: icp.summary, industries: icp.industries.value, size: icp.companySize.value, geos: icp.geographies.value, personas: icp.personas.value.map((p) => p.title), triggers: icp.triggers.value }, null, 1)}`;

  // Path A: Tavily/Serper retrieval → Claude extraction (citations restricted to retrieved URLs)
  const queries = [
    ...icp.industries.value.slice(0, 3).map((i) => `${i.name} company ${icp.geographies.value[0] ?? ""} hiring accounts payable OR "finance systems" 2026`),
    ...icp.triggers.value.slice(0, 2).map((t) => `${icp.industries.value[0]?.name} ${t} 2026`),
  ];
  const hits: { title: string; url: string; content: string }[] = [];
  try {
    for (const q of queries) {
      const r = await webSearch(q, 5);
      if (r === null) break;
      hits.push(...r);
    }
  } catch (e) {
    think("Builder", "validation", `Search provider error: ${(e as Error).message}`);
  }
  // Apify: read each candidate company's own about / team / careers / news pages
  // (firmographics, hiring triggers, named leaders). Never LinkedIn profiles.
  if (hits.length && apifyReady()) {
    try {
      const domains = companyDomains(hits, 6);
      const pages = await apifyCrawlCompanies(domains);
      hits.push(...pages);
      say("Builder", ["Reviewer"], `Apify crawled ${pages.length} pages across ${domains.length} candidate companies (about, team, careers, news). @Reviewer citations are limited to these URLs.`);
    } catch (e) {
      think("Builder", "validation", `Apify crawl error: ${(e as Error).message}`);
    }
  }
  if (hits.length && process.env.ANTHROPIC_API_KEY) {
    const r = await llmJSON<{ companies: RawProspect[] }>({
      agent: "Builder",
      task: `Extract prospects from ${hits.length} retrieved sources`,
      system: sys,
      prompt: `${brief}\n\nSources:\n${hits.map((h, i) => `[${i}] ${h.title} — ${h.url}\n${h.content}`).join("\n\n")}\n\nReturn up to 10 companies as JSON: ${shape}`,
      mock: () => ({ companies: [] }),
    });
    const allowed = new Set(hits.map((h) => h.url));
    return validateCitations(r.data.companies ?? [], allowed);
  }
  // Path B: Claude server-side web search (only needs ANTHROPIC_API_KEY)
  if (process.env.ANTHROPIC_API_KEY) {
    const r = await llmJSON<{ companies: RawProspect[] }>({
      agent: "Builder",
      task: "Live web discovery of ICP-matched accounts and buyers",
      system: sys,
      prompt: `${brief}\n\nExcluded regions: ${s.intake.regionsExcluded}.\nSearch the web for 6-8 real companies that fit, with recent trigger signals and named finance leaders (from company leadership pages, press releases or news). Return JSON: ${shape}`,
      mock: () => ({ companies: [] }),
      webSearch: true,
    });
    const allowed = new Set((r.citations ?? []).map((c) => c.url));
    return validateCitations(r.data.companies ?? [], allowed);
  }
  return null;
}

/** Reviewer: drop anything whose citation URL wasn't actually retrieved (anti-hallucination). */
function validateCitations(list: RawProspect[], allowed: Set<string>): RawProspect[] {
  const norm = (u: string) => u.replace(/[#?].*$/, "").replace(/\/$/, "");
  const ok = new Set([...allowed].map(norm));
  const out: RawProspect[] = [];
  for (const c of list) {
    c.citations = (c.citations ?? []).filter((x) => ok.has(norm(x.url))).map((x) => ({ ...x, retrievedAt: now() }));
    if (!c.citations.length) {
      think("Reviewer", "validation", `Dropped "${c.name}": no citation matches a retrieved source`);
      continue;
    }
    c.signals = (c.signals ?? []).filter((x) => ok.has(norm(x.url)));
    c.people = (c.people ?? []).filter((p) => p.url && ok.has(norm(p.url)));
    think("Reviewer", "validation", `Verified "${c.name}" — ${c.citations.length} citations, ${c.signals.length} signals, ${c.people.length} buyers`);
    out.push(c);
  }
  return out;
}

function scoreCompany(c: Company, icp: ICP, sigs: Signal[]) {
  const why: string[] = [];
  let fit = 0;
  const ind = icp.industries.value.find((i) => c.naics.startsWith(i.naics.slice(0, 3)) || c.industry.toLowerCase().includes(i.name.split(/[ /(]/)[0].toLowerCase()));
  if (ind) { fit += 35; why.push(`+35 industry match (${ind.name})`); } else { fit += 10; why.push("+10 adjacent industry"); }
  const { minEmployees, maxEmployees } = icp.companySize.value;
  if (c.employees >= minEmployees && c.employees <= maxEmployees) { fit += 25; why.push(`+25 size in band (${c.employees} emp.)`); }
  else if (c.employees > maxEmployees) { fit += 10; why.push("+10 above size band"); }
  const geoOk = icp.geographies.value.some((g) => /united states|usa|us$/i.test(g) ? /, [A-Z]{2}$|USA|United States/.test(c.hq) : c.hq.includes(g));
  if (geoOk) { fit += 20; why.push("+20 target geography"); }
  if (c.usesCompetitor) { fit += 20; why.push(`+20 uses competitor (${c.usesCompetitor})`); }
  let intent = 0;
  for (const sg of sigs) {
    if (sg.type === "negative") continue;
    const ageDays = (Date.now() - new Date(sg.date).getTime()) / 864e5;
    const recency = ageDays < 14 ? 1 : ageDays < 45 ? 0.7 : 0.4;
    const w = { job_posting: 30, renewal: 30, churn: 25, tech_change: 25, exec_hire: 25, funding: 20, expansion: 20, negative: 0 }[sg.type];
    intent += w * recency;
    why.push(`+${Math.round(w * recency)} intent: ${sg.type.replace("_", " ")}`);
  }
  c.fitScore = Math.min(100, fit);
  c.intentScore = Math.min(100, Math.round(intent));
  c.score = Math.round(0.6 * c.fitScore + 0.4 * c.intentScore);
  c.tier = c.score >= 72 ? "A" : c.score >= 55 ? "B" : "C";
  c.scoreBreakdown = why;
}

export async function runDiscovery() {
  const s = getState();
  if (!s.icp?.approved) throw new Error("Approve the ICP first (HITL gate).");
  const icp = s.icp;
  say("Planner", ["Builder"], "@Builder ICP approved by founder. Run buyer discovery + competitor mapping, then load the graph.");
  for (const k of ["companies", "people", "signals", "competitors", "nodes", "edges", "insights", "outreach", "leads"] as const) (s[k] as unknown[]) = [];
  writeIcpToGraph(); // re-seed Product/ICP nodes after the graph reset

  let raw: RawProspect[] | null = null;
  const rd = loadRealData();
  s.provenance = rd ? { ...rd.provenance, builtAt: rd.builtAt } : undefined;
  if (rd?.companies.length) {
    raw = realProspects(rd);
    say("Builder", ["Reviewer"], `Loaded the real sourced dataset: ${rd.provenance.companies} recently funded companies, ${rd.provenance.facts} facts, ${rd.provenance.pctSourced}% with source URL + date. @Reviewer every fact passed the verbatim-evidence check.`);
  } else {
    try {
      raw = await liveProspects(icp);
    } catch (e) {
      think("Builder", "validation", `Live discovery failed: ${(e as Error).message}`);
    }
  }
  const source: "live" | "demo" = raw && raw.length ? "live" : "demo";
  if (!raw || !raw.length) {
    think("Builder", "search", "No search keys configured → using demo dataset (fictional companies, labelled DEMO)");
    raw = demoProspects();
  }
  await pause();

  const productId = "product";
  upsertNode("Product", productId, s.intake.name, { pricing: s.intake.pricing });
  const excludedRegions = s.intake.regionsExcluded.split(/[,;]/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const euCountries = ["germany", "france", "spain", "italy", "netherlands", "ireland", "sweden", "denmark", "poland", "austria", "belgium"];

  for (const r of raw) {
    const cid = uid("co");
    const sigs: Signal[] = (r.signals ?? []).map((x) => ({
      id: uid("sig"), companyId: cid, type: x.type, description: x.description, date: x.date,
      citation: { url: x.url, title: x.title ?? "Source", snippet: x.description, retrievedAt: now() },
      strength: x.type === "negative" ? 0 : 0.7,
    }));
    const c: Company = {
      id: cid, name: r.name, domain: r.domain, industry: r.industry, naics: r.naics ?? "", employees: r.employees ?? 0,
      revenueBand: r.revenueBand ?? "", hq: r.hq ?? "", description: r.description, citations: r.citations,
      fitScore: 0, intentScore: 0, score: 0, tier: "C", scoreBreakdown: [], excluded: false, usesCompetitor: r.usesCompetitor ?? undefined, source,
    };
    // Negative-signal filtering
    const neg = sigs.find((x) => x.type === "negative" || /hiring freeze|layoff/i.test(x.description));
    const hqLower = c.hq.toLowerCase();
    const inExcluded = excludedRegions.some((reg) => hqLower.includes(reg) || (reg.startsWith("eu") && euCountries.some((k) => hqLower.includes(k))) || (reg === "apac" && /japan|china|singapore|australia|india|korea/.test(hqLower)));
    const onPrem = /on-prem|SAP shop/i.test(c.description);
    if (neg) { c.excluded = true; c.excludedReason = `Negative signal: ${neg.description}`; }
    else if (inExcluded) { c.excluded = true; c.excludedReason = `Non-target region (${c.hq})`; }
    else if (onPrem) { c.excluded = true; c.excludedReason = "On-prem ERP (technical constraint)"; }
    if (c.excluded) think("Reviewer", "validation", `Filtered ${c.name}: ${c.excludedReason}`);
    scoreCompany(c, icp, sigs);
    s.companies.push(c);
    s.signals.push(...sigs);

    upsertNode("Company", cid, c.name, { domain: c.domain, industry: c.industry, naics: c.naics, employees: c.employees, fit: c.fitScore, intent: c.intentScore, tier: c.tier, score: c.score, excluded: c.excluded });
    if (!c.excluded) addEdge("matched_to", productId, cid, { score: c.score });
    for (const sg of sigs) {
      upsertNode("Signal", sg.id, sg.description.slice(0, 60), { type: sg.type, date: sg.date, strength: sg.strength });
      addEdge("has_signal", cid, sg.id);
    }
    for (const p of r.people ?? []) {
      const pid = uid("p");
      const person: Person = {
        id: pid, name: p.name, title: p.title, companyId: cid, seniority: p.seniority ?? "Director",
        linkedin: p.linkedin ?? undefined, emailStatus: "unverified", previousEmployers: p.prev ?? [], school: p.school ?? undefined,
        ...(p.email ? { email: p.email.address, emailStatus: (p.email.verification === "valid" ? "valid" : p.email.verification === "invalid" ? "invalid" : "risky") as Person["emailStatus"], emailConfidence: (p.email.score ?? 50) / 100, enrichedBy: "Hunter.io" } : {}),
        citations: p.url ? [{ url: p.url, title: `${c.name} leadership`, snippet: `${p.name}, ${p.title}`, retrievedAt: now() }] : [],
        source,
      };
      s.people.push(person);
      upsertNode("Person", pid, p.name, { title: p.title });
      addEdge("works_at", pid, cid, { title: p.title });
      for (const prev of person.previousEmployers) addEdge("previously_employed_at", pid, companyNodeByName(prev));
      if (person.school) {
        const sid = `sch_${person.school.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
        upsertNode("School", sid, person.school);
        addEdge("studied_at", pid, sid);
      }
    }
    think("Builder", "graph", `MERGE (:Company {name:'${c.name}'}) + ${sigs.length} signals, ${(r.people ?? []).length} people → score ${c.score} (Tier ${c.tier})`);
  }
  say("Builder", ["Reviewer"], `Discovered ${s.companies.length} accounts (${s.companies.filter((c) => c.excluded).length} filtered by negative signals). Source: ${source.toUpperCase()}.`);

  await runCompetitors();
  runReasoning();
  for (const ins of s.insights) {
    const c = s.companies.find((x) => x.id === ins.targetCompanyId);
    if (c && ins.kind !== "warm_intro") { c.intentScore = Math.min(100, c.intentScore + 5); c.score = Math.round(0.6 * c.fitScore + 0.4 * c.intentScore); c.tier = c.score >= 72 ? "A" : c.score >= 55 ? "B" : "C"; }
  }
  // Create Matched leads for every non-excluded buyer
  for (const p of s.people) {
    const c = s.companies.find((x) => x.id === p.companyId)!;
    if (c.excluded) continue;
    s.leads.push({ id: uid("lead"), personId: p.id, companyId: c.id, stage: "Matched", owner: "AI Agent", history: [{ stage: "Matched", at: now(), actor: "ai", actorName: "Builder", note: `Tier ${c.tier} · score ${c.score}` }] });
  }
  audit("ai", "Builder", "Discovery complete", `${s.companies.length} accounts`, `source=${source}`);
}

async function runCompetitors() {
  const s = getState();
  think("Builder", "search", "Mapping direct / indirect / alternative competitors");
  let comps: (Omit<Competitor, "id" | "citations"> & { url?: string })[] = [];
  if (process.env.ANTHROPIC_API_KEY && !isDemoProduct()) {
    const r = await llmJSON<{ competitors: (Omit<Competitor, "id" | "citations"> & { url?: string })[] }>({
      agent: "Builder",
      task: "Competitive landscape mapping with public pricing",
      system: "You are a competitive-intelligence analyst. Use web search. Cite the public pricing or product page URL for each competitor.",
      prompt: `Product: ${s.intake.name} — ${s.intake.description}\nPricing: ${s.intake.pricing}\nReturn JSON {"competitors":[{"name","domain","category":"direct|indirect|alternative","positioning","valueProps":[str],"pricing","ourAdvantage","url"}]} with 4-6 entries.`,
      mock: () => ({ competitors: [] }),
      webSearch: true,
    });
    comps = r.data.competitors ?? [];
  }
  const rdc = loadRealData();
  if (rdc?.competitors.length) comps = realCompetitors(rdc);
  if (!comps.length) comps = DEMO_COMPETITORS;
  s.competitors = comps.map((c) => ({
    ...c,
    id: uid("cmp"),
    citations: c.url ? [{ url: c.url, title: `${c.name} pricing/product page`, snippet: c.pricing, retrievedAt: now() }] : [],
  }));
  for (const c of s.competitors) {
    upsertNode("Competitor", c.id, c.name, { category: c.category });
    addEdge("competes_with", "product", c.id, { category: c.category });
  }
  for (const co of s.companies) {
    if (!co.usesCompetitor) continue;
    const k = s.competitors.find((x) => x.name.toLowerCase().startsWith(co.usesCompetitor!.toLowerCase()));
    if (k) addEdge("uses", co.id, k.id);
  }
}

// ─────────────────────── Module 4: Enrichment ───────────────────────

export async function runEnrichment(tiers: Company["tier"][] = ["A"]) {
  const s = getState();
  const targets = s.leads
    .map((l) => ({ l, p: s.people.find((x) => x.id === l.personId)!, c: s.companies.find((x) => x.id === l.companyId)! }))
    .filter(({ c, p }) => tiers.includes(c.tier) && p.emailStatus === "unverified")
    .sort((a, b) => b.c.score - a.c.score);
  say("Planner", ["Builder", "Security"], `@Builder enrich ${targets.length} Tier ${tiers.join("/")} buyers. @Security watch credit burn.`);
  let done = 0;
  for (const { l, p, c } of targets) {
    try {
      requireCredits("lead_enriched");
    } catch (e) {
      if (e instanceof CreditError) {
        say("Security", ["Planner", "Human"], `⛔ Credit limit reached after ${done} enrichments (balance ${e.balance}). Enrichment pipeline gated — @Human top up credits to continue.`);
        audit("system", "Flexprice", "Enrichment gated", undefined, e.message);
        break;
      }
      throw e;
    }
    const [first, ...rest] = p.name.split(" ");
    const last = rest.join(" ");
    let r = null;
    try {
      r = await enrichPerson(first, last, c.domain, c.name);
    } catch (e) {
      think("Builder", "validation", `Enrichment vendor error: ${(e as Error).message}`);
    }
    if (!r) r = demoEnrich(first, last, c.domain);
    const mx = await checkMX(c.domain);
    p.email = r.email;
    p.emailStatus = r.status;
    p.emailConfidence = r.confidence;
    p.mxValid = mx ?? (c.source === "demo" ? true : undefined);
    p.linkedin = p.linkedin ?? r.linkedin;
    p.linkedinVerified = !!r.linkedin && r.provider !== "Demo enrichment (Hunter-compatible)";
    p.enrichedBy = r.provider + (mx === null ? " · MX simulated" : " · MX checked via DNS");
    c.domainVerified = mx ?? (c.source === "demo" ? true : false);
    meter("lead_enriched", 1, { provider: r.provider }, l.id);
    think("Builder", "enrich", `${p.name} → ${p.email ?? "no email"} [${p.emailStatus}, conf ${p.emailConfidence?.toFixed(2)}] MX:${p.mxValid ?? "n/a"}`);
    done++;
    await sleep(120);
  }
  audit("ai", "Builder", "Enrichment run", `${done} contacts`);
}

// ───────────────────── Module 4: Outreach + HITL ─────────────────────

const VALUE_ANGLES = ["Cost per invoice", "Fraud & duplicate detection"];

function mockSequence(p: Person, c: Company, persona: Persona, sigs: Signal[], angle: string) {
  const s = getState();
  const first = p.name.split(" ")[0];
  const top = sigs.find((x) => x.type !== "negative");
  const lc = (x: string) => x.charAt(0).toLowerCase() + x.slice(1);
  const d = top ? top.description.replace(/\.$/, "") : "";
  const hook = top
    ? {
        job_posting: `Saw the new posting at ${c.name}: ${d}.`,
        funding: `Congrats on the news at ${c.name}: ${lc(d)}.`,
        exec_hire: `Saw that ${c.name} ${lc(d)}.`,
        tech_change: `Saw that ${c.name} is mid-way through a systems change (${lc(d)}).`,
        renewal: `I understand ${c.name} may be revisiting its AP tooling soon.`,
        churn: `I read some public feedback from ${c.name}'s finance team about invoice matching.`,
        expansion: `Saw the growth news at ${c.name}: ${lc(d)}.`,
        negative: "",
      }[top.type]
    : `I came across ${c.name} while researching ${c.industry.toLowerCase()} finance teams.`;
  const proof = angle === "Cost per invoice"
    ? (/health|dental|clinic|care/i.test(c.industry)
        ? "A multi-site dental group we work with closed its books 6 days faster."
        : /logistic|freight|warehous/i.test(c.industry)
          ? "A 3PL customer cut its AP cost per carrier invoice by more than half."
          : "A regional food distributor cut AP cost per invoice from $12 to $3.")
    : "One 3PL customer caught $240k in duplicate invoices in year one.";
  const product = s.intake.name;
  return [
    {
      channel: "email" as const, dayOffset: 0,
      subject: angle === "Cost per invoice" ? `${c.name} AP: $12 → $3 per invoice?` : `Duplicate invoices at ${c.name}`,
      body: `Hi ${first},\n\n${hook} That is usually when ${lc(persona.pains[0])} gets harder.\n\n${proof} ${product} does 3-way PO matching and syncs straight to your ERP${c.usesCompetitor ? `, and teams moving off ${c.usesCompetitor} usually go live in under 30 days` : ""}.\n\nWorth a ${lc(persona.cta)}? https://cal.com/ledgerline/15min\n\n— Alex, ${product}`,
    },
    {
      channel: "linkedin" as const, dayOffset: 3,
      body: `Hi ${first} — I work with finance leaders at ${c.industry.toLowerCase()} companies on AP automation. ${top ? `Saw the recent news at ${c.name}.` : ""} Would love to connect.`,
    },
    {
      channel: "email" as const, dayOffset: 7,
      subject: `Re: ${c.name} AP`,
      body: `Hi ${first}, quick follow-up. If ${lc(persona.pains[1] ?? persona.pains[0])} is on your radar this quarter, I can show a 3-way match running on a sample of your invoices in 15 minutes. Open to it?\n\n— Alex`,
    },
  ];
}

export async function generateOutreach() {
  const s = getState();
  const leads = s.leads.filter((l) => {
    const p = s.people.find((x) => x.id === l.personId)!;
    return l.stage === "Matched" && p.email && p.emailStatus !== "invalid" && !s.outreach.some((o) => o.leadId === l.id);
  });
  say("Planner", ["Builder", "Reviewer", "Security"], `@Builder draft 3-touch sequences for ${leads.length} enriched leads (A/B by value-prop). @Reviewer fact-check signals. @Security scan links. Nothing sends without @Human approval.`);
  let i = 0;
  for (const l of leads) {
    const p = s.people.find((x) => x.id === l.personId)!;
    const c = s.companies.find((x) => x.id === l.companyId)!;
    const PRIORITY = ["renewal", "job_posting", "churn", "tech_change", "exec_hire", "expansion", "funding"];
    const sigs = s.signals.filter((x) => x.companyId === c.id && x.type !== "negative").sort((a, b) => PRIORITY.indexOf(a.type) - PRIORITY.indexOf(b.type));
    const persona = s.icp!.personas.value.find((x) => x.seniority === p.seniority) ?? s.icp!.personas.value[0];
    const variant: "A" | "B" = i++ % 2 === 0 ? "A" : "B";
    const angle = VALUE_ANGLES[variant === "A" ? 0 : 1];
    const insight = s.insights.find((x) => x.targetCompanyId === c.id && x.kind === "warm_intro");
    const r = await llmJSON<{ steps: { channel: "email" | "linkedin"; dayOffset: number; subject?: string; body: string }[] }>({
      agent: "Builder",
      task: `Draft sequence for ${p.name} @ ${c.name} (variant ${variant}: ${angle})`,
      system: `You write cold B2B outreach. Weave the specific trigger signals into the first line, lead with the value-prop angle given, respect the persona tone and max word count, end with the CTA. No hype, no fake familiarity, never invent facts beyond the signals given. Sender is "Alex" from ${s.intake.name}. Booking link: https://cal.com/ledgerline/15min`,
      prompt: `Prospect: ${p.name}, ${p.title} at ${c.name} (${c.industry}, ${c.employees} employees, ${c.hq}). ${c.usesCompetitor ? `Currently uses ${c.usesCompetitor}.` : ""}\nSignals: ${sigs.map((x) => `[${x.type}] ${x.description}`).join("; ") || "none"}\n${insight ? `Warm path: ${insight.title}` : ""}\nPersona: ${JSON.stringify(persona)}\nValue-prop angle: ${angle}\nProduct: ${s.intake.description}\nProof points: ${s.intake.customers}\nReturn JSON {"steps":[{"channel":"email","dayOffset":0,"subject","body"},{"channel":"linkedin","dayOffset":3,"body"},{"channel":"email","dayOffset":7,"subject","body"}]}`,
      mock: () => ({ steps: mockSequence(p, c, persona, sigs, angle) }),
    });
    // Relationship-first: if the graph found a warm path, the first touch is an
    // intro ask to the mutual connection; cold steps only follow if it doesn't land.
    const connector = insight ? s.people.find((x) => x.id === insight.pathIds[0]) : undefined;
    const offset = insight ? 4 : 0;
    if (insight) {
      const cname = connector?.name ?? insight.path[0];
      const bridge = insight.path[1] ?? "";
      const first = cname.split(" ")[0];
      const intro: OutreachStep = {
        id: uid("msg"), leadId: l.id, personId: p.id, companyId: c.id, step: 1, dayOffset: 0, channel: "email",
        variant, valuePropAngle: angle, kind: "warm_intro",
        introVia: { personId: connector?.id ?? insight.pathIds[0], name: cname, bridge, path: insight.path },
        subject: `Quick intro to ${p.name.split(" ")[0]} at ${c.name}?`,
        body: `Hi ${first},\n\nI saw you ${bridge.replace(/^(previously at|studied at|works at)/, (m) => m === "previously at" ? "overlapped at" : m === "studied at" ? "were at" : "work with")} alongside ${p.name}, now ${p.title} at ${c.name}.${sigs[0] ? `\n\nWhy now: ${sigs[0].description.replace(/\.$/, "")}. That's usually when a team starts looking at ${angle.toLowerCase()}, which is what we help with.` : ""}\n\nWould you be comfortable making a short intro? Happy to send a two-line blurb you can forward, and no pressure at all if it's not a fit.\n\nThanks,\nAlex`,
        signalsUsed: sigs[0] ? [sigs[0].id] : [], status: "pending_review", reviewerNotes: [], editedByRep: false, createdAt: now(),
      };
      intro.reviewerNotes = [`✓ warm path from graph: ${insight.path.join(" → ")}`, ...securityScan(intro)];
      s.outreach.push(intro);
      say("Builder", ["Reviewer"], `Warm path found for ${p.name}: ${insight.path.join(" → ")}. Leading with an intro ask to ${cname}; cold steps wait ${offset} days.`);
    }
    r.data.steps.forEach((st, idx) => {
      const d: OutreachStep = {
        id: uid("msg"), leadId: l.id, personId: p.id, companyId: c.id, step: idx + 1 + (insight ? 1 : 0), dayOffset: st.dayOffset + offset, channel: st.channel,
        variant, valuePropAngle: angle, subject: st.subject, body: st.body, kind: "cold",
        signalsUsed: idx < 2 && sigs[0] ? [sigs[0].id] : [], status: "pending_review", reviewerNotes: [], editedByRep: false, createdAt: now(),
      };
      d.reviewerNotes = [...reviewDraft(d, c, idx === 1 ? 300 : persona.maxWords), ...securityScan(d)];
      s.outreach.push(d);
    });
    think("Reviewer", "validation", `Reviewed ${r.data.steps.length} drafts for ${p.name}: signals cross-checked against graph`);
    await pause();
  }
  const blocked = s.outreach.filter((o) => o.reviewerNotes.some((n) => n.startsWith("⛔"))).length;
  say("Reviewer", ["Human"], `${s.outreach.filter((o) => o.status === "pending_review").length} drafts in the HITL queue. ${blocked} flagged by Security. @Human please approve, edit or reject.`);
  audit("ai", "Builder", "Outreach drafted", `${s.outreach.length} messages`);
}

export function decideDraft(id: string, decision: "approved" | "rejected", edits?: { subject?: string; body?: string }, rep = "Rep (Maria)") {
  const s = getState();
  const d = s.outreach.find((x) => x.id === id);
  if (!d) return;
  if (edits?.body !== undefined && edits.body !== d.body) { d.body = edits.body; d.editedByRep = true; }
  if (edits?.subject !== undefined && edits.subject !== d.subject) { d.subject = edits.subject; d.editedByRep = true; }
  if (decision === "approved" && d.reviewerNotes.some((n) => n.startsWith("⛔")) && !d.editedByRep) {
    d.reviewerNotes = [...d.reviewerNotes.filter((n) => !n.startsWith("⛔") && !n.startsWith("✓ no PII")), ...securityScan(d)];
    if (d.reviewerNotes.some((n) => n.startsWith("⛔"))) throw new Error("Security blocked: fix flagged issues before approving.");
  }
  d.status = decision;
  d.decidedAt = now();
  d.decidedBy = rep;
  audit("rep", rep, `Draft ${decision}${d.editedByRep ? " (edited)" : ""}`, `${s.people.find((p) => p.id === d.personId)?.name} · step ${d.step}`);
}

/** Dispatch approved step-1 messages (and any approved due steps). */
export async function sendApproved() {
  const s = getState();
  const ready = s.outreach.filter((o) => o.status === "approved");
  resetUnipileRun();
  for (const d of ready) {
    try {
      requireCredits("outreach_sent");
    } catch (e) {
      if (e instanceof CreditError) {
        say("Security", ["Human"], "⛔ Outreach dispatch gated by credit balance. @Human top up to continue.");
        break;
      }
      throw e;
    }
    const target = s.people.find((x) => x.id === d.personId)!;
    // A warm-intro ask goes to the mutual connection, not the prospect.
    const p = (d.kind === "warm_intro" && s.people.find((x) => x.id === d.introVia?.personId)) || target;
    let transport = "simulated";
    try {
      // Preferred: send from the founder's own accounts via Unipile (HITL-approved drafts only).
      if (d.channel === "email" && p.email && unipileReady("email")) transport = await unipileEmail({ email: p.email, name: p.name }, d.subject ?? "", d.body);
      else if (d.channel === "linkedin" && p.linkedin && unipileReady("linkedin")) transport = await unipileLinkedIn(p.linkedin, d.body);
    } catch (e) {
      say("Security", ["Human"], `⚠ Unipile send to ${p.name} failed: ${(e as Error).message}. Left as approved, not sent.`);
      continue;
    }
    if (transport === "simulated" && d.channel === "email" && process.env.SENDGRID_API_KEY && process.env.OUTREACH_LIVE_SEND === "true" && p.email) {
      const r = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.SENDGRID_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: p.email }] }],
          from: { email: process.env.SENDGRID_FROM || "alex@example.com" },
          subject: d.subject ?? "",
          content: [{ type: "text/plain", value: d.body }],
        }),
      });
      transport = r.ok ? "SendGrid" : `SendGrid error ${r.status}`;
    }
    d.status = "sent";
    d.sentAt = now();
    meter("outreach_sent", 1, { channel: d.channel }, d.leadId);
    addEdge("contacted_via", d.personId, "product", { channel: d.channel, at: d.sentAt });
    const lead = s.leads.find((l) => l.id === d.leadId)!;
    if (lead.stage === "Matched") moveLead(lead.id, "Contacted", "ai", "Dispatcher", d.kind === "warm_intro" ? `Warm intro requested via ${p.name} (${transport})` : `${d.channel} step ${d.step} sent (${transport})`);
    audit("ai", "Dispatcher", d.kind === "warm_intro" ? "Sent warm-intro ask" : `Sent ${d.channel}`, d.kind === "warm_intro" ? `${p.name} → ${target.name}` : p.name, `transport=${transport}; approved by ${d.decidedBy}`);
  }
}

export function moveLead(id: string, stage: Stage, actor: "ai" | "rep", actorName: string, note?: string) {
  const s = getState();
  const l = s.leads.find((x) => x.id === id);
  if (!l || l.stage === stage) return;
  l.stage = stage;
  if (actor === "rep") l.owner = actorName;
  l.history.push({ stage, at: now(), actor, actorName, note });
  audit(actor, actorName, `Lead → ${stage}`, s.people.find((p) => p.id === l.personId)?.name, note);
  if (stage === "Replied") addEdge("replied_to", l.personId, "product");
}

/** Simulate prospect engagement: AI classifies inbound replies and advances stages. */
export function simulateEngagement() {
  const s = getState();
  const contacted = s.leads.filter((l) => l.stage === "Contacted");
  contacted.forEach((l, i) => {
    const d = s.outreach.find((o) => o.leadId === l.id && o.step === 1);
    // Variant A (cost angle) performs slightly better in the simulation; Tier A replies more.
    const c = s.companies.find((x) => x.id === l.companyId)!;
    const roll = (i * 37 + c.score) % 100;
    const warm = d?.kind === "warm_intro";
    const threshold = Math.min(95, (c.tier === "A" ? 70 : 45) + (d?.variant === "A" ? 10 : 0) + (warm ? 25 : 0));
    if (roll < threshold) {
      moveLead(l.id, "Replied", "ai", "Inbox Classifier", warm ? "Intro accepted: connector looped in the prospect" : "Positive reply detected (intent: interested)");
      if (roll < threshold / 2) moveLead(l.id, "Meeting Booked", "ai", "Scheduler", "Booked via cal.com link");
    }
  });
  think("Builder", "reasoning", `Processed inbound replies for ${contacted.length} contacted leads`);
}

/** Continuous signal ingestion: refresh signals and recompute intent. */
export async function refreshSignals() {
  const s = getState();
  const live = s.companies.filter((c) => !c.excluded);
  think("Planner", "reasoning", "Scheduled signal refresh: checking job boards, press and funding feeds");
  for (const c of live) {
    let newSig: Signal | null = null;
    if (c.source === "live" && (process.env.TAVILY_API_KEY || process.env.SERPER_API_KEY)) {
      const hits = await webSearch(`"${c.name}" (hiring OR funding OR appoints OR acquires) 2026`, 3).catch(() => null);
      const h = hits?.[0];
      if (h && !s.signals.some((x) => x.citation.url === h.url)) {
        newSig = { id: uid("sig"), companyId: c.id, type: "expansion", description: h.title, date: now().slice(0, 10), citation: { url: h.url, title: h.title, snippet: h.content, retrievedAt: now() }, strength: 0.6 };
      }
    } else if (c.source === "demo" && Math.random() < 0.4) {
      newSig = { id: uid("sig"), companyId: c.id, type: "job_posting", description: `New posting: 'Senior AP Specialist' at ${c.name}`, date: now().slice(0, 10), citation: { url: `https://${c.domain}/careers`, title: "Careers", snippet: "Senior AP Specialist", retrievedAt: now() }, strength: 0.7 };
    }
    if (newSig) {
      s.signals.push(newSig);
      upsertNode("Signal", newSig.id, newSig.description.slice(0, 60), { type: newSig.type, date: newSig.date });
      addEdge("has_signal", c.id, newSig.id);
      scoreCompany(c, s.icp!, s.signals.filter((x) => x.companyId === c.id));
      upsertNode("Company", c.id, c.name, { score: c.score, tier: c.tier });
      think("Builder", "graph", `SET ${c.name}.intent=${c.intentScore} (new ${newSig.type})`);
    }
  }
  runReasoning();
  s.lastSignalRefresh = now();
  audit("system", "Signal Ingestor", "Signals refreshed");
}

// ───────────────────────────── Orchestration ─────────────────────────────

export async function runPostApproval() {
  await runDiscovery();
  save();
  await runEnrichment();
  save();
  await generateOutreach();
}

export async function runTask(name: string, fn: () => Promise<void> | void) {
  const s = getState();
  if (s.busy) throw new Error(`Busy: ${s.busy}`);
  s.busy = name;
  try {
    await fn();
  } catch (e) {
    think("Planner", "validation", `Task "${name}" failed: ${(e as Error).message}`);
    throw e;
  } finally {
    s.busy = null;
    save();
  }
}

export type { Lead };
