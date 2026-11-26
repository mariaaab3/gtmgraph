"use client";
import { useState } from "react";
import { STAGES, type AppState, type Stage } from "@/lib/types";
import { Section, Empty, Tier, fmtTime } from "./ui";

type Act = (t: string, p?: unknown) => Promise<unknown>;

export function PipelineView({ s, act }: { s: AppState; act: Act }) {
  const [drag, setDrag] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (!s.leads.length) return <Empty>Leads appear here once discovery matches buyers.</Empty>;
  const lead = s.leads.find((l) => l.id === open);
  return (
    <div>
      <Section kicker="Module 5 · Pipeline" title="Lead lifecycle" right={
        <div className="flex gap-2">
          <button className="btn" onClick={() => act("simulate")}>Simulate inbound replies</button>
        </div>
      }>
        <div className="text-xs text-[var(--muted)] mb-2">Drag cards to move stages (logged as <b>rep</b> actions). Automatic moves by agents are tagged <b>AI</b>.</div>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {STAGES.map((st) => {
            const items = s.leads.filter((l) => l.stage === st);
            return (
              <div key={st} className="rounded-lg bg-[#efece4] p-2 min-h-[300px]" onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag) act("moveLead", { id: drag, stage: st as Stage }); setDrag(null); }}>
                <div className="flex justify-between items-center px-1 mb-2"><span className="label">{st}</span><span className="mono text-xs">{items.length}</span></div>
                <div className="grid gap-2">
                  {items.map((l) => {
                    const p = s.people.find((x) => x.id === l.personId)!;
                    const c = s.companies.find((x) => x.id === l.companyId)!;
                    const last = l.history[l.history.length - 1];
                    return (
                      <div key={l.id} draggable onDragStart={() => setDrag(l.id)} onClick={() => setOpen(l.id)} className="card p-2 text-xs min-w-0 overflow-hidden cursor-grab active:cursor-grabbing hover:shadow-sm">
                        <div className="flex justify-between gap-1 min-w-0"><b className="min-w-0 leading-tight">{p.name}</b><Tier t={c.tier} /></div>
                        <div className="text-[var(--muted)] leading-tight">{p.title}</div>
                        <div className="leading-tight">{c.name}</div>
                        {s.outreach.some((o) => o.leadId === l.id && o.kind === "warm_intro") && <div className="text-[10px] text-[var(--accent)] mt-0.5">🤝 warm intro path</div>}
                        <div className="flex items-center gap-1 mt-1">
                          <span className={`chip ${last.actor === "ai" ? "text-[#3a6ea5]" : "text-[var(--accent)]"}`}>{last.actor === "ai" ? "🤖 AI" : last.actor === "rep" ? "👤 Rep" : "sys"}</span>
                          <span className="text-[10px] text-[var(--muted)] truncate">{last.actorName}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </Section>
      {lead && (
        <Section kicker="Attribution & audit" title={`${s.people.find((p) => p.id === lead.personId)?.name} — history`} right={<button className="btn" onClick={() => setOpen(null)}>Close</button>}>
          <div className="card overflow-hidden">
            <table className="grid-table">
              <thead><tr><th>Time</th><th>Stage</th><th>Actor</th><th>Note</th></tr></thead>
              <tbody>
                {lead.history.map((h, i) => (
                  <tr key={i}><td className="mono">{fmtTime(h.at)}</td><td>{h.stage}</td><td>{h.actor === "ai" ? "🤖" : "👤"} {h.actorName}</td><td>{h.note}</td></tr>
                ))}
                {s.outreach.filter((o) => o.leadId === lead.id && o.sentAt).map((o) => (
                  <tr key={o.id}><td className="mono">{fmtTime(o.sentAt!)}</td><td>—</td><td>🤖 Dispatcher (approved by {o.decidedBy})</td><td>{o.channel} step {o.step} sent</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
    </div>
  );
}
