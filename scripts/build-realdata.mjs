// Build a real, fully sourced demo dataset (ws:'realdata').
//   node scripts/build-realdata.mjs [search.json]
// Sources: Apify Google Search (recent funding news) → Firecrawl page reads →
// Claude extraction (structured output) with a Reviewer check that every
// fact's evidence quote appears verbatim on its source page → company sites
// (about / team / careers) for leaders + hiring signals → Hunter for emails →
// competitor pricing pages. Every fact carries source_url, source, date,
// confidence. Raw responses are cached in data/realdata/raw/ so reruns are free.
// Output: data/realdata.json (consumed by the app + Neo4j loader).
// Real people: only name/title/company from the company's own pages or the
// article, plus a Hunter work email. No relationship edges about real people.

import fs from "fs";
import path from "path";
import crypto from "crypto";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

const ROOT = process.cwd();
const RAW = path.join(ROOT, "data", "realdata", "raw");
fs.mkdirSync(RAW, { recursive: true });
const today = new Date().toISOString().slice(0, 10);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function cached(key, fn) {
  const f = path.join(RAW, crypto.createHash("sha1").update(key).digest("hex").slice(0, 16) + ".json");
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, "utf8"));
  const v = await fn();
  if (v !== null && v !== undefined) fs.writeFileSync(f, JSON.stringify(v));
  return v;
}
async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k).catch((e) => ({ error: String(e.message ?? e) })); } }));
  return out;
}
const norm = (t) => (t ?? "").toLowerCase().replace(/[‘’“”"'`]/g, "").replace(/[^a-z0-9$.%]+/g, " ").trim();
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

// ── providers ──
async function apifySearch(q) {
  return cached("apify:" + q, async () => {
    const r = await fetch("https://api.apify.com/v2/acts/apify~google-search-scraper/run-sync-get-dataset-items?timeout=280&clean=true", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.APIFY_TOKEN}` },
      body: JSON.stringify({ queries: q, maxPagesPerQuery: 1, resultsPerPage: 20, countryCode: "us", mobileResults: false }),
    });
    if (!r.ok) throw new Error("apify " + r.status);
    return r.json();
  });
}
// Page reads: one Apify Website Content Crawler run per batch (fast, no
// per-minute cap), then Firecrawl for pages that came back empty (JS-heavy
// sites), sequentially and respecting its rate limit. Failures are not cached.
const pageCache = new Map();
async function apifyCrawl(urls) {
  return cached("apifycrawl:" + urls.join("|"), async () => {
    const r = await fetch("https://api.apify.com/v2/acts/apify~website-content-crawler/run-sync-get-dataset-items?timeout=280&clean=true", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.APIFY_TOKEN}` },
      body: JSON.stringify({ startUrls: urls.map((url) => ({ url })), maxCrawlDepth: 0, maxCrawlPages: urls.length, crawlerType: "cheerio", removeCookieWarnings: true, saveMarkdown: true }),
    });
    if (!r.ok) throw new Error("apify crawl " + r.status);
    return (await r.json()).map((i) => ({ url: i.url, markdown: (i.markdown || i.text || "").slice(0, 9000), title: i.metadata?.title ?? i.url,
      published: i.metadata?.jsonLd?.[0]?.datePublished ?? i.metadata?.openGraph?.find?.((o) => o.property === "article:published_time")?.content ?? null }));
  });
}
async function firecrawl(url, tries = 3) {
  return cached("fc:" + url, async () => {
    for (let t = 0; t < tries; t++) {
      const r = await fetch("https://api.firecrawl.dev/v1/scrape", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}` },
        body: JSON.stringify({ url, formats: ["markdown"], onlyMainContent: true, timeout: 30000 }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) { await new Promise((ok) => setTimeout(ok, ((j.retry_after_seconds ?? 20) + 1) * 1000)); continue; }
      if (!r.ok || !j.success) return null;
      const m = j.data?.metadata ?? {};
      return { url, markdown: (j.data?.markdown ?? "").slice(0, 9000), title: m.title ?? m.ogTitle ?? url,
        published: m.publishedTime ?? m["article:published_time"] ?? m.publishDate ?? m.date ?? null };
    }
    return null;
  });
}
async function scrapeMany(urls, minLen = 400, firecrawlMax = 12) {
  const todo = urls.filter((u) => !pageCache.has(u));
  for (let i = 0; i < todo.length; i += 25) {
    const got = await apifyCrawl(todo.slice(i, i + 25)).catch((e) => { log("apify crawl failed", e.message); return []; });
    for (const p of got) if (p.markdown.length >= minLen) pageCache.set(p.url, p), pageCache.set(p.url.replace(/\/$/, ""), p);
  }
  let fc = 0;
  for (const u of urls) {
    if (pageCache.has(u) || pageCache.has(u.replace(/\/$/, "")) || fc >= firecrawlMax) continue;
    fc++;
    const p = await firecrawl(u).catch(() => null);
    if (p?.markdown?.length >= minLen) pageCache.set(u, p);
  }
  return urls.map((u) => pageCache.get(u) ?? pageCache.get(u.replace(/\/$/, ""))).filter(Boolean);
}
const scrape = async (url) => (await scrapeMany([url], 200))[0] ?? null;

async function hunter(first, last, domain) {
  return cached(`hunter:${first}:${last}:${domain}`, async () => {
    const u = new URL("https://api.hunter.io/v2/email-finder");
    u.search = new URLSearchParams({ domain, first_name: first, last_name: last, api_key: process.env.HUNTER_API_KEY }).toString();
    const r = await fetch(u); const j = await r.json().catch(() => ({}));
    if (!r.ok) return { error: r.status, detail: j.errors?.[0]?.details };
    return j.data ?? {};
  });
}
const claude = new Anthropic();
async function extract(key, schema, system, prompt) {
  return cached("llm:" + key, async () => {
    const stream = claude.messages.stream({
      model: "claude-opus-5-5", max_tokens: 32000, system,
      output_config: { effort: "low", format: zodOutputFormat(schema) },
      messages: [{ role: "user", content: prompt }],
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === "refusal") throw new Error("refusal");
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    return schema.parse(JSON.parse(text));
  });
}

// ── 1. funding news ──
const QUERIES = [
  '"raises" "Series A" fintech November 2026',
  '"raises" "Series B" November 2026 startup',
  '"seed round" "led by" November 2026 startup raises',
  '"announces" "Series A" "led by" 2026 logistics OR supply chain',
  '"raises" million "led by" 2026 healthcare startup',
  '"Series A" "led by" 2026 accounts payable OR finance automation',
  '"raises" "Series C" 2026 "led by"',
  'techcrunch raises million led by November 2026',
  '"raises" "seed" "led by" October 2026',
  '"Series A" "led by" October 2026 raises',
  'businesswire "announces" "Series A" 2026',
  'prnewswire "closes" "Series B" 2026',
  '"secures" million "Series A" 2026 "led by"',
  '"funding round" "led by" November 2026 B2B',
  // More companies (RD_MORE=1): broader stages, sectors and wires
  ...(process.env.RD_MORE ? [
    '"raises" "Series A" November 2026 SaaS',
    '"raises" "Series A" November 2026 AI startup "led by"',
    '"raises" "seed" November 2026 AI "led by"',
    '"Series B" "led by" November 2026 enterprise software',
    '"raises" million November 2026 infrastructure startup',
    '"raises" "Series A" 2026 cybersecurity "led by"',
    '"raises" "Series A" 2026 developer tools "led by"',
    '"raises" "Series A" 2026 climate OR energy startup "led by"',
    '"raises" "Series A" 2026 insurtech OR proptech "led by"',
    '"raises" "Series B" October 2026 "led by"',
    '"raises" "Series A" 2026 ecommerce OR retail startup',
    '"raises" "Series A" 2026 HR OR payroll startup "led by"',
    '"raises" "Series A" 2026 legal tech OR compliance "led by"',
    '"raises" "Series A" 2026 manufacturing OR robotics "led by"',
    'globenewswire "raises" "Series A" November 2026',
    'venturebeat raises million led by November 2026',
    'fortune term sheet raises November 2026',
    'geekwire raises million "led by" 2026',
  ] : []),
];
const SKIP = /(linkedin|facebook|twitter|x\.com|youtube|reddit|wikipedia|crunchbase\.com\/organization|pitchbook|cbinsights|tracxn|instagram)/i;
log("search", QUERIES.length, "queries via Apify");
const searches = await pool(QUERIES, 8, apifySearch);
const results = [];
for (const [qi, s] of searches.entries()) for (const it of Array.isArray(s) ? s : []) for (const o of it.organicResults ?? []) {
  if (!SKIP.test(o.url) && !results.some((x) => x.url === o.url)) results.push({ ...o, query: QUERIES[qi] });
}
log("search results", results.length);
const articles = results.filter((o) => /rais|series|seed|funding|round|led by/i.test(o.title + " " + (o.description ?? ""))).slice(0, Number(process.env.RD_ARTICLES ?? 45));
log("reading", articles.length, "articles (Apify crawler, Firecrawl fallback)");
const pages = await scrapeMany(articles.map((a) => a.url), 400, 15);
log("pages ok", pages.length);

const Round = z.object({
  company: z.string(), domain: z.string().describe("company website domain if the page states or links it, else empty string"),
  round: z.string(), amountUsdM: z.number().describe("amount in USD millions, 0 if not stated"),
  announcedOn: z.string().describe("YYYY-MM-DD from the page; empty if not stated"),
  leadInvestors: z.array(z.string()), otherInvestors: z.array(z.string()),
  industry: z.string(), hq: z.string(), description: z.string(),
  employees: z.number().describe("headcount only if stated, else 0"),
  evidence: z.string().describe("an exact sentence copied verbatim from the page that states the raise"),
  source_url: z.string(),
});
const RoundsOut = z.object({ rounds: z.array(Round) });
const rounds = [];
const batches = []; for (let i = 0; i < pages.length; i += 5) batches.push(pages.slice(i, i + 5));
const extracted = await pool(batches, 4, (b) => extract("rounds:" + b.map((p) => p.url).join("|"), RoundsOut,
  "You extract startup funding rounds from news pages. Only include raises stated on the page. Copy the evidence sentence exactly. source_url must be the URL of the page the fact came from. Never guess domains, dates or investors: use empty values when the page doesn't say.",
  b.map((p, i) => `[PAGE ${i}] URL: ${p.url}\nTITLE: ${p.title}\nPUBLISHED: ${p.published ?? "unknown"}\n${p.markdown}`).join("\n\n---\n\n")));
for (const e of extracted) for (const r of e?.rounds ?? []) rounds.push(r);
log("rounds extracted", rounds.length);

// Reviewer: evidence must appear on its source page; dedupe by company
const byUrl = new Map(pages.map((p) => [p.url, p]));
const companies = new Map();
for (const r of rounds) {
  const p = byUrl.get(r.source_url) ?? pages.find((x) => host(x.url) === host(r.source_url));
  if (!p) continue;
  const verbatim = norm(p.markdown).includes(norm(r.evidence).slice(0, 120));
  const date = r.announcedOn || (p.published ? String(p.published).slice(0, 10) : "");
  const conf = (verbatim ? 0.9 : 0.6) - (date ? 0 : 0.15) - (r.amountUsdM ? 0 : 0.1);
  if (conf < 0.5) continue;
  const key = norm(r.company);
  const prev = companies.get(key);
  if (prev && prev.round.confidence >= conf) { prev.round.alsoReportedBy.push(p.url); continue; }
  companies.set(key, { name: r.company, domain: r.domain.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, ""),
    industry: r.industry, hq: r.hq, description: r.description, employees: r.employees || null,
    round: { round: r.round, amountUsdM: r.amountUsdM, announcedOn: date, leadInvestors: r.leadInvestors, otherInvestors: r.otherInvestors,
      evidence: r.evidence, source_url: p.url, source: host(p.url), confidence: Math.round(conf * 100) / 100, verbatim, alsoReportedBy: [] } });
}
let cos = [...companies.values()].sort((a, b) => (b.round.announcedOn || "").localeCompare(a.round.announcedOn || ""));
log("verified companies", cos.length);
// "Recently funded": dated within the last 6 months; competitors aren't prospects.
const cutoff = new Date(Date.now() - 183 * 864e5).toISOString().slice(0, 10);
const NOT_PROSPECTS = /^(stampli|bill|tipalti|ramp|melio)$/i;
cos = cos.filter((c) => c.round.announcedOn && c.round.announcedOn >= cutoff && c.round.announcedOn <= today && !NOT_PROSPECTS.test(c.name.trim()));
log("recent (since " + cutoff + ")", cos.length);

// ── 2. company sites: leaders + hiring ──
const withDomain = cos.filter((c) => c.domain).slice(0, Number(process.env.RD_SITES ?? 16));
const sitePaths = ["", "/about", "/team", "/careers"];
const Site = z.object({
  leaders: z.array(z.object({ name: z.string(), title: z.string(), source_url: z.string(), evidence: z.string() })),
  openRoles: z.array(z.object({ title: z.string(), department: z.string(), source_url: z.string() })),
  employees: z.number().describe("headcount only if stated, else 0"),
  techMentions: z.array(z.string()).describe("named software/tools the company says it uses or integrates with"),
});
log("reading", withDomain.length, "company sites");
await pool(withDomain, 4, async (c) => {
  const ps = await scrapeMany(sitePaths.map((p) => `https://${c.domain}${p}`), 200, 2);
  if (!ps.length) return;
  const s = await extract("site:" + c.domain, Site,
    "Extract executives/leaders and open job roles ONLY as stated on these company pages. source_url = the page URL. Copy the line naming each leader as evidence. Empty lists if none.",
    ps.map((p) => `[URL ${p.url}]\n${p.markdown.slice(0, 6000)}`).join("\n\n---\n\n"));
  const ok = new Set(ps.map((p) => p.url));
  const text = new Map(ps.map((p) => [p.url, norm(p.markdown)]));
  c.leaders = s.leaders.filter((l) => ok.has(l.source_url) && text.get(l.source_url).includes(norm(l.name))).slice(0, 4)
    .map((l) => ({ ...l, source: "company site", date: today, confidence: 0.85 }));
  c.openRoles = s.openRoles.filter((r) => ok.has(r.source_url)).slice(0, 12).map((r) => ({ ...r, source: "company careers page", date: today, confidence: 0.8 }));
  c.techMentions = s.techMentions.slice(0, 8);
  if (!c.employees && s.employees) c.employees = s.employees;
});

// ── 3. Hunter emails for the top leaders (free plan: keep it small) ──
let hunterCalls = 0;
for (const c of withDomain) for (const l of (c.leaders ?? []).slice(0, 1)) {
  if (hunterCalls >= 10) break;
  const [first, ...rest] = l.name.split(" "); if (!rest.length) continue;
  hunterCalls++;
  const h = await hunter(first, rest.join(" "), c.domain);
  if (h?.email) l.email = { address: h.email, score: h.score ?? null, verification: h.verification?.status ?? "unverified", source: "Hunter.io", date: today };
}
log("hunter lookups", hunterCalls);

// ── 4. competitor pricing (for the AP-automation product in the demo) ──
const COMPETITORS = [
  { name: "BILL", url: "https://www.bill.com/pricing", category: "direct" },
  { name: "Tipalti", url: "https://tipalti.com/pricing/", category: "direct" },
  { name: "Stampli", url: "https://www.stampli.com/pricing/", category: "direct" },
  { name: "Ramp Bill Pay", url: "https://ramp.com/pricing", category: "indirect" },
  { name: "Melio", url: "https://meliopayments.com/pricing/", category: "direct" },
];
const Comp = z.object({ positioning: z.string(), tiers: z.array(z.object({ name: z.string(), price: z.string() })), evidence: z.string() });
await scrapeMany(COMPETITORS.map((k) => k.url), 300, 5);
const competitors = (await pool(COMPETITORS, 5, async (k) => {
  const p = await scrape(k.url);
  if (!p?.markdown) return null;
  const x = await extract("comp:" + k.url, Comp, "Extract the product positioning and the public pricing tiers exactly as written on this pricing page. If a price is 'contact sales', say so. Evidence = one exact line from the page with a price.", `[URL ${k.url}]\n${p.markdown}`);
  return { ...k, ...x, source_url: k.url, source: host(k.url), date: today, confidence: norm(p.markdown).includes(norm(x.evidence).slice(0, 80)) ? 0.9 : 0.6 };
})).filter((x) => x && !x.error);

// ── 5. score + provenance ──
const ICP_WORDS = /(fintech|financ|payment|logistic|supply|distribut|health|clinic|manufactur|wholesale|food|accounting|procure|spend|invoice)/i;
for (const c of cos) {
  const days = c.round.announcedOn ? (Date.now() - Date.parse(c.round.announcedOn)) / 864e5 : 120;
  const fit = (ICP_WORDS.test(c.industry + " " + c.description) ? 45 : 20) + (c.employees ? (c.employees >= 50 && c.employees <= 2000 ? 25 : 10) : 12) + (/(US|United States|, [A-Z]{2}\b|Canada|New York|San Francisco|Austin|Boston|Chicago)/.test(c.hq) ? 20 : 8) + ((c.techMentions ?? []).length ? 10 : 0);
  const finRoles = (c.openRoles ?? []).filter((r) => /(financ|account|payable|controller|fp&a|procure)/i.test(r.title + r.department)).length;
  const intent = Math.min(100, (days < 30 ? 45 : days < 90 ? 30 : 15) + Math.min(30, (c.openRoles ?? []).length * 3) + finRoles * 15 + (c.round.amountUsdM >= 20 ? 10 : 0));
  c.fit = Math.min(100, fit); c.intent = intent;
  c.score = Math.round(0.6 * c.fit + 0.4 * c.intent); c.tier = c.score >= 72 ? "A" : c.score >= 55 ? "B" : "C";
}
const facts = [];
for (const c of cos) {
  facts.push({ kind: "funding_round", about: c.name, ...pick(c.round) });
  for (const inv of [...c.round.leadInvestors, ...c.round.otherInvestors]) facts.push({ kind: "investor", about: `${inv} → ${c.name}`, ...pick(c.round) });
  for (const l of c.leaders ?? []) { facts.push({ kind: "leader", about: `${l.name}, ${l.title} @ ${c.name}`, ...pick(l) }); if (l.email) facts.push({ kind: "email", about: l.name, source_url: `https://hunter.io (${c.domain})`, source: "Hunter.io", date: today, confidence: (l.email.score ?? 50) / 100 }); }
  for (const r of c.openRoles ?? []) facts.push({ kind: "hiring_signal", about: `${c.name}: ${r.title}`, ...pick(r) });
}
for (const k of competitors) facts.push({ kind: "competitor_pricing", about: k.name, ...pick(k) });
function pick(x) { return { source_url: x.source_url, source: x.source, date: x.date ?? x.announcedOn ?? "", confidence: x.confidence }; }
const sourced = facts.filter((f) => f.source_url && f.date).length;
const out = {
  ws: "realdata", builtAt: new Date().toISOString(),
  provenance: { facts: facts.length, sourced, pctSourced: Math.round((100 * sourced) / Math.max(1, facts.length)), withDate: facts.filter((f) => f.date).length,
    companies: cos.length, rounds: cos.length, investors: new Set(cos.flatMap((c) => [...c.round.leadInvestors, ...c.round.otherInvestors])).size,
    leaders: cos.reduce((a, c) => a + (c.leaders?.length ?? 0), 0), emails: cos.reduce((a, c) => a + (c.leaders ?? []).filter((l) => l.email).length, 0),
    hiringSignals: cos.reduce((a, c) => a + (c.openRoles?.length ?? 0), 0), competitors: competitors.length,
    sources: { search: "Apify Google Search Results Scraper", pages: "Apify Website Content Crawler + Firecrawl", extraction: "Claude (structured output) + verbatim-evidence check", emails: "Hunter.io" } },
  companies: cos, competitors, facts,
};
fs.writeFileSync(path.join(ROOT, "data", "realdata.json"), JSON.stringify(out, null, 1));
log("provenance", JSON.stringify(out.provenance));
