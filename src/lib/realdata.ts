import fs from "fs";
import path from "path";
import { now } from "./store";
import type { Competitor, Persona, Signal, Citation } from "./types";

// Real, sourced dataset built by scripts/build-realdata.mjs (Apify search →
// Firecrawl pages → Claude extraction with verbatim-evidence check → Hunter).
// When data/realdata.json exists (and REALDATA != "off"), discovery uses it:
// instant, cached and fully cited, so the live demo never waits on search.

interface RDCompany {
  name: string; domain: string; industry: string; hq: string; description: string; employees: number | null;
  fit: number; intent: number; score: number; tier: string; techMentions?: string[];
  round: { round: string; amountUsdM: number; announcedOn: string; leadInvestors: string[]; otherInvestors: string[]; evidence: string; source_url: string; source: string; confidence: number };
  leaders?: { name: string; title: string; source_url: string; evidence: string; email?: { address: string; score: number | null; verification: string } }[];
  openRoles?: { title: string; department: string; source_url: string; date: string }[];
}
export interface RealData {
  builtAt: string;
  provenance: { facts: number; sourced: number; pctSourced: number; companies: number; investors: number; leaders: number; emails: number; hiringSignals: number; competitors: number };
  companies: RDCompany[];
  competitors: { name: string; category: Competitor["category"]; positioning: string; tiers: { name: string; price: string }[]; source_url: string; evidence: string; confidence: number }[];
}

export function loadRealData(): RealData | null {
  if (process.env.REALDATA === "off") return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "data", "realdata.json"), "utf8"));
  } catch {
    return null;
  }
}

const seniority = (t: string): Persona["seniority"] =>
  /chief|ceo|cfo|coo|cto|founder|president/i.test(t) ? "C-Level" : /\bvp\b|vice president|head of/i.test(t) ? "VP" : /director/i.test(t) ? "Director" : /manager/i.test(t) ? "Manager" : "IC";

export function realProspects(rd: RealData) {
  return rd.companies.map((c) => {
    const cite = (url: string, title: string, snippet: string): Citation => ({ url, title, snippet, retrievedAt: rd.builtAt ?? now() });
    const amount = c.round.amountUsdM ? `$${c.round.amountUsdM}M ` : "";
    const investors = [...c.round.leadInvestors, ...c.round.otherInvestors];
    return {
      name: c.name,
      domain: c.domain || "",
      industry: c.industry,
      naics: "",
      employees: c.employees ?? 0,
      revenueBand: "",
      hq: c.hq,
      description: c.description,
      citations: [cite(c.round.source_url, `${c.round.source}: ${c.name} raises ${amount}${c.round.round}`, c.round.evidence)],
      signals: [
        { type: "funding" as Signal["type"], description: `Raised ${amount}${c.round.round}${investors.length ? ` (led by ${c.round.leadInvestors.join(", ") || investors[0]})` : ""}`, date: c.round.announcedOn || rd.builtAt.slice(0, 10), url: c.round.source_url, title: c.round.source },
        ...(c.openRoles ?? []).slice(0, 4).map((r) => ({ type: "job_posting" as Signal["type"], description: `Hiring: ${r.title}${r.department ? ` (${r.department})` : ""}`, date: r.date, url: r.source_url, title: "Careers page" })),
      ],
      people: (c.leaders ?? []).map((l) => ({ name: l.name, title: l.title, seniority: seniority(l.title), url: l.source_url, email: l.email })),
    };
  });
}

export function realCompetitors(rd: RealData) {
  return rd.competitors.map((k) => ({
    name: k.name,
    domain: new URL(k.source_url).hostname.replace(/^www\./, ""),
    category: k.category,
    positioning: /^not (stated|listed)/i.test(k.positioning) ? "Positioning not stated on the pricing page." : k.positioning,
    valueProps: [],
    pricing: k.tiers.filter((t) => !/not (stated|listed)|not present/i.test(t.price)).map((t) => `${t.name.replace(/\s*\(.*$/, "")}: ${t.price}`).join(" · ") || "Not public (contact sales)",
    ourAdvantage: "",
    url: k.source_url,
  }));
}
