import fs from "fs";
import path from "path";
import crypto from "crypto";
import { think } from "./store";
import { meter, requireCredits } from "./billing";
import type { SearchHit } from "./providers";

// Apify adapter (needs APIFY_TOKEN). Used for:
//  - ICP matching / discovery: Google Search Results Scraper finds candidate
//    companies; Website Content Crawler reads their about / careers / team /
//    news pages so Claude can extract industry, size, tech + hiring signals
//    and named leaders, each with the page URL as its citation.
//  - People come ONLY from company team/leadership pages and press. We never
//    run LinkedIn profile scrapers (ToS + personal-data risk). Emails still
//    come from Hunter's verifier.
// Every actor run is metered (search_query, provider=apify) and cached on disk
// in .cache/apify/, so a demo replays without spending credits.

const API = "https://api.apify.com/v2/acts";
const CACHE_DIR = path.join(process.cwd(), ".cache", "apify");

export const apifyReady = () => !!process.env.APIFY_TOKEN;

async function runActor<T>(actor: string, input: Record<string, unknown>, label: string, timeoutSecs = 120): Promise<T[]> {
  const key = crypto.createHash("sha1").update(actor + JSON.stringify(input)).digest("hex").slice(0, 16);
  const file = path.join(CACHE_DIR, `${actor.replace(/\W/g, "_")}_${key}.json`);
  try {
    const cached = JSON.parse(fs.readFileSync(file, "utf8")) as T[];
    think("Builder", "search", `Apify ${label} (cached, 0 credits)`);
    return cached;
  } catch { /* not cached */ }
  requireCredits("search_query");
  think("Builder", "search", `Apify ${label}`);
  const r = await fetch(`${API}/${actor}/run-sync-get-dataset-items?timeout=${timeoutSecs}&clean=true`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.APIFY_TOKEN}` },
    body: JSON.stringify(input),
  });
  if (!r.ok) throw new Error(`Apify ${actor} ${r.status}: ${(await r.text()).slice(0, 160)}`);
  const items = (await r.json()) as T[];
  meter("search_query", 1, { provider: "apify", actor, items: items.length });
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(items));
  } catch { /* read-only FS (e.g. serverless): skip cache */ }
  return items;
}

/** Google Search Results Scraper → search hits. */
export async function apifySearch(query: string, max = 8): Promise<SearchHit[]> {
  type Item = { organicResults?: { title: string; url: string; description?: string }[] };
  const items = await runActor<Item>(
    "apify~google-search-scraper",
    { queries: query, maxPagesPerQuery: 1, resultsPerPage: Math.max(10, max), countryCode: "us", mobileResults: false },
    `Google search: "${query}"`
  );
  return items.flatMap((i) => i.organicResults ?? []).slice(0, max).map((o) => ({ title: o.title, url: o.url, content: o.description ?? "" }));
}

// Pages that carry firmographics, hiring triggers and named leaders.
const COMPANY_PATHS = ["", "/about", "/about-us", "/company", "/team", "/leadership", "/careers", "/jobs", "/news", "/press"];
const NOT_COMPANIES = /(linkedin|facebook|twitter|x\.com|youtube|wikipedia|glassdoor|indeed|ziprecruiter|career\.io|monster|simplyhired|builtin|lever\.co|greenhouse\.io|workday|crunchbase|bloomberg|reuters|forbes|zoominfo|g2\.com|capterra|reddit|medium|yelp|bbb\.org|google\.)/i;

export function companyDomains(hits: SearchHit[], max = 6): string[] {
  const seen = new Set<string>();
  for (const h of hits) {
    try {
      const host = new URL(h.url).hostname.replace(/^www\./, "");
      if (!NOT_COMPANIES.test(host)) seen.add(host);
    } catch { /* bad url */ }
    if (seen.size >= max) break;
  }
  return [...seen];
}

/** Website Content Crawler over each company's key pages (depth 0, so only the listed pages). */
export async function apifyCrawlCompanies(domains: string[], pagesPerDomain = 6): Promise<SearchHit[]> {
  if (!domains.length) return [];
  type Item = { url: string; text?: string; metadata?: { title?: string } };
  const startUrls = domains.flatMap((d) => COMPANY_PATHS.slice(0, pagesPerDomain + 4).map((p) => ({ url: `https://${d}${p}` })));
  const items = await runActor<Item>(
    "apify~website-content-crawler",
    { startUrls, maxCrawlDepth: 0, maxCrawlPages: domains.length * pagesPerDomain, crawlerType: "cheerio", removeCookieWarnings: true, saveMarkdown: false },
    `website crawl of ${domains.length} companies (about, team, careers, news)`,
    240
  );
  return items
    .filter((i) => (i.text ?? "").length > 200)
    .map((i) => ({ title: i.metadata?.title ?? i.url, url: i.url, content: (i.text ?? "").replace(/\s+/g, " ").slice(0, 2500) }));
}
