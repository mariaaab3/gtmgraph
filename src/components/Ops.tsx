"use client";
import { useMemo, useState } from "react";
import type { AppState, AgentMessage } from "@/lib/types";
import { CREDIT_COST, METER_LABEL, GATED_EVENTS, CREDIT_USD } from "@/lib/rates";
import { Section, Empty, fmtTime } from "./ui";
import { useBonus } from "./CreditMeter";

type Act = (t: string, p?: unknown) => Promise<unknown>;

const FALLBACK = { color: "#6b675e", desc: "", group: "core" as const, handle: "" };
const DELIVERY: Record<string, { t: string; c: string }> = {
  band: { t: "✓ Band", c: "text-[var(--accent)]" },
  queued: { t: "… sending", c: "text-[var(--warn)]" },
  failed: { t: "✕ Band", c: "text-[var(--bad)]" },
  local: { t: "local", c: "text-[var(--muted)]" },
};

/** Render text with @mentions as coloured pills. */
function Mentions({ text, colorOf }: { text: string; colorOf: (n: string) => string }) {
  const parts = text.replace(/\*\*/g, "").split(/(@(?:Visual critic|[A-Z][A-Za-z]+(?: [a-z]+)* keeper|[A-Z][A-Za-z]+))/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("@") ? (
          <span key={i} className="rounded px-1 font-semibold text-white" style={{ background: colorOf(p.slice(1)), fontSize: "0.85em" }}>{p}</span>
        ) : <span key={i}>{p}</span>,
      )}
    </>
  );
}

