"use client";
import type { AppState, Lead, Stage } from "@/lib/types";
import { Section, Empty } from "./ui";

const FUNNEL: Stage[] = ["Matched", "Contacted", "Replied", "Meeting Booked", "Closed Won"];
const reached = (l: Lead, st: Stage) => l.history.some((h) => h.stage === st);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

function Bar({ v, max, color = "var(--accent)" }: { v: number; max: number; color?: string }) {
  return <div className="h-2 rounded bg-[#ece8df] overflow-hidden"><div className="h-full rounded" style={{ width: `${max ? (v / max) * 100 : 0}%`, background: color }} /></div>;
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="card p-4">
      <div className="label">{label}</div>
      <div className="serif text-3xl mt-1">{value}</div>
      {sub && <div className="text-[11px] text-[var(--muted)] mt-1">{sub}</div>}
    </div>
  );
}

export function AnalyticsView({ s }: { s: AppState }) {
  if (!s.leads.length) return <Empty>Analytics populate as leads move through the pipeline.</Empty>;
  const L = s.leads;
  const counts = FUNNEL.map((st) => L.filter((l) => reached(l, st)).length);
  const sent = s.outreach.filter((o) => o.status === "sent");
  const aiMoves = L.flatMap((l) => l.history).filter((h) => h.actor === "ai").length;
  const repMoves = L.flatMap((l) => l.history).filter((h) => h.actor === "rep").length;
  const repEdits = s.outreach.filter((o) => o.editedByRep).length;

  const segment = (key: (l: Lead) => string) => {
    const groups = new Map<string, Lead[]>();
    for (const l of L) { const k = key(l); groups.set(k, [...(groups.get(k) ?? []), l]); }
    return [...groups.entries()].map(([k, ls]) => ({ k, n: ls.length, c: ls.filter((l) => reached(l, "Contacted")).length, r: ls.filter((l) => reached(l, "Replied")).length, m: ls.filter((l) => reached(l, "Meeting Booked")).length }));
  };
  const company = (l: Lead) => s.companies.find((c) => c.id === l.companyId)!;
  const byIndustry = segment((l) => company(l).industry);
  const byTier = segment((l) => `Tier ${company(l).tier}`).sort((a, b) => a.k.localeCompare(b.k));

  const byPath = segment((l) => (s.outreach.some((o) => o.leadId === l.id && o.kind === "warm_intro") ? "🤝 Warm intro first" : "Cold sequence only"));

  const variants = ["A", "B"].flatMap((v) => (["warm intro", "email", "linkedin"] as const).map((ch) => {
    const st = sent.filter((o) => o.variant === v && (ch === "warm intro" ? o.kind === "warm_intro" : o.channel === ch && o.kind !== "warm_intro"));
    const leads = new Set(st.map((o) => o.leadId));
    const rep = [...leads].filter((id) => reached(L.find((l) => l.id === id)!, "Replied")).length;
    const mtg = [...leads].filter((id) => reached(L.find((l) => l.id === id)!, "Meeting Booked")).length;
    return { v, ch, angle: s.outreach.find((o) => o.variant === v)?.valuePropAngle ?? "", sent: st.length, leads: leads.size, rep, mtg };
  }));

  const SegTable = ({ rows, title }: { rows: ReturnType<typeof segment>; title: string }) => (
    <div className="card overflow-hidden">
      <table className="grid-table">
        <thead><tr><th>{title}</th><th className="text-right">Matched</th><th className="text-right">Contacted</th><th className="text-right">Replied</th><th className="text-right">Meetings</th><th className="w-32">Reply rate</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.k}><td>{r.k}</td><td className="mono text-right">{r.n}</td><td className="mono text-right">{r.c}</td><td className="mono text-right">{r.r}</td><td className="mono text-right">{r.m}</td>
              <td><div className="flex items-center gap-2"><div className="flex-1"><Bar v={r.r} max={r.c} /></div><span className="mono text-[11px]">{pct(r.r, r.c)}%</span></div></td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        <Stat label="Leads matched" value={counts[0]} />
        <Stat label="Messages sent" value={sent.length} sub={`${s.outreach.filter((o) => o.status === "pending_review").length} awaiting review`} />
        <Stat label="Reply rate" value={`${pct(counts[2], counts[1])}%`} sub="of contacted" />
        <Stat label="Meetings booked" value={counts[3]} />
        <Stat label="AI vs rep actions" value={`${aiMoves} / ${repMoves}`} sub={`${repEdits} drafts edited by reps`} />
      </div>
      <Section kicker="Performance analytics" title="Stage conversion funnel">
        <div className="card p-4 grid gap-2">
          {FUNNEL.map((st, i) => (
            <div key={st} className="grid grid-cols-[140px_1fr_110px] items-center gap-3 text-sm">
              <span>{st}</span>
              <Bar v={counts[i]} max={counts[0]} />
              <span className="mono text-xs text-right">{counts[i]} {i > 0 && <span className="text-[var(--muted)]">({pct(counts[i], counts[i - 1])}% ↓)</span>}</span>
            </div>
          ))}
        </div>
      </Section>
      <div className="grid lg:grid-cols-2 gap-5">
        <Section kicker="Segmented" title="By industry"><SegTable rows={byIndustry} title="Industry" /></Section>
        <Section kicker="Segmented" title="By company tier"><SegTable rows={byTier} title="Tier" /></Section>
      </div>
      <Section kicker="Relationship-first" title="Warm intro vs cold"><SegTable rows={byPath} title="Path in" /></Section>
      <Section kicker="Split testing" title="Variant × channel × value prop">
        <div className="card overflow-hidden">
          <table className="grid-table">
            <thead><tr><th>Variant</th><th>Value prop</th><th>Channel</th><th className="text-right">Sent</th><th className="text-right">Replies</th><th className="text-right">Meetings</th><th className="w-40">Reply rate</th></tr></thead>
            <tbody>
              {variants.map((r) => (
                <tr key={r.v + r.ch}><td><b>{r.v}</b></td><td>{r.angle}</td><td>{r.ch}</td><td className="mono text-right">{r.sent}</td><td className="mono text-right">{r.rep}</td><td className="mono text-right">{r.mtg}</td>
                  <td><div className="flex items-center gap-2"><div className="flex-1"><Bar v={r.rep} max={r.leads} color={r.v === "A" ? "#2f5d50" : "#b07a1c"} /></div><span className="mono text-[11px]">{pct(r.rep, r.leads)}%</span></div></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
