"use client";
// "Your bots": the team that works inside the graph, as an org chart with live status.
import { useState } from "react";
import { BOTS, TIERS, type Bot } from "@/lib/whynow/bots";
import type { OrganizerState } from "@/lib/whynow/organizer";

const layerOfBot: Record<string, string> = { keeper_people: "people", keeper_capital: "capital", keeper_market: "market", keeper_world: "world", organizer: "organizer" };
const tierChip: Record<string, string> = { proposer: "bg-[#3ee0ff]/15 text-[#9ff3ff]", reader: "bg-white/10 text-white/75", writer: "bg-[#ff9f43]/15 text-[#ffc58a]" };

function stats(b: Bot, org: OrganizerState | null) {
  const k = layerOfBot[b.id];
  if (!org || !k) return null;
  const pending = org.proposals.filter((p) => p.status === "pending" && (k === "organizer" || p.keeper === k)).length;
  const last = org.feed.find((a) => a.keeper === k);
  return { pending, last: last?.text };
}

function Card({ b, org, pick, on }: { b: Bot; org: OrganizerState | null; pick: (id: string) => void; on: boolean }) {
  const s = stats(b, org);
  return (
    <button onClick={() => pick(b.id)} className={`text-left w-[210px] rounded-xl border p-2.5 bg-[#0b0e17]/90 transition ${on ? "border-white/40" : "border-white/10 hover:border-white/25"}`}>
      <div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: b.color, boxShadow: `0 0 10px ${b.color}` }} /><span className="text-[13px] font-semibold leading-tight">{b.name}</span></div>
      <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
        <span className={`mono text-[9.5px] rounded-full px-1.5 py-0.5 ${tierChip[b.tier]}`}>{b.tier}</span>
        {s && s.pending > 0 && <span className="mono text-[9.5px] rounded-full px-1.5 py-0.5 bg-[#ffd166]/15 text-[#ffd166]">{s.pending} waiting for you</span>}
        {b.id === "organizer" && org && <span className={`mono text-[9.5px] rounded-full px-1.5 py-0.5 ${org.running ? "bg-[#4fd18b]/15 text-[#8ef0b8]" : "bg-white/10 text-white/50"}`}>{org.running ? "running" : "paused"}</span>}
      </div>
      {s?.last && <div className="mt-1.5 text-[10.5px] text-white/50 leading-snug line-clamp-2">{s.last}</div>}
    </button>
  );
}

export function BotsPanel({ org, onClose, act }: { org: OrganizerState | null; onClose: () => void; act: (a: "pause" | "resume") => void }) {
  const [sel, setSel] = useState("organizer");
  const b = BOTS.find((x) => x.id === sel)!;
  const top = BOTS.filter((x) => !x.reportsTo);
  const kids = (id: string) => BOTS.filter((x) => x.reportsTo === id);
  return (
    <div className="fixed inset-0 z-40 bg-[#03040a]/85 backdrop-blur-sm text-[#e9edf5] overflow-auto" onClick={onClose}>
      <div className="max-w-[1180px] mx-auto px-6 py-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <div><div className="mono text-[10px] tracking-widest text-white/50">YOUR BOTS · {BOTS.length}</div><div className="text-[20px] font-semibold">The team that works inside your graph</div>
            <div className="text-[12.5px] text-white/60 mt-1 max-w-[680px]">{TIERS.map((t) => <span key={t.id} className="mr-3"><b className="text-white/85">{t.name}:</b> {t.blurb}</span>)}</div></div>
          <div className="flex gap-2 shrink-0">
            {org && <button onClick={() => act(org.running ? "pause" : "resume")} className="mono text-[11px] px-3 py-1.5 rounded-full bg-white/10">{org.running ? "pause all" : "resume all"}</button>}
            <button onClick={onClose} className="mono text-[11px] px-3 py-1.5 rounded-full bg-white/10">close</button>
          </div>
        </div>
        <div className="mt-5 flex flex-col items-center gap-3">
          {top.map((t) => (
            <div key={t.id} className="flex flex-col items-center gap-3">
              <Card b={t} org={org} pick={setSel} on={sel === t.id} />
              <div className="w-px h-4 bg-white/20" />
              <div className="flex flex-wrap justify-center gap-3">
                {kids(t.id).map((k) => (
                  <div key={k.id} className="flex flex-col items-center gap-2">
                    <Card b={k} org={org} pick={setSel} on={sel === k.id} />
                    {kids(k.id).map((g) => <div key={g.id} className="flex flex-col items-center gap-2"><div className="w-px h-3 bg-white/20" /><Card b={g} org={org} pick={setSel} on={sel === g.id} /></div>)}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-5 rounded-2xl border border-white/10 bg-[#0b0e17]/90 p-4 grid gap-x-6 gap-y-2 md:grid-cols-2 text-[12.5px] leading-relaxed">
          <div className="md:col-span-2 flex items-center gap-2"><span className="w-3 h-3 rounded-full" style={{ background: b.color }} /><span className="text-[15px] font-semibold">{b.name}</span><span className={`mono text-[10px] rounded-full px-1.5 py-0.5 ${tierChip[b.tier]}`}>{b.tier}</span>
            {b.reportsTo && <span className="mono text-[10px] text-white/45">reports to {BOTS.find((x) => x.id === b.reportsTo)?.name}</span>}</div>
          <div className="md:col-span-2 text-white/85">{b.job}</div>
          <div><span className="mono text-[10px] text-white/45 block">READS</span>{b.reads}</div>
          <div><span className="mono text-[10px] text-white/45 block">CAN WRITE</span>{b.writes}</div>
          <div><span className="mono text-[10px] text-white/45 block">RUNS WHEN</span>{b.trigger}</div>
          <div><span className="mono text-[10px] text-white/45 block">GUARDRAIL</span>{b.guardrail}</div>
        </div>
      </div>
    </div>
  );
}
