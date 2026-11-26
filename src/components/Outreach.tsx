"use client";
import { useState } from "react";
import type { AppState, OutreachStep } from "@/lib/types";
import { Section, Empty, Tier, EmailBadge, fmtTime } from "./ui";

type Act = (t: string, p?: unknown) => Promise<unknown>;

function Draft({ d, s, act }: { d: OutreachStep; s: AppState; act: Act }) {
  const [edit, setEdit] = useState(false);
  const [body, setBody] = useState(d.body);
  const [subject, setSubject] = useState(d.subject ?? "");
  const sig = s.signals.find((x) => d.signalsUsed.includes(x.id));
  const blocking = d.reviewerNotes.some((n) => n.startsWith("⛔"));
  const statusColor = { pending_review: "#a15c07", approved: "#2f5d50", rejected: "#a3261d", sent: "#3a6ea5" }[d.status];
  return (
    <div className="card p-3 text-xs">
      <div className="flex items-center gap-2 mb-2">
        <span className="chip">Step {d.step} · day {d.dayOffset}</span>
        {d.kind === "warm_intro"
          ? <span className="chip font-semibold text-[var(--accent)] border-[var(--accent)]">🤝 Warm intro ask → {d.introVia?.name}</span>
          : <span className="chip">{d.channel === "email" ? "✉ Email" : "in LinkedIn"}</span>}
        <span className="chip">Variant {d.variant}: {d.valuePropAngle}</span>
        {d.editedByRep && <span className="chip">✎ edited by rep</span>}
        <span className="chip ml-auto font-semibold" style={{ color: statusColor }}>{d.status.replace("_", " ")}</span>
      </div>
      {edit ? (
        <div className="grid gap-2">
          {d.channel === "email" && <input value={subject} onChange={(e) => setSubject(e.target.value)} />}
          <textarea className="min-h-[160px]" value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
      ) : (
        <>
          {d.subject && <div className="font-semibold text-[13px] mb-1">{d.subject}</div>}
          <div className="whitespace-pre-wrap leading-relaxed text-[12.5px]">{d.body}</div>
        </>
      )}
      {d.kind === "warm_intro" && d.introVia && <div className="mt-2 p-2 rounded bg-[#eef4f1]">Path from the graph: {d.introVia.path.join(" → ")}. Cold steps below only go out if this intro doesn&apos;t land.</div>}
      {sig && <div className="mt-2 p-2 rounded bg-[#fdf7ea]">⚡ Personalised on signal: {sig.description} — <a className="underline" href={sig.citation.url} target="_blank" rel="noreferrer">source</a></div>}
      <div className="mt-2 grid gap-0.5">
        {d.reviewerNotes.map((n, i) => <div key={i} className={n.startsWith("⛔") ? "text-[var(--bad)]" : n.startsWith("⚠") ? "text-[var(--warn)]" : "text-[var(--accent)]"}>{n}</div>)}
      </div>
      {d.status === "pending_review" && (
        <div className="flex gap-2 mt-3">
          {edit ? (
            <>
              <button className="btn btn-primary" onClick={async () => { await act("decide", { id: d.id, decision: "approved", edits: { body, subject } }); setEdit(false); }}>Save &amp; approve</button>
              <button className="btn" onClick={() => setEdit(false)}>Cancel</button>
            </>
          ) : (
            <>
              <button className="btn btn-primary" disabled={blocking} title={blocking ? "Security blocked — edit to fix" : ""} onClick={() => act("decide", { id: d.id, decision: "approved" })}>✓ Approve</button>
              <button className="btn" onClick={() => setEdit(true)}>✎ Edit</button>
              <button className="btn btn-danger" onClick={() => act("decide", { id: d.id, decision: "rejected" })}>✕ Reject</button>
            </>
          )}
        </div>
      )}
      {d.decidedBy && <div className="mt-2 text-[10px] text-[var(--muted)]">{d.status === "sent" ? `sent ${fmtTime(d.sentAt!)} · ` : ""}decided by {d.decidedBy} at {fmtTime(d.decidedAt!)}</div>}
    </div>
  );
}

export function OutreachView({ s, act }: { s: AppState; act: Act }) {
  const [filter, setFilter] = useState<"pending_review" | "all">("pending_review");
  const [sel, setSel] = useState<string | null>(null);
  if (!s.outreach.length) return <Empty>{s.busy ? "Drafting outreach…" : "Outreach drafts appear after enrichment."}</Empty>;
  const leadIds = [...new Set(s.outreach.map((o) => o.leadId))];
  const pending = s.outreach.filter((o) => o.status === "pending_review").length;
  const approved = s.outreach.filter((o) => o.status === "approved").length;
  const current = sel ?? leadIds[0];
  return (
    <Section kicker="Module 4 · Human-in-the-loop gateway" title={`Review queue · ${pending} pending · ${approved} approved`} right={
      <div className="flex gap-2">
        <select className="w-auto" value={filter} onChange={(e) => setFilter(e.target.value as "pending_review" | "all")}><option value="pending_review">Pending only</option><option value="all">All</option></select>
        <button className="btn" onClick={() => act("approveAllClean")}>Approve all clean step-1s</button>
        <button className="btn btn-primary" disabled={!approved || !!s.busy} onClick={() => act("send")}>Dispatch {approved} approved →</button>
      </div>
    }>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="card overflow-auto max-h-[700px]">
          <table className="grid-table">
            <thead><tr><th>Lead</th><th>Queue</th></tr></thead>
            <tbody>
              {leadIds.map((lid) => {
                const d0 = s.outreach.find((o) => o.leadId === lid)!;
                const p = s.people.find((x) => x.id === d0.personId)!;
                const c = s.companies.find((x) => x.id === d0.companyId)!;
                const st = s.outreach.filter((o) => o.leadId === lid);
                const pend = st.filter((o) => o.status === "pending_review").length;
                if (filter === "pending_review" && !pend) return null;
                return (
                  <tr key={lid} className={`cursor-pointer ${current === lid ? "bg-[var(--accent-soft)]" : ""}`} onClick={() => setSel(lid)}>
                    <td><div className="font-semibold">{p.name}</div><div className="text-[11px] text-[var(--muted)]">{p.title} · {c.name}</div><EmailBadge s={p.emailStatus} mx={p.mxValid} /></td>
                    <td><Tier t={c.tier} score={c.score} /><div className="text-[11px] mt-1">{pend} pending / {st.length}</div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="lg:col-span-2 grid gap-3 content-start">
          {s.outreach.filter((o) => o.leadId === current).map((d) => <Draft key={d.id + d.status} d={d} s={s} act={act} />)}
        </div>
      </div>
    </Section>
  );
}
