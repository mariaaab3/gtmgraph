// Fireround funding feed → main model.
// Fireround (by Firecrawl) is reached through Firecrawl's Alexandria API:
//   POST https://api.firecrawl.dev/v2/scrape
//   Authorization: Bearer $FIRECRAWL_API_KEY
//   { "alexandria": { "provider": "fireround", "capability": "rounds/search", "options": { q, since, stage, limit, cursor } } }
// Each call costs 5 Firecrawl credits. Records may be reused with attribution, so every
// node and edge keeps the round's primary source URL and announcement date.
// The key is read from the environment only; it is never logged or returned.

import type { WNGraph, WNNode, WNLink } from "./engine";

export interface FRRound {
  id: string; url: string; company: string; domain: string; stage: string; amountUsdM: number | null; amountText: string;
  announcedOn: string; leads: string[]; others: string[]; evidence: string; sourceUrl: string; sourceCount: number; verified: boolean;
}
export interface FROptions { q?: string; since?: string; stage?: string; limit?: number; cursor?: string }

const ENDPOINT = "https://api.firecrawl.dev/v2/scrape";

/** Find the array of round records wherever the response wraps it. */
function recordsOf(body: unknown): { rows: Record<string, unknown>[]; next: string | null } {
  const seen: unknown[] = [body];
  for (let i = 0; i < seen.length && i < 50; i++) {
    const v = seen[i] as Record<string, unknown> | null;
    if (!v || typeof v !== "object") continue;
    if (Array.isArray(v.data) && v.data.some((r) => r && typeof r === "object" && "stage" in (r as object))) return { rows: v.data as Record<string, unknown>[], next: (v.next_cursor as string) ?? null };
    for (const k of ["data", "json", "result", "alexandria", "output"]) if (k in v) { const x = v[k]; if (Array.isArray(x)) seen.push(...x.slice(0, 5)); seen.push(x); }
  }
  return { rows: [], next: null };
}

const str = (x: unknown) => (typeof x === "string" ? x : x == null ? "" : String(x));
const names = (x: unknown): string[] => (Array.isArray(x) ? x : x ? [x] : []).map((i) => (typeof i === "object" && i ? str((i as Record<string, unknown>).name) : str(i))).filter(Boolean);
function isoDate(s: string): string { const d = new Date(s); return isNaN(+d) ? s : d.toISOString().slice(0, 10); }

export function normalizeRound(r: Record<string, unknown>): FRRound {
  const co = (typeof r.company === "object" && r.company ? r.company : { name: r.company }) as Record<string, unknown>;
  const amt = (typeof r.amount === "object" && r.amount ? r.amount : {}) as Record<string, unknown>;
  const ps = (typeof r.primary_source === "object" && r.primary_source ? r.primary_source : {}) as Record<string, unknown>;
  const usd = typeof amt.usd_millions === "number" ? amt.usd_millions : null;
  return {
    id: str(r.id) || `${str(co.name)}:${str(r.stage)}:${str(r.announced_on)}`,
    url: str(r.url), company: str(co.name), domain: str(co.domain || co.website).replace(/^https?:\/\//, "").replace(/\/.*$/, ""),
    stage: str(r.stage) || "undisclosed", amountUsdM: usd, amountText: str(amt.as_written) || (usd != null ? `$${usd}M` : "undisclosed"),
    announcedOn: isoDate(str(r.announced_on)), leads: names(r.lead_investors), others: names(r.other_investors),
    evidence: str(r.evidence).slice(0, 400), sourceUrl: str(ps.url) || str(r.url), sourceCount: Number(r.source_count ?? 1) || 1, verified: !!r.verified,
  };
}

/** One Alexandria call. Throws on a missing key or an API error (message has no secrets). */
export async function fetchRounds(opts: FROptions, capability = "rounds/search"): Promise<{ rounds: FRRound[]; next: string | null }> {
  const key = process.env.FIRECRAWL_API_KEY;
  if (!key) throw new Error("FIRECRAWL_API_KEY is not set");
  const options = Object.fromEntries(Object.entries({ limit: 20, ...opts }).filter(([, v]) => v !== undefined && v !== ""));
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ alexandria: { provider: "fireround", capability, options } }),
    signal: AbortSignal.timeout(20000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const b = body as Record<string, unknown>;
    throw new Error(`Fireround ${res.status}: ${str(b.code || b.error || "request failed").slice(0, 200)}`);
  }
  const { rows, next } = recordsOf(body);
  return { rounds: rows.map(normalizeRound).filter((r) => r.company), next };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
