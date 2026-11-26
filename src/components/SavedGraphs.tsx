"use client";
// Saved graphs: every request's custom graph is kept as a card. Flip through them,
// re-open one, or compare two side by side (shared vs only-in-one, new warm paths).
import { useEffect, useMemo, useState } from "react";
import type { WNGraph } from "@/lib/whynow/engine";
import type { TargetLayout } from "./WhyNowGraph3D";
import { WN_COLORS } from "./whynowColors";
import { pastel } from "./whynowTarget";

export const SOURCE_COLORS = ["#5ea8ff", "#ff6fb1", "#4fd18b", "#ffb347"];

export interface SavedGraph {
  id: string; request: string; layout: string; at: number;
  nodes: { id: string; name: string; x: number; z: number; c: string }[];
  links: { s: string; t: string; type: string; warm: boolean }[];
  top: string[]; insight: string;
}

const KEY = "gtmgraph.saved.v1";
export function loadSaved(): SavedGraph[] { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } }
export function storeSaved(list: SavedGraph[]) { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 40))); } catch { /* storage off */ } }

/** Freeze the current view as a card. Positions come from the view's layout (or a ring if it has none). */
export function snapshot(request: string, layout: string, graph: WNGraph, target: TargetLayout | null | undefined, top: string[], insight: string): SavedGraph {
  const n = graph.nodes.length;
  const nodes = graph.nodes.map((g, i) => {
    const p = target?.pos[g.id] ?? { x: 160 * Math.cos((i / n) * 2 * Math.PI), z: 160 * Math.sin((i / n) * 2 * Math.PI) };
    return { id: g.id, name: g.name, x: Math.round(p.x), z: Math.round(p.z), c: target?.tint[g.id] ?? WN_COLORS[g.label] };
  });
  const ids = new Set(nodes.map((x) => x.id));
  const shown = target?.links;
  const links = graph.links.filter((l) => ids.has(l.source) && ids.has(l.target) && (!shown || l.id in shown)).map((l) => ({ s: l.source, t: l.target, type: l.type, warm: l.type === "KNOWS" || l.type === "RELATED" }));
  return { id: `g_${Date.now().toString(36)}`, request, layout, at: Date.now(), nodes, links, top: top.slice(0, 3), insight };
}

type Mark = "both" | "a" | "b";
function Mini({ g, w, h, marks, markColor }: { g: SavedGraph; w: number; h: number; marks?: Map<string, Mark>; markColor?: string }) {
  const xs = g.nodes.map((n) => n.x), zs = g.nodes.map((n) => n.z);
  const [x0, x1, z0, z1] = [Math.min(...xs, -1), Math.max(...xs, 1), Math.min(...zs, -1), Math.max(...zs, 1)];
  const k = Math.min((w - 24) / (x1 - x0), (h - 24) / (z1 - z0));
  const P = (n: { x: number; z: number }) => [12 + (n.x - x0) * k + ((w - 24) - (x1 - x0) * k) / 2, 12 + (n.z - z0) * k + ((h - 24) - (z1 - z0) * k) / 2];
  const by = new Map(g.nodes.map((n) => [n.id, n]));
  const col = (id: string, c: string) => (!marks ? c : marks.get(id) === "both" ? "#f4f6fb" : markColor!);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block">
      <defs><radialGradient id="mg"><stop offset="0" stopColor="#1a2033" /><stop offset="1" stopColor="#070912" /></radialGradient></defs>
      <rect width={w} height={h} rx={12} fill="url(#mg)" />
      {g.links.map((l, i) => { const a = by.get(l.s), b = by.get(l.t); if (!a || !b) return null; const [ax, ay] = P(a), [bx, by2] = P(b); return <line key={i} x1={ax} y1={ay} x2={bx} y2={by2} stroke={l.warm ? "#ffd166" : "#9aa6c2"} strokeOpacity={l.warm ? 0.8 : 0.28} strokeWidth={l.warm ? 1.4 : 0.7} />; })}
      {g.nodes.map((n) => { const [x, y] = P(n); const m = marks?.get(n.id); return <circle key={n.id} cx={x} cy={y} r={marks ? (m === "both" ? 2.6 : 3.6) : 3} fill={col(n.id, n.c)} fillOpacity={0.95} />; })}
    </svg>
  );
}

const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };

export function SavedGallery({ list, onOpen, onClose, onDelete, onCombine }: { list: SavedGraph[]; onOpen: (g: SavedGraph) => void; onClose: () => void; onDelete: (id: string) => void; onCombine: (gs: SavedGraph[]) => void }) {
  const [i, setI] = useState(0);
  const [pick, setPick] = useState<string[]>([]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "ArrowRight") setI((x) => Math.min(list.length - 1, x + 1)); if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1)); if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [list.length, onClose]);
  const toggle = (id: string) => setPick((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p.slice(-3), id]));
  const [comparing, setComparing] = useState(false);
  const chosen = pick.map((id) => list.find((g) => g.id === id)).filter(Boolean) as SavedGraph[];
  const pair = comparing && chosen.length === 2 ? [...chosen].sort((a, b) => a.at - b.at) : null;

  return (
    <div className="fixed inset-0 z-40 bg-[#03040a]/85 backdrop-blur-sm flex flex-col text-[#e9edf5]" onClick={onClose}>
      <div className="flex items-center justify-between px-6 pt-5" onClick={(e) => e.stopPropagation()}>
        <div><div className="mono text-[10px] tracking-widest text-white/50">SAVED GRAPHS · {list.length}</div><div className="text-[13px] text-white/70">Every request is kept. ← → to flip. Pick two to compare, or two or more to combine.</div></div>
        <div className="flex items-center gap-2">
          {chosen.length >= 2 && !pair && <>
            <span className="mono text-[10px] text-white/50">{chosen.length} picked</span>
            <button disabled={chosen.length !== 2} onClick={() => setComparing(true)} className="mono text-[11px] px-3 py-1.5 rounded-full bg-white/10 disabled:opacity-30">compare side by side</button>
            <button onClick={() => onCombine(chosen)} className="mono text-[11px] px-3 py-1.5 rounded-full bg-[#ffd166] text-black font-semibold">combine into one graph</button>
          </>}
          <button onClick={onClose} className="mono text-[11px] px-3 py-1.5 rounded-full bg-white/10">close</button>
        </div>
      </div>
      {!list.length && <div className="m-auto text-white/60 text-[14px]">Ask the graph something and it shows up here.</div>}
      {!!list.length && !pair && (
        <div className="flex-1 flex items-center overflow-hidden" onClick={(e) => e.stopPropagation()}>
          <div className="flex gap-5 px-[calc(50vw-170px)] transition-transform duration-500" style={{ transform: `translateX(${-i * 360}px)` }}>
            {list.map((g, j) => (
              <div key={g.id} onClick={() => setI(j)} className={`w-[340px] shrink-0 rounded-2xl border p-3 bg-[#0b0e17]/90 transition-all duration-500 ${j === i ? "border-white/30 scale-100 opacity-100" : "border-white/10 scale-[0.9] opacity-50"}`}>
                <Mini g={g} w={314} h={200} />
                <div className="mt-2 flex items-start justify-between gap-2">
                  <div className="min-w-0"><div className="text-[14px] font-semibold leading-snug">“{g.request}”</div><div className="mono text-[10px] text-white/45 mt-0.5">{g.layout} · {ago(g.at)} · {g.nodes.length} nodes · {g.links.length} links</div></div>
                  <label className="mono text-[10px] text-white/60 flex items-center gap-1 shrink-0"><input type="checkbox" checked={pick.includes(g.id)} onChange={() => toggle(g.id)} />pick</label>
                </div>
                {!!g.top.length && <div className="mt-2 flex flex-wrap gap-1">{g.top.map((t) => <span key={t} className="text-[11px] rounded-full px-2 py-0.5 bg-white/[0.07]">{t}</span>)}</div>}
                <div className="mt-2 text-[12px] text-white/70 leading-snug">{g.insight}</div>
                <div className="mt-3 flex gap-2">
                  <button onClick={() => onOpen(g)} className="flex-1 mono text-[11px] rounded-lg py-1.5 bg-[#ffd166] text-black font-semibold">open full screen</button>
                  <button onClick={() => onDelete(g.id)} className="mono text-[11px] rounded-lg px-2.5 py-1.5 bg-white/[0.07] text-white/60">remove</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {pair && <Compare a={pair[0]} b={pair[1]} back={() => { setComparing(false); setPick([]); }} />}
    </div>
  );
}

function Compare({ a, b, back }: { a: SavedGraph; b: SavedGraph; back: () => void }) {
  const d = useMemo(() => {
    const A = new Set(a.nodes.map((n) => n.id)), B = new Set(b.nodes.map((n) => n.id));
    const marksA = new Map<string, Mark>(a.nodes.map((n) => [n.id, B.has(n.id) ? "both" : "a"]));
    const marksB = new Map<string, Mark>(b.nodes.map((n) => [n.id, A.has(n.id) ? "both" : "b"]));
    const key = (l: SavedGraph["links"][number]) => [l.s, l.t].sort().join("|") + l.type;
    const la = new Set(a.links.map(key));
    const newWarm = b.links.filter((l) => l.warm && !la.has(key(l)));
    const nameOf = new Map([...a.nodes, ...b.nodes].map((n) => [n.id, n.name]));
    return { marksA, marksB, shared: [...A].filter((x) => B.has(x)).length, onlyA: [...A].filter((x) => !B.has(x)).map((x) => nameOf.get(x)!), onlyB: [...B].filter((x) => !A.has(x)).map((x) => nameOf.get(x)!), newWarm: newWarm.map((l) => `${nameOf.get(l.s)} ↔ ${nameOf.get(l.t)}`) };
  }, [a, b]);
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6" onClick={(e) => e.stopPropagation()}>
      <div className="flex gap-6 flex-wrap justify-center">
        {[{ g: a, m: d.marksA, c: "#5ea8ff", tag: "EARLIER" }, { g: b, m: d.marksB, c: "#ff6fb1", tag: "LATER" }].map(({ g, m, c, tag }) => (
          <div key={g.id} className="rounded-2xl border border-white/15 bg-[#0b0e17]/90 p-3">
            <div className="mono text-[10px] tracking-widest" style={{ color: c }}>{tag} · {ago(g.at)}</div>
            <div className="text-[14px] font-semibold mb-2">“{g.request}”</div>
            <Mini g={g} w={460} h={300} marks={m} markColor={c} />
          </div>
        ))}
      </div>
      <div className="rounded-2xl border border-white/10 bg-[#0b0e17]/90 p-4 max-w-[940px] w-full text-[13px] leading-relaxed">
        <div className="flex gap-4 flex-wrap mono text-[11px] mb-2">
          <span><span className="inline-block w-2 h-2 rounded-full bg-[#f4f6fb] mr-1" />in both · {d.shared}</span>
          <span><span className="inline-block w-2 h-2 rounded-full bg-[#5ea8ff] mr-1" />only earlier · {d.onlyA.length}</span>
          <span><span className="inline-block w-2 h-2 rounded-full bg-[#ff6fb1] mr-1" />only later · {d.onlyB.length}</span>
        </div>
        <div><b>{d.newWarm.length ? `${d.newWarm.length} new warm path${d.newWarm.length > 1 ? "s" : ""}` : "No new warm paths"}</b>{d.newWarm.length ? `: ${d.newWarm.slice(0, 4).join(", ")}` : ""}.</div>
        {!!d.onlyB.length && <div className="text-white/70">New in the later graph: {d.onlyB.slice(0, 8).join(", ")}{d.onlyB.length > 8 ? "…" : ""}</div>}
        {!!d.onlyA.length && <div className="text-white/70">Only in the earlier graph: {d.onlyA.slice(0, 8).join(", ")}{d.onlyA.length > 8 ? "…" : ""}</div>}
        <button onClick={back} className="mt-3 mono text-[11px] px-3 py-1.5 rounded-full bg-white/10">← back to cards</button>
      </div>
    </div>
  );
}

/**
 * Combine saved graphs into one: the union of their nodes, re-read from the main model.
 * Nodes found in more of the source graphs sit closer to the white core (the overlap is
 * the insight); each source owns a coloured slice, and colour fades toward white with overlap.
 */
export function combineLayout(sources: SavedGraph[], graph: WNGraph, youId: string): TargetLayout & { srcOf: Record<string, number[]> } {
  const srcOf: Record<string, number[]> = {};
  sources.forEach((g, i) => g.nodes.forEach((n) => { (srcOf[n.id] ??= []).push(i); }));
  const S = sources.length, step = (2 * Math.PI) / S;
  const pos: TargetLayout["pos"] = {}, tint: TargetLayout["tint"] = {};
  const bucket = new Map<string, string[]>();
  for (const n of graph.nodes) { const k = (srcOf[n.id] ?? []).join(); bucket.set(k, [...(bucket.get(k) ?? []), n.id]); }
  for (const [k, ids] of bucket) {
    const src = k ? k.split(",").map(Number) : [];
    const overlap = src.length / S;
    // Angle: the middle of the slices it belongs to; radius: closer with more overlap.
    const a0 = src.length ? Math.atan2(src.reduce((s, i) => s + Math.sin((i + 0.5) * step), 0), src.reduce((s, i) => s + Math.cos((i + 0.5) * step), 0)) : 0;
    const r = src.length === S ? 50 : 70 + (1 - overlap) * 140;
    ids.forEach((id, j) => {
      const spread = src.length === S ? (j / ids.length) * 2 * Math.PI : a0 + ((j + 1) / (ids.length + 1) - 0.5) * step * 0.9;
      const rr = id === youId ? 240 : r + (j % 3) * 14;
      pos[id] = { x: rr * Math.cos(spread), y: src.length === S ? 18 : 6, z: -rr * Math.sin(spread) };
      const base = src.length ? SOURCE_COLORS[src[0] % SOURCE_COLORS.length] : "#6f7890";
      tint[id] = id === youId ? "#fff4d6" : src.length === S ? "#ffffff" : pastel(base, 0.1 + 0.6 * overlap);
    });
  }
  const links: Record<string, number> = {};
  for (const l of graph.links) {
    const a = srcOf[l.source]?.length ?? 0, b = srcOf[l.target]?.length ?? 0;
    if (!a || !b) continue;
    links[l.id] = a === S && b === S ? 1 : (l.type === "KNOWS" || l.type === "RELATED") ? 0.8 : 0.3;
  }
  return {
    title: `${S} graphs combined`,
    pos, tint, links, srcOf,
    rings: [60, 130, 200],
    slices: sources.map((g, i) => ({ name: g.request.length > 28 ? g.request.slice(0, 27) + "…" : g.request, color: SOURCE_COLORS[i % SOURCE_COLORS.length], a0: i * step, a1: (i + 1) * step })),
  };
}