export function AgentsView({ s, act }: { s: AppState; act: Act }) {
  const { b, post, busy } = useBonus();
  const [filter, setFilter] = useState<"all" | "core" | "graph" | "hitl">("all");
  const roster = b?.roster ?? [];
  const prof = (n: string) => roster.find((r) => r.name === n) ?? { ...FALLBACK, name: n };
  const colorOf = (n: string) => prof(n).color;

  const msgs = useMemo(() => {
    const all = [...s.agentMessages].reverse();
    if (filter === "hitl") return all.filter((m) => m.requiresHuman || m.to.includes("Human"));
    if (filter === "all") return all;
    return all.filter((m) => prof(m.from).group === filter || (filter === "core" && m.from === "Human"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.agentMessages, filter, roster.length]);

  const stats = (n: string) => {
    const mine = s.agentMessages.filter((m) => m.from === n);
    return { n: mine.length, tok: mine.reduce((a, m) => a + (m.tokens || 0), 0), usd: mine.reduce((a, m) => a + (m.costUsd || 0), 0) };
  };
  const handoffs = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of s.agentMessages) for (const t of m.to) if (t !== m.from) map.set(`${m.from}→${t}`, (map.get(`${m.from}→${t}`) ?? 0) + 1);
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [s.agentMessages]);
  const pending = s.agentMessages.filter((m) => m.requiresHuman?.status === "pending").length;
  const band = b?.band;
  const agentRow = (name: string) => band?.agents.find((a) => a.name === name);

  const Msg = ({ m }: { m: AgentMessage }) => {
    const d = band?.delivery[m.id];
    return (
      <div className={`flex gap-3 text-sm rounded-md p-1.5 ${m.requiresHuman?.status === "pending" ? "bg-[#fbf3e1]" : ""}`}>
        <div className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0" style={{ background: colorOf(m.from) }}>{m.from[0]}</div>
        <div className="flex-1 min-w-0">
          <div className="text-xs flex flex-wrap items-center gap-x-1.5">
            <b>{m.from}</b>
            <span className="text-[var(--muted)]">→</span>
            {m.to.map((t) => <span key={t} className="mono text-[10px]" style={{ color: colorOf(t) }}>@{t}</span>)}
            <span className="text-[var(--muted)]">· {fmtTime(m.at)}</span>
            {m.tokens ? <span className="mono text-[var(--muted)]">· {m.tokens.toLocaleString()} tok · ${m.costUsd.toFixed(4)}</span> : null}
            {d && <span className={`ml-auto mono text-[10px] ${DELIVERY[d].c}`}>{DELIVERY[d].t}</span>}
          </div>
          <div className="whitespace-pre-wrap break-words"><Mentions text={m.text} colorOf={colorOf} /></div>
          {m.requiresHuman && (
            <div className="mt-1 flex items-center gap-2">
              {m.requiresHuman.status === "pending" ? (
                <>
                  <span className="chip text-[var(--warn)]">HITL gate · {m.requiresHuman.decisionId.startsWith("icp") ? "schema change" : "decision"}</span>
                  <button className="btn btn-primary" disabled={!!s.busy} onClick={() => act("humanDecision", { decisionId: m.requiresHuman!.decisionId, status: "approved" })}>Approve</button>
                  <button className="btn" onClick={() => act("humanDecision", { decisionId: m.requiresHuman!.decisionId, status: "rejected" })}>Reject</button>
                </>
              ) : <span className={`chip ${m.requiresHuman.status === "approved" ? "text-[var(--accent)]" : "text-[var(--bad)]"}`}>{m.requiresHuman.status} by Human</span>}
            </div>
          )}
        </div>
      </div>
    );
  };

  const Lane = ({ title, group }: { title: string; group: "core" | "graph" }) => (
    <div className="grid gap-2">
      <div className="label">{title}</div>
      {roster.filter((r) => r.group === group).map((r) => {
        const st = stats(r.name);
        const a = agentRow(r.name);
        return (
          <div key={r.name} className="card p-2.5 text-xs min-w-0 overflow-hidden">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: r.color, boxShadow: a?.online ? `0 0 0 3px ${r.color}33` : undefined }} />
              <b className="text-[13px]">{r.name}</b>
              <span className="mono text-[10px] text-[var(--muted)] truncate min-w-0">@{a?.handle ?? r.handle}</span>
              <span className="ml-auto mono whitespace-nowrap">{st.n} msgs</span>
            </div>
            <div className="text-[var(--muted)] mt-0.5">{r.desc}</div>
            <div className="mono mt-1 flex gap-2 flex-wrap">
              <span>{st.tok.toLocaleString()} tok</span><span>${st.usd.toFixed(4)}</span>
              <span className="text-[var(--muted)]">{a?.key ? `key ${a.key}` : band?.mode === "live" ? "via Planner key" : "mock session"}</span>
              {a?.lastActive && <span className="text-[var(--muted)] ml-auto">active {fmtTime(a.lastActive)}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div>
      <div className="grid md:grid-cols-4 gap-3 mb-5">
        <div className={`card p-4 md:col-span-2 ${band?.mode === "live" && band.connected ? "border-[var(--accent)]" : ""}`}>
          <div className="label">Band workspace</div>
          <div className="serif text-2xl">{band?.mode === "live" ? (band.connected ? "Live in Band room" : "Band keys found, not connected") : "Mock Band room"}</div>
          <div className="text-xs text-[var(--muted)] mt-1">
            {band?.mode === "live"
              ? <>Room <span className="mono">{band.chatId ?? "not created"}</span> · {band.sent} delivered · {band.queued} queued · {band.failed} failed</>
              : <>Same roster, @mention routing, HITL and telemetry, kept locally. Add Band agent keys to mirror every message into Band Desktop.</>}
          </div>
          {band?.lastError && <div className="text-xs text-[var(--bad)] mt-1">{band.lastError}</div>}
          <div className="flex gap-2 mt-2">
            <button className="btn btn-primary" disabled={busy === "bandSetup"} onClick={() => post("bandSetup")}>{busy === "bandSetup" ? "Connecting…" : band?.connected ? "Reconnect room" : "Connect Band room"}</button>
            <button className="btn" onClick={() => post("bandPing")}>Roll call</button>
          </div>
        </div>
        <div className="card p-4">
          <div className="label">Waiting on you</div>
          <div className={`serif text-4xl ${pending ? "text-[var(--warn)]" : ""}`}>{pending}</div>
          <div className="text-xs text-[var(--muted)]">schema changes and dispatch need @Human approval</div>
        </div>
        <div className="card p-4 text-xs">
          <div className="label">Session telemetry</div>
          <div className="serif text-2xl">${s.telemetry.costUsd.toFixed(4)}</div>
          <div className="mono">{s.telemetry.llmCalls} LLM calls · {s.telemetry.tokens.toLocaleString()} tok</div>
          <div className="mono">{s.agentMessages.length} channel msgs</div>
          <div className="text-[var(--muted)]">{s.mode.llm === "mock" ? "heuristic mode, add ANTHROPIC_API_KEY for live cost" : "live Claude usage"}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-4 gap-5">
        <div className="xl:col-span-3">
          <Section kicker="Bonus · Band multi-agent workspace" title="Shared agent channel">
            <div className="flex gap-1.5 mb-2">
              {(["all", "core", "graph", "hitl"] as const).map((f) => (
                <button key={f} className={`chip ${filter === f ? "bg-white font-semibold" : ""}`} onClick={() => setFilter(f)}>
                  {f === "all" ? "All" : f === "core" ? "GTM agents" : f === "graph" ? "Graph keepers" : "Needs @Human"}
                </button>
              ))}
              <span className="ml-auto text-xs text-[var(--muted)] self-center">newest first · live</span>
            </div>
            {!msgs.length ? <Empty>Agents start talking when you generate an ICP. Graph keepers join when the Why now view is open.</Empty> : (
              <div className="card p-2 grid gap-1 max-h-[680px] overflow-auto">
                {msgs.slice(0, 200).map((m) => <Msg key={m.id} m={m} />)}
              </div>
            )}
          </Section>
        </div>
        <div className="grid gap-4 content-start">
          <Lane title="GTM agents" group="core" />
          <Lane title="Graph agents" group="graph" />
          {handoffs.length > 0 && (
            <div className="card p-3 text-xs">
              <div className="label mb-1">Top @mention handoffs</div>
              {handoffs.map(([k, n]) => <div key={k} className="flex mono"><span>{k}</span><span className="ml-auto">{n}</span></div>)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function BillingView({ s, act }: { s: AppState; act: Act }) {
  const { b, post, busy } = useBonus();
  const { balance, granted, gatedThreshold } = s.credits;
  const flex = b?.flex;
  const events = Object.keys(CREDIT_COST) as (keyof typeof CREDIT_COST)[];
  const byEvent = events.map((k) => {
    const ev = s.usage.filter((u) => u.event === k);
    return { k, n: ev.reduce((a, u) => a + u.quantity, 0), credits: ev.reduce((a, u) => a + u.credits, 0) };
  });
  const headline = byEvent.filter((r) => ["lead_enriched", "outreach_sent", "graph_query"].includes(r.k));
  const ledger = (b?.ledger ?? []).map((r) => {
    const l = s.leads.find((x) => x.id === r.leadId);
    return { ...r, l, p: s.people.find((p) => p.id === l?.personId), c: s.companies.find((c) => c.id === l?.companyId) };
  });
  const totalUsd = s.usage.reduce((a, u) => a + u.credits, 0) * CREDIT_USD;
  const low = balance <= gatedThreshold;
  const synced = s.usage.filter((u) => u.synced === "flexprice").length;

  return (
    <div>
      <div className="grid md:grid-cols-4 gap-3 mb-5">
        <div className={`card p-4 ${low ? "border-[var(--bad)]" : ""}`}>
          <div className="label">Credit balance</div>
          <div className={`serif text-4xl ${low ? "text-[var(--bad)]" : ""}`}>{balance.toFixed(1)}</div>
          <div className="h-2 rounded bg-[#ece8df] mt-2 overflow-hidden"><div className="h-full transition-all" style={{ width: `${Math.min(100, (balance / granted) * 100)}%`, background: low ? "var(--bad)" : "var(--accent)" }} /></div>
          <div className="text-[11px] text-[var(--muted)] mt-1">of {granted} granted · ${totalUsd.toFixed(2)} spent at ${CREDIT_USD}/credit</div>
          <div className="flex gap-2 mt-2">
            <button className="btn btn-primary" onClick={() => act("topUp", { amount: 200 })}>+200 credits</button>
            <button className="btn" onClick={() => act("setCredits", { balance: 12 })}>Simulate low (12)</button>
          </div>
        </div>
        <div className={`card p-4 ${flex?.mode === "live" ? "border-[var(--accent)]" : ""}`}>
          <div className="label">Flexprice</div>
          <div className="serif text-2xl">{flex?.mode === "live" ? "Live metering" : "Mock metering"}</div>
          <div className="text-xs mono mt-1">customer {flex?.customerExternalId}</div>
          <div className="text-xs mono">wallet {flex?.walletId ?? "not set up"}{flex?.walletBalance !== undefined ? ` · ${flex.walletBalance.toFixed(1)} cr` : ""}</div>
          <div className="text-xs text-[var(--muted)]">{synced} synced · {flex?.queued ?? 0} queued · {flex?.failed ?? 0} failed{flex?.lastSyncAt ? ` · ${fmtTime(flex.lastSyncAt)}` : ""}</div>
          {flex?.lastError && <div className="text-[11px] text-[var(--bad)] mt-1 line-clamp-2">{flex.lastError}</div>}
          <div className="flex gap-2 mt-2">
            <button className="btn" disabled={busy === "flexSetup"} onClick={() => post("flexSetup")}>{busy === "flexSetup" ? "Setting up…" : flex?.walletId ? "Re-run setup" : "Set up account"}</button>
            <button className="btn" onClick={() => post("flexSync")}>Sync</button>
          </div>
        </div>
        <div className="card p-4 text-xs md:col-span-2">
          <div className="label mb-1">Credit enforcement</div>
          <table className="grid-table"><tbody>
            {events.map((k) => {
              const gated = GATED_EVENTS.includes(k);
              const open = balance >= CREDIT_COST[k];
              return (
                <tr key={k}>
                  <td>{METER_LABEL[k]}</td><td className="mono">{k}</td><td className="mono text-right">{CREDIT_COST[k]} cr</td>
                  <td className="text-right">{gated ? (open ? <span className="chip text-[var(--accent)]">gate open</span> : <span className="chip text-[var(--bad)]">⛔ gated</span>) : <span className="text-[var(--muted)]">metered</span>}</td>
                </tr>
              );
            })}
          </tbody></table>
          <div className="mt-2 text-[var(--muted)]">Enrichment and dispatch check the balance before they run. When it can&apos;t cover the next call, the pipeline stops and Security posts the gate in the agent channel.</div>
          {!!flex?.gates.length && <div className="mt-1 text-[var(--bad)] mono">Last gate: {flex.gates[0].event} at {fmtTime(flex.gates[0].at)} (needed {flex.gates[0].needed}, had {flex.gates[0].balance.toFixed(1)})</div>}
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-3 mb-5">
        {headline.map((r) => (
          <div key={r.k} className="card p-4">
            <div className="label">{METER_LABEL[r.k]}</div>
            <div className="serif text-3xl">{r.n}</div>
            <div className="text-xs mono text-[var(--muted)]">{r.credits.toFixed(1)} cr · ${(r.credits * CREDIT_USD).toFixed(2)} · event <span>{r.k}</span></div>
          </div>
        ))}
      </div>

      <div className="grid gap-5">
        <Section kicker="Cost allocation" title="Per-lead billing ledger">
          {!ledger.length ? <Empty>Enrich a lead to see its cost here.</Empty> : (
            <div className="card overflow-auto max-h-[360px]"><table className="grid-table">
              <thead><tr><th>Lead</th><th>Account</th><th>Stage</th><th className="text-right">Enrich</th><th className="text-right">Outreach</th><th className="text-right">Credits</th><th className="text-right">USD</th></tr></thead>
              <tbody>{ledger.map((r) => (
                <tr key={r.leadId}><td className="whitespace-nowrap">{r.p?.name ?? r.leadId}</td><td>{r.c?.name}</td><td className="whitespace-nowrap">{r.l?.stage}</td>
                  <td className="mono text-right">{(r.byEvent.lead_enriched ?? 0).toFixed(1)}</td><td className="mono text-right">{(r.byEvent.outreach_sent ?? 0).toFixed(1)}</td>
                  <td className="mono text-right">{r.credits.toFixed(1)}</td><td className="mono text-right">${r.usd.toFixed(2)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </Section>
      </div>
      <div className="grid lg:grid-cols-3 gap-5">
        <Section kicker="Metered events" title="All meters">
          <div className="card overflow-hidden"><table className="grid-table">
            <thead><tr><th>Meter</th><th className="text-right">Quantity</th><th className="text-right">Credits</th><th className="text-right">USD</th></tr></thead>
            <tbody>{byEvent.map((r) => <tr key={r.k}><td>{METER_LABEL[r.k]} <span className="mono text-[var(--muted)]">{r.k}</span></td><td className="mono text-right">{r.n}</td><td className="mono text-right">{r.credits.toFixed(1)}</td><td className="mono text-right">${(r.credits * CREDIT_USD).toFixed(2)}</td></tr>)}</tbody>
          </table></div>
          {!!flex?.features.length && <div className="text-xs mt-2 text-[var(--muted)]">Flexprice features: {flex.features.map((f) => `${f.name} (${f.status})`).join(" · ")}</div>}
        </Section>
        <div className="lg:col-span-2">
          <Section kicker="Event stream" title="Recent usage events">
            <div className="card overflow-auto max-h-[300px]"><table className="grid-table">
              <thead><tr><th>Time</th><th>Event</th><th className="text-right">Qty</th><th className="text-right">Credits</th><th>Lead</th><th>Synced</th></tr></thead>
              <tbody>{s.usage.slice(0, 80).map((u) => (
                <tr key={u.id}><td className="mono">{fmtTime(u.at)}</td><td className="mono">{u.event}</td><td className="mono text-right">{u.quantity}</td><td className="mono text-right">{u.credits}</td>
                  <td className="mono text-[var(--muted)]">{u.leadId ? s.people.find((p) => p.id === s.leads.find((l) => l.id === u.leadId)?.personId)?.name ?? u.leadId : ""}</td>
                  <td className={u.synced === "flexprice" ? "text-[var(--accent)]" : u.synced === "queued" ? "text-[var(--warn)]" : "text-[var(--muted)]"}>{u.synced}</td></tr>
              ))}</tbody>
            </table></div>
          </Section>
        </div>
        <Section kicker="Flexprice" title="Sync log">
          <div className="card p-2 text-xs grid gap-1 max-h-[300px] overflow-auto">
            {!flex?.log.length ? <div className="text-[var(--muted)] p-1">Run setup to create the customer, meters and wallet.</div> :
              flex.log.map((l, i) => <div key={i} className={l.ok ? "" : "text-[var(--bad)]"}><span className="mono text-[var(--muted)]">{fmtTime(l.at)}</span> {l.text}</div>)}
          </div>
        </Section>
      </div>
    </div>
  );
}

export function AuditView({ s }: { s: AppState }) {
  if (!s.audit.length) return <Empty>No activity yet.</Empty>;
  return (
    <Section kicker="Attribution & ownership" title="Audit log">
      <div className="card overflow-auto max-h-[760px]"><table className="grid-table">
        <thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead>
        <tbody>{s.audit.map((a) => (
          <tr key={a.id}><td className="mono whitespace-nowrap">{new Date(a.at).toLocaleString()}</td>
            <td><span className={`chip ${a.actor === "ai" ? "text-[#3a6ea5]" : a.actor === "rep" ? "text-[var(--accent)]" : ""}`}>{a.actor === "ai" ? "🤖 AI" : a.actor === "rep" ? "👤 Rep" : "⚙ System"}</span> {a.actorName}</td>
            <td>{a.action}</td><td>{a.target}</td><td className="text-[var(--muted)]">{a.detail}</td></tr>
        ))}</tbody>
      </table></div>
    </Section>
  );
}
