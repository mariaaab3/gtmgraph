"use client";
// "Your crew": a chat with the user-facing bot team. The Concierge routes each request
// to a specialist, who answers from the graph and offers one-tap actions.
import type React from "react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { WhyNowResult } from "@/lib/whynow/engine";
import { CREW, CREW_SUGGESTIONS, handle, loadPipe, setStage, type CrewAction, type CrewReply, type Pipe, type Stage } from "@/lib/whynow/crew";
import { loadCore, coreAction, type Core } from "@/lib/whynow/crewCore";

type Msg = { from: "you" } & { text: string } | ({ from: "crew" } & CrewReply);

export function CrewChat({ res, seed, onAction, onClose, bar, grip, style, cls }: { res: WhyNowResult; seed?: { q: string; n: number } | null; grip?: { onPointerDown: (e: React.PointerEvent) => void }; onAction: (a: CrewAction) => void; onClose: () => void; bar: ReactNode; style: CSSProperties; cls: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([{ from: "crew", bot: "concierge", text: `Hi! I'm the front desk for a crew of ${CREW.length - 1}: one agent for each step from finding leads to closing them. Ask for anything in plain words and I'll hand it to the right one.`, actions: [{ label: "Meet the crew", kind: "crew" }] }]);
  const [pipe, setPipe] = useState<Pipe>({});
  const [roster, setRoster] = useState(false);
  const [core, setCore] = useState<Core | null>(null);
  useEffect(() => { setPipe(loadPipe()); void loadCore().then(setCore); }, []);
  const [q, setQ] = useState("");
  const [copied, setCopied] = useState<number | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);
  const send = (text: string) => {
    if (!text.trim()) return;
    setMsgs((m) => [...m, { from: "you", text }]); setQ("");
    const replies = handle(text, res, pipe, core);
    replies.forEach((r, i) => setTimeout(() => setMsgs((m) => [...m, { from: "crew", ...r }]), 350 + i * 650));
  };
  const seedN = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (seed && seed.n !== seedN.current) { seedN.current = seed.n; send(seed.q); } }, [seed]);
  const act = async (a: CrewAction, i: number) => {
    if (a.kind === "copy" && a.arg) { try { await navigator.clipboard.writeText(a.arg); setCopied(i); setTimeout(() => setCopied(null), 1500); } catch { /* select fallback: draft is shown in full */ } return; }
    if (a.kind === "crew") { setRoster(true); return; }
    if (a.kind === "core" && a.arg) {
      const { type, payload, done } = JSON.parse(a.arg) as { type: "decide" | "send" | "moveLead"; payload: Record<string, unknown>; done: string };
      const err = await coreAction(type, payload);
      const bot = type === "moveLead" ? "pipeline" : "outreach";
      setMsgs((m) => [...m, { from: "crew", bot, text: err ? `That didn't go through: ${err}` : done, actions: err ? [] : [{ label: "See the pipeline", kind: "ask", arg: "where's my pipeline at?" }] }]);
      setTimeout(() => void loadCore().then(setCore), type === "send" ? 2500 : 300);
      return;
    }
    if (a.kind === "stage" && a.arg) {
      let p = pipe; const moved: string[] = [];
      for (const pair of a.arg.split(",")) { const [id, st] = pair.split("|"); if (st === "to contact" && p[id]) continue; p = setStage(id, st as Stage); moved.push(`${res.leads.find((l) => l.prospectId === id)?.prospectName ?? id} → ${st}`); }
      setPipe(p); setMsgs((m) => [...m, { from: "crew", bot: "pipeline", text: moved.length ? `Updated your pipeline:\n${moved.join("\n")}` : "Those are already in your pipeline.", actions: [{ label: "See the pipeline", kind: "ask", arg: "where's my pipeline at?" }] }]);
      return;
    }
    if (a.kind === "ask" && a.arg && /write|follow.?up|pipeline|outreach/i.test(a.arg)) { send(a.arg); return; }
    onAction(a);
  };
  return (
    <div className={`absolute right-[365px] bottom-16 w-[380px] max-h-[62%] flex flex-col rounded-2xl border border-white/10 bg-[#0b0e17]/92 backdrop-blur-md text-[#e9edf5] shadow-[0_8px_40px_rgba(0,0,0,0.5)] z-30 ${cls}`} style={style}>
      <div {...grip} title="Drag to move" className="mv-bar flex items-center justify-between px-3 pt-2 cursor-grab active:cursor-grabbing select-none">
        <div className="flex items-center gap-1.5"><span className="mono text-[10px] tracking-widest text-white/55">YOUR CREW</span>
          <span onClick={() => setRoster((r) => !r)} className="flex -space-x-1 ml-1 cursor-pointer">{CREW.map((c) => <span key={c.id} title={`${c.name}: ${c.handles}`} className="w-4 h-4 rounded-full text-[9px] grid place-items-center text-black font-bold" style={{ background: c.color }}>{c.emoji}</span>)}</span></div>
        <div className="flex items-center">{bar}<button onClick={onClose} className="w-6 h-5 rounded text-white/45 hover:text-white hover:bg-white/10 text-[12px]">×</button></div>
      </div>
      <div className="flex-1 overflow-auto px-3 py-2 flex flex-col gap-2 text-[12.5px] leading-snug">
        {roster && <div className="rounded-xl border border-white/10 bg-white/[0.04] p-2">
          <div className="flex items-center justify-between mb-1"><span className="mono text-[10px] tracking-widest text-white/55">THE CREW · TAP ONE TO TRY IT</span><button onClick={() => setRoster(false)} className="text-white/45 hover:text-white text-[12px] px-1">×</button></div>
          {CREW.map((c) => <button key={c.id} onClick={() => { setRoster(false); send(c.example); }} className="w-full text-left flex gap-2 rounded-lg px-1.5 py-1 hover:bg-white/[0.06]">
            <span className="w-5 h-5 rounded-full shrink-0 grid place-items-center text-[10px] text-black font-bold mt-0.5" style={{ background: c.color }}>{c.emoji}</span>
            <span className="min-w-0"><span className="font-semibold">{c.name}</span> <span className="mono text-[9.5px] text-white/45">{c.stage}</span><span className="block text-[11px] text-white/60 leading-snug">{c.handles}</span></span>
          </button>)}
        </div>}
        {msgs.map((m, i) => {
          if (m.from === "you") return <div key={i} className="self-end max-w-[85%] rounded-xl rounded-br-sm bg-[#ffd166] text-black px-2.5 py-1.5">{m.text}</div>;
          const c = CREW.find((x) => x.id === m.bot)!;
          return (
            <div key={i} className="self-start max-w-[92%] flex gap-2">
              <span className="w-6 h-6 rounded-full shrink-0 grid place-items-center text-[11px] text-black font-bold mt-0.5" style={{ background: c.color }}>{c.emoji}</span>
              <div className="min-w-0">
                <div className="mono text-[9.5px] text-white/45">{c.name} · {c.role}</div>
                <div className="rounded-xl rounded-tl-sm bg-white/[0.06] px-2.5 py-1.5 whitespace-pre-wrap">{m.text}</div>
                {m.draft && <div className="mt-1 rounded-lg border border-[#4fd18b]/40 bg-[#4fd18b]/10 px-2.5 py-1.5 text-[12px] select-all whitespace-pre-wrap">{m.draft}</div>}
                {!!m.actions.length && <div className="mt-1 flex flex-wrap gap-1">{m.actions.map((a, j) => <button key={j} onClick={() => act(a, i)} className="mono text-[10.5px] rounded-full px-2 py-0.5 bg-white/10 hover:bg-white/20">{a.kind === "copy" && copied === i ? "copied" : a.label} →</button>)}</div>}
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      {msgs.length < 4 && <div className="px-3 flex flex-wrap gap-1 pb-1">{CREW_SUGGESTIONS.map((s) => <button key={s} onClick={() => send(s)} className="text-[10.5px] rounded-full px-2 py-0.5 bg-white/[0.06] hover:bg-white/[0.12] text-white/75">{s}</button>)}</div>}
      <form onSubmit={(e) => { e.preventDefault(); send(q); }} className="flex gap-1.5 p-2 border-t border-white/10">
        <input id="crew-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask your crew…" className="flex-1 min-w-0 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-[12.5px] outline-none focus:ring-1 focus:ring-white/30" />
        <button className="mono text-[11px] rounded-lg px-3 bg-[#ffd166] text-black font-semibold">send</button>
      </form>
    </div>
  );
}
