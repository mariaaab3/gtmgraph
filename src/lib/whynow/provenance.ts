// Provenance: where every fact in the graph came from, and when.
// A "fact" is a node, a link or a memory. Each one should carry a source (and ideally a URL and a date).
// The UI shows a badge per fact and a running "N facts · X% sourced" counter.

import type { WhyNowResult, WNNode, WNLink } from "./engine";

export interface Prov { source: string; url?: string; date?: string; sample: boolean }

const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
const isSample = (url?: string, src?: unknown) => src === "demo" || (!!url && /\.example(\/|$)/.test(host(url) + "/"));
const ago = (d: number) => new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);

export function nodeProv(n: WNNode): Prov | null {
  const p = n.props;
  const url = typeof p.source_url === "string" ? p.source_url : undefined;
  const date = (typeof p.announced_on === "string" && p.announced_on) || (typeof p.date === "string" && p.date) || (typeof p.days_ago === "number" ? ago(p.days_ago) : undefined);
  const src = typeof p.source === "string" ? p.source : undefined;
  if (!url && !src) return null;
  const label = url ? host(url) : src === "demo" ? "sample data" : src!;
  return { source: label, url, date: date || undefined, sample: isSample(url, src) };
}
export function linkProv(l: WNLink & { source_url?: string; date?: string }): Prov | null {
  if (!l.evidence && !l.source_url) return null;
  return { source: l.evidence || host(l.source_url!), url: l.source_url, date: l.date, sample: !l.source_url || isSample(l.source_url) };
}

export interface ProvStats { facts: number; sourced: number; withUrl: number; dated: number; pct: number; sample: boolean; bySource: [string, number][] }
export function provStats(res: WhyNowResult): ProvStats {
  const tally = new Map<string, number>();
  let facts = 0, sourced = 0, withUrl = 0, dated = 0, sampleCount = 0;
  const add = (p: Prov | null) => { facts++; if (!p) return; sourced++; if (p.url) withUrl++; if (p.date) dated++; if (p.sample) sampleCount++; tally.set(p.source, (tally.get(p.source) ?? 0) + 1); };
  for (const n of res.graph.nodes) if (n.label !== "You") add(nodeProv(n));
  for (const l of res.graph.links) add(linkProv(l));
  for (const m of res.memories) add(m.source ? { source: m.source, date: ago(m.daysAgo), sample: true /* Maya's own notes: fictional */ } : null);
  return { facts, sourced, withUrl, dated, pct: facts ? Math.round((100 * sourced) / facts) : 0, sample: sampleCount > facts / 2, bySource: [...tally].sort((a, b) => b[1] - a[1]) };
}
