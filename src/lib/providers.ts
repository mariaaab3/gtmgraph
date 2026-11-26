import dns from "dns";
import { think } from "./store";
import { meter } from "./billing";
import { apifyReady, apifySearch } from "./apify";

// Discovery & enrichment provider adapters. Each returns null when its key is
// missing so callers can fall back to the next provider or the demo dataset.

export interface SearchHit {
  title: string;
  url: string;
  content: string;
}

export async function webSearch(query: string, max = 5): Promise<SearchHit[] | null> {
  if (process.env.TAVILY_API_KEY) {
    think("Builder", "search", `Tavily: "${query}"`);
    meter("search_query", 1, { provider: "tavily" });
    const r = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
      body: JSON.stringify({ api_key: process.env.TAVILY_API_KEY, query, max_results: max, search_depth: "advanced" }),
    });
    if (!r.ok) throw new Error(`Tavily ${r.status}`);
    const j = await r.json();
    return (j.results ?? []).map((x: { title: string; url: string; content: string }) => ({ title: x.title, url: x.url, content: x.content }));
  }
  if (process.env.SERPER_API_KEY) {
    think("Builder", "search", `Serper: "${query}"`);
    meter("search_query", 1, { provider: "serper" });
    const r = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-KEY": process.env.SERPER_API_KEY },
      body: JSON.stringify({ q: query, num: max }),
    });
    if (!r.ok) throw new Error(`Serper ${r.status}`);
    const j = await r.json();
    return (j.organic ?? []).map((x: { title: string; link: string; snippet: string }) => ({ title: x.title, url: x.link, content: x.snippet }));
  }
  if (apifyReady()) return apifySearch(query, max);
  return null;
}

/** Real MX lookup (works for any public domain, no key needed). */
export async function checkMX(domain: string): Promise<boolean | null> {
  if (!domain || domain.endsWith(".example")) return null;
  try {
    const mx = await dns.promises.resolveMx(domain);
    return mx.length > 0;
  } catch {
    return false;
  }
}

export interface EnrichResult {
  email?: string;
  status: "valid" | "risky" | "invalid" | "unverified";
  confidence: number;
  linkedin?: string;
  provider: string;
}

export async function enrichPerson(first: string, last: string, domain: string, company: string): Promise<EnrichResult | null> {
  if (process.env.HUNTER_API_KEY) {
    const key = process.env.HUNTER_API_KEY;
    const u = new URL("https://api.hunter.io/v2/email-finder");
    u.search = new URLSearchParams({ domain, first_name: first, last_name: last, api_key: key }).toString();
    const r = await fetch(u);
    if (!r.ok) throw new Error(`Hunter ${r.status}`);
    const j = (await r.json()).data ?? {};
    let status: EnrichResult["status"] = "unverified";
    if (j.email) {
      const v = new URL("https://api.hunter.io/v2/email-verifier");
      v.search = new URLSearchParams({ email: j.email, api_key: key }).toString();
      const vr = await fetch(v);
      if (vr.ok) {
        const vs = (await vr.json()).data?.status;
        status = vs === "valid" ? "valid" : vs === "invalid" ? "invalid" : "risky";
      }
    }
    return { email: j.email, status, confidence: (j.score ?? 0) / 100, linkedin: j.linkedin_url, provider: "Hunter.io" };
  }
  if (process.env.APOLLO_API_KEY) {
    const r = await fetch("https://api.apollo.io/api/v1/people/match", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": process.env.APOLLO_API_KEY },
      body: JSON.stringify({ first_name: first, last_name: last, organization_name: company, domain }),
    });
    if (!r.ok) throw new Error(`Apollo ${r.status}`);
    const p = (await r.json()).person ?? {};
    const st = p.email_status === "verified" ? "valid" : p.email ? "risky" : "unverified";
    return { email: p.email, status: st, confidence: st === "valid" ? 0.95 : 0.6, linkedin: p.linkedin_url, provider: "Apollo" };
  }
  return null;
}

/** Deterministic demo enrichment: pattern-guessed email + simulated verification. */
export function demoEnrich(first: string, last: string, domain: string): EnrichResult {
  const h = [...(first + last)].reduce((a, c) => a + c.charCodeAt(0), 0);
  const status = h % 7 === 0 ? "risky" : "valid";
  return {
    email: `${first}.${last}@${domain}`.toLowerCase().replace(/[^a-z0-9.@-]/g, ""),
    status,
    confidence: status === "valid" ? 0.9 + (h % 9) / 100 : 0.62,
    linkedin: `https://www.linkedin.com/in/${(first + "-" + last).toLowerCase()}-demo`,
    provider: "Demo enrichment (Hunter-compatible)",
  };
}