export const companyId = (r: FRRound) => "fr_co_" + slug(r.domain || r.company);
export const investorId = (n: string) => "fr_inv_" + slug(n);
export const roundId = (r: FRRound) => "fr_rd_" + slug(r.id);

/** Idempotent upsert: re-running the same rounds changes nothing. */
export const INGEST_CYPHER = `UNWIND $rounds AS r
MERGE (c:Prospect {id: r.companyId}) ON CREATE SET c.ws = 'fireround'
  SET c.name = r.company, c.domain = r.domain, c.source = 'fireround'
MERGE (f:FundingRound {id: r.roundId})
  SET f.ws = 'fireround', f.stage = r.stage, f.amount_usd_m = r.amountUsdM, f.amount = r.amountText,
      f.announced_on = r.announcedOn, f.source_url = r.sourceUrl, f.fireround_url = r.url,
      f.evidence = r.evidence, f.source_count = r.sourceCount, f.verified = r.verified, f.fetched_at = datetime()
MERGE (c)-[raised:RAISED]->(f) SET raised.source_url = r.sourceUrl, raised.date = r.announcedOn
MERGE (s:Signal {id: 'fr_sig_' + r.roundId})
  SET s.ws = 'fireround', s.kind = 'funding', s.name = r.company + ' raised ' + r.amountText + ' (' + r.stage + ')',
      s.date = r.announcedOn, s.source_url = r.sourceUrl
MERGE (c)-[hs:HAS_SIGNAL]->(s) SET hs.source_url = r.sourceUrl, hs.date = r.announcedOn
FOREACH (inv IN r.investors |
  MERGE (i:Investor {id: inv.id}) ON CREATE SET i.ws = 'fireround', i.name = inv.name, i.source = 'fireround'
  FOREACH (_ IN CASE WHEN inv.lead THEN [1] ELSE [] END | MERGE (i)-[e:LED]->(f) SET e.source_url = r.sourceUrl, e.date = r.announcedOn)
  FOREACH (_ IN CASE WHEN inv.lead THEN [] ELSE [1] END | MERGE (i)-[e:PARTICIPATED_IN]->(f) SET e.source_url = r.sourceUrl, e.date = r.announcedOn)
  MERGE (i)-[ii:INVESTED_IN]->(c) SET ii.source_url = r.sourceUrl)
RETURN count(DISTINCT f) AS rounds`;

export function ingestParams(rounds: FRRound[]) {
  return {
    rounds: rounds.map((r) => ({
      ...r, companyId: companyId(r), roundId: roundId(r),
      investors: [...r.leads.map((n) => ({ id: investorId(n), name: n, lead: true })), ...r.others.map((n) => ({ id: investorId(n), name: n, lead: false }))],
    })),
  };
}

/** Same mapping without Neo4j, for cached mode and the renderer. */
export function roundsGraph(rounds: FRRound[]): WNGraph {
  const nodes = new Map<string, WNNode>();
  const links: WNLink[] = [];
  const today = Date.now();
  const add = (n: WNNode) => { if (!nodes.has(n.id)) nodes.set(n.id, n); };
  const link = (type: WNLink["type"], s: string, t: string, ev: string) => links.push({ id: `${s}|${type}|${t}`, type, source: s, target: t, confidence: 0.9, evidence: ev });
  for (const r of rounds) {
    const days = Math.max(0, Math.round((today - +new Date(r.announcedOn)) / 864e5));
    const c = companyId(r), f = roundId(r), sig = "fr_sig_" + f;
    add({ id: c, label: "Prospect", name: r.company, props: { domain: r.domain, source: "fireround" } });
    add({ id: f, label: "FundingRound", name: `${r.stage.replace(/_/g, " ")} · ${r.amountText}`, props: { stage: r.stage, amount_usd_m: r.amountUsdM, announced_on: r.announcedOn, days_ago: isNaN(days) ? null : days, source_url: r.sourceUrl } });
    add({ id: sig, label: "Signal", name: `Raised ${r.amountText}`, props: { kind: "funding", date: r.announcedOn, days_ago: isNaN(days) ? null : days, source_url: r.sourceUrl } });
    const ev = `Fireround: ${r.sourceUrl}`;
    link("RAISED", c, f, ev); link("HAS_SIGNAL", c, sig, ev);
    for (const [n, lead] of [...r.leads.map((n) => [n, true] as const), ...r.others.map((n) => [n, false] as const)]) {
      const i = investorId(n);
      add({ id: i, label: "Investor", name: n, props: { source: "fireround" } });
      link(lead ? "LED" : "PARTICIPATED_IN", i, f, ev); link("INVESTED_IN", i, c, ev);
    }
  }
  return { nodes: [...nodes.values()], links };
}
