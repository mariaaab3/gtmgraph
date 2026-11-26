// The real market: public funding rounds, investors, company leaders, hiring signals and competitors,
// gathered by the core pipeline (Apify search + page crawl, Firecrawl, Claude extraction with a
// verbatim-evidence check, Hunter for emails). Every node and link keeps source_url, source and date.
// No relationships between real people are stored or drawn: leaders only link to their own company.
import data from "./realdata.json";
import type { WNGraph, WNNode, WNLink, WNRel } from "./engine";

type Src = { source_url?: string; source?: string; date?: string; confidence?: number; evidence?: string };
export interface RealCompany {
  name: string; domain: string; industry: string; hq: string; description: string; employees?: number; score?: number; tier?: string;
  round: { round: string; amountUsdM: number; announcedOn: string; leadInvestors: string[]; otherInvestors: string[]; evidence?: string; source_url: string; source: string; confidence: number };
  leaders: ({ name: string; title: string; email?: { address: string; verification: string } } & Src)[];
  openRoles?: ({ title: string } & Src)[];
}
export const REAL = data as unknown as {
  builtAt: string;
  provenance: { facts: number; sourced: number; pctSourced: number; withDate: number; companies: number; rounds: number; investors: number; leaders: number; emails: number; hiringSignals: number; competitors: number; sources: Record<string, string> };
  companies: RealCompany[]; competitors: ({ name: string; category: string; positioning: string } & Src)[];
};

export const REAL_YOU = "real_you";
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

let memo: WNGraph | null = null;
export function realGraph(): WNGraph {
  if (memo) return memo;
  const nodes = new Map<string, WNNode>();
  const links: WNLink[] = [];
  const node = (id: string, label: WNNode["label"], name: string, props: WNNode["props"]) => { if (!nodes.has(id)) nodes.set(id, { id, label, name, props }); return id; };
  const link = (s: string, type: WNRel, t: string, p: Src) =>
    links.push({ id: `${s}|${type}|${t}`, type, source: s, target: t, confidence: p.confidence ?? 0.8, evidence: [p.source, p.date].filter(Boolean).join(" · "), ...(p.source_url ? { source_url: p.source_url } : {}), ...(p.date ? { date: p.date } : {}) } as WNLink);
  node(REAL_YOU, "You", "You", { role: "you" });
  const prod = node("real_product", "Product", "Your product", { source: "you" });
  link(REAL_YOU, "WORKS_AT", prod, { source: "you", confidence: 1 });
  for (const c of REAL.companies) {
    const r = c.round;
    const src: Src = { source_url: r.source_url, source: r.source, date: r.announcedOn, confidence: r.confidence };
    const co = node(`rc_${slug(c.domain || c.name)}`, "Prospect", c.name, { domain: c.domain, industry: c.industry, hq: c.hq, source_url: r.source_url, source: r.source, date: r.announcedOn, score: c.score ?? null, tier: c.tier ?? null });
    const rd = node(`rr_${slug(c.name)}`, "FundingRound", `${r.amountUsdM ? `$${r.amountUsdM}M ` : ""}${r.round}`, { stage: r.round, amount_usd_m: r.amountUsdM, announced_on: r.announcedOn, source_url: r.source_url, source: r.source });
    link(co, "RAISED", rd, src);
    const groups: [string[], WNRel][] = [[r.leadInvestors ?? [], "LED"], [r.otherInvestors ?? [], "PARTICIPATED_IN"]];
    for (const [names, type] of groups)
      for (const n of names) link(node(`ri_${slug(n)}`, "Investor", n, { source_url: r.source_url, source: r.source, date: r.announcedOn }), type, rd, src);
    for (const L of c.leaders ?? [])
      link(node(`rp_${slug(c.name)}_${slug(L.name)}`, "Person", L.name, { title: L.title, source_url: L.source_url ?? null, source: L.source ?? null, date: L.date ?? null, email_status: L.email?.verification ?? null }), "WORKS_AT", co, L);
    const roles = c.openRoles ?? [];
    if (roles.length)
      link(co, "HAS_SIGNAL", node(`rs_${slug(c.name)}`, "Signal", `Hiring: ${roles.length} open role${roles.length > 1 ? "s" : ""}`, { kind: "job_posting", source_url: roles[0].source_url ?? null, source: roles[0].source ?? null, date: roles[0].date ?? null }), roles[0]);
  }
  for (const k of REAL.competitors) link(node(`rk_${slug(k.name)}`, "Competitor", k.name, { category: k.category, source_url: k.source_url ?? null, source: k.source ?? null, date: k.date ?? null }), "COMPETES_WITH", prod, k);
  // Readability: draw only investors that back 2+ of these companies (the co-investors
  // are the interesting ones). Every lead investor is still named in the panel.
  const deg = new Map<string, number>();
  for (const l of links) if (l.source.startsWith("ri_")) deg.set(l.source, (deg.get(l.source) ?? 0) + 1);
  const keep = (id: string) => !id.startsWith("ri_") || (deg.get(id) ?? 0) >= 2;
  memo = { nodes: [...nodes.values()].filter((n) => keep(n.id)), links: links.filter((l) => keep(l.source) && keep(l.target)) };
  return memo;
}
