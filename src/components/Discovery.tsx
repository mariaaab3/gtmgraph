"use client";
import { Fragment, useState } from "react";
import type { AppState } from "@/lib/types";
import { Section, Empty, Tier, EmailBadge, Cites } from "./ui";

type Act = (t: string, p?: unknown) => Promise<unknown>;

export function DiscoveryView({ s, act }: { s: AppState; act: Act }) {
  const [open, setOpen] = useState<string | null>(null);
  const [showExcluded, setShowExcluded] = useState(true);
  if (!s.companies.length) return <Empty>{s.busy ? "Discovering accounts… watch the Agent Thinking panel →" : "Approve the ICP to run discovery."}</Empty>;
  const rows = [...s.companies].filter((c) => showExcluded || !c.excluded).sort((a, b) => Number(a.excluded) - Number(b.excluded) || b.score - a.score);
  const demo = s.companies.some((c) => c.source === "demo");
  return (
    <div>
      {demo && (
        <div className="card p-3 mb-4 text-xs border-[#e7c98d] bg-[#fdf7ea]">
          <b>DEMO dataset:</b> no search keys are configured, so accounts below are fictional (<span className="mono">.example</span> domains). Add <span className="mono">ANTHROPIC_API_KEY</span> (Claude web search) or <span className="mono">TAVILY_API_KEY</span> / <span className="mono">SERPER_API_KEY</span> / <span className="mono">APIFY_TOKEN</span> (with the Anthropic key) to discover real companies with live citations.
        </div>
      )}
      {s.provenance && !demo && (
        <div className="card p-3 mb-4 flex flex-wrap items-center gap-3 text-xs">
          <span className="serif text-lg">{s.provenance.facts} facts · {s.provenance.pctSourced}% sourced</span>
          <span className="chip">{s.provenance.companies} funded companies</span>
          <span className="chip">{s.provenance.investors} investors</span>
          <span className="chip">{s.provenance.hiringSignals} hiring signals</span>
          <span className="chip">{s.provenance.leaders} leaders · {s.provenance.emails} Hunter emails</span>
          <span className="chip">{s.provenance.competitors} competitor pricing pages</span>
          <span className="text-[var(--muted)]">Every fact has a source URL, date and confidence. Apify search → Firecrawl → Claude, with a verbatim-evidence check. Built {s.provenance.builtAt.slice(0, 16).replace("T", " ")} UTC.</span>
        </div>
      )}
      <Section kicker="Module 2 · Buyer discovery" title={`${s.companies.filter((c) => !c.excluded).length} matched accounts · ${s.people.length} buyers`} right={
        <div className="flex gap-2 items-center">
          <label className="text-xs flex items-center gap-1"><input type="checkbox" className="w-auto" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} /> show filtered</label>
          <button className="btn" disabled={!!s.busy} onClick={() => act("refreshSignals")}>↻ Ingest fresh signals</button>
          <button className="btn" disabled={!!s.busy} onClick={() => act("enrich")}>Enrich Tier B too</button>
        </div>
      }>
        <div className="card overflow-auto max-h-[620px]">
          <table className="grid-table">
            <thead>
              <tr><th>Fit+Intent</th><th>Account</th><th>Industry</th><th className="text-right">Emp.</th><th>HQ</th><th>Signals</th><th>Buyers · enrichment</th><th>Sources</th></tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const people = s.people.filter((p) => p.companyId === c.id);
                const sigs = s.signals.filter((x) => x.companyId === c.id);
                return (
                  <Fragment key={c.id}>
                    <tr className={c.excluded ? "opacity-50" : "cursor-pointer"} onClick={() => setOpen(open === c.id ? null : c.id)}>
                      <td>{c.excluded ? <span className="chip text-[var(--bad)]">filtered</span> : <Tier t={c.tier} score={c.score} />}
                        {!c.excluded && <div className="mono text-[10px] text-[var(--muted)] mt-1">fit {c.fitScore} · intent {c.intentScore}</div>}</td>
                      <td>
                        <div className="font-semibold">{c.name} {c.source === "demo" && <span className="chip">DEMO</span>}</div>
                        <div className="text-[11px] text-[var(--muted)] mono">{c.domain} {c.domainVerified && <span className="text-[var(--accent)]">✓ domain</span>}</div>
                        {c.excluded && <div className="text-[11px] text-[var(--bad)]">⊘ {c.excludedReason}</div>}
                        {c.usesCompetitor && <div className="text-[11px]">uses <b>{c.usesCompetitor}</b></div>}
                      </td>
                      <td>{c.industry}<div className="mono text-[10px] text-[var(--muted)]">NAICS {c.naics}</div></td>
                      <td className="mono text-right">{c.employees.toLocaleString()}</td>
                      <td className="whitespace-nowrap">{c.hq}</td>
                      <td className="max-w-[260px]">
                        {sigs.map((x) => (
                          <div key={x.id} className="text-[11px] mb-0.5"><span className={`chip ${x.type === "negative" ? "text-[var(--bad)]" : ""}`}>{x.type.replace("_", " ")}</span> {x.description} <Cites c={[x.citation]} /></div>
                        ))}
                      </td>
                      <td>
                        {people.map((p) => (
                          <div key={p.id} className="mb-1">
                            <div className="text-xs"><b>{p.name}</b> · {p.title}</div>
                            <div className="text-[11px] mono text-[var(--muted)]">{p.email ?? "—"}</div>
                            <EmailBadge s={p.emailStatus} mx={p.mxValid} conf={p.emailConfidence} />
                            {p.linkedin && <a className="chip ml-1 text-[var(--accent)]" href={p.linkedin} target="_blank" rel="noreferrer">in {p.linkedinVerified ? "✓" : "?"}</a>}
                          </div>
                        ))}
                        {!people.length && <span className="text-[11px] text-[var(--muted)]">no verified buyer found</span>}
                      </td>
                      <td><Cites c={c.citations} /></td>
                    </tr>
                    {open === c.id && (
                      <tr>
                        <td colSpan={8} className="bg-[#faf8f4]">
                          <div className="grid md:grid-cols-3 gap-4 text-xs p-2">
                            <div><div className="label mb-1">About</div>{c.description}</div>
                            <div><div className="label mb-1">Score breakdown</div>{c.scoreBreakdown.map((b) => <div key={b} className="mono">{b}</div>)}</div>
                            <div><div className="label mb-1">Graph insights</div>
                              {s.insights.filter((i) => i.targetCompanyId === c.id).map((i) => <div key={i.id}>• {i.title}</div>)}
                              {!s.insights.some((i) => i.targetCompanyId === c.id) && "—"}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
      <Section kicker="Module 2 · Competitive landscape" title="Competitor map">
        <div className="grid md:grid-cols-3 gap-3">
          {(["direct", "indirect", "alternative"] as const).map((cat) => (
            <div key={cat}>
              <div className="label mb-2">{cat}</div>
              <div className="grid gap-2">
                {s.competitors.filter((c) => c.category === cat).map((c) => (
                  <div key={c.id} className="card p-3 text-xs">
                    <div className="serif text-base">{c.name}</div>
                    <p className="mt-1">{c.positioning}</p>
                    <div className="mt-1"><span className="label">Pricing</span> {c.pricing}</div>
                    <div className="mt-1 flex flex-wrap gap-1">{c.valueProps.map((v) => <span key={v} className="chip">{v}</span>)}</div>
                    {c.ourAdvantage && <div className="mt-2 p-2 rounded bg-[var(--accent-soft)]"><b>Our edge:</b> {c.ourAdvantage}</div>}
                    <div className="mt-1"><Cites c={c.citations} /></div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}
