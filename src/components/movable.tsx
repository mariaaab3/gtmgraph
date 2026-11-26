"use client";
// Drag any info card out of the way, or shrink it to a small tab.
// Usage: const mv = useMovable(); <div className={`... ${mv("tour").cls}`} style={mv("tour").style}>{mv("tour", "Tour").bar} ...</div>
import type React from "react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

type Pos = { x: number; y: number; min: boolean };
const KEY = "gtmgraph.cards.v1";

export function useMovable(startShrunk: string[] = []) {
  const [st, setSt] = useState<Record<string, Pos>>({});
  const drag = useRef<{ id: string; sx: number; sy: number; ox: number; oy: number } | null>(null);
  // Only the shrunk/expanded choice is remembered; positions reset on reload so nothing gets lost off-screen.
  useEffect(() => { try { const m = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Pos>; const saved = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { x: 0, y: 0, min: !!v.min }])); for (const id of startShrunk) saved[id] ??= { x: 0, y: 0, min: true }; setSt(saved); } catch { setSt(Object.fromEntries(startShrunk.map((id) => [id, { x: 0, y: 0, min: true }]))); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* storage off */ } }, [st]);
  useEffect(() => {
    const move = (e: PointerEvent) => { const d = drag.current; if (!d) return; setSt((s) => ({ ...s, [d.id]: { ...(s[d.id] ?? { min: false }), x: d.ox + Math.max(8, Math.min(innerWidth - 8, e.clientX)) - d.sx, y: d.oy + Math.max(8, Math.min(innerHeight - 8, e.clientY)) - d.sy } })); };
    const up = () => { if (drag.current) document.body.style.userSelect = ""; drag.current = null; };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, []);
  const start = (e: { clientX: number; clientY: number; preventDefault: () => void }, id: string, p: Pos) => { e.preventDefault(); document.body.style.userSelect = "none"; drag.current = { id, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y }; };
  const mv = (id: string, label = "") => {
    const p = st[id] ?? { x: 0, y: 0, min: false };
    const style: CSSProperties = { translate: `${p.x}px ${p.y}px` };
    // Shrunk: only the bar stays visible.
    const cls = p.min ? "!w-auto !max-h-none !overflow-visible !p-0 [&>*:not(.mv-bar)]:!hidden" : "";
    const bar: ReactNode = (
      <div title="Drag to move" onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button") === null || (e.target as HTMLElement).dataset.grip) start(e, id, p); }} className={`mv-bar flex items-center gap-1 select-none cursor-grab active:cursor-grabbing ${p.min ? "px-2.5 py-1.5" : "-mt-1 -mr-1 mb-1 justify-end"}`}>
        {p.min && <span className="mono text-[10.5px] text-white/75 mr-1">{label}</span>}
        <button data-grip="1" title="Drag to move" className="cursor-grab active:cursor-grabbing w-6 h-5 rounded text-white/45 hover:text-white hover:bg-white/10 text-[12px] leading-none">⠿</button>
        <button title={p.min ? "Expand" : "Shrink"} onClick={() => setSt((s) => ({ ...s, [id]: { ...p, min: !p.min } }))} className="w-6 h-5 rounded text-white/45 hover:text-white hover:bg-white/10 text-[12px] leading-none">{p.min ? "▢" : "–"}</button>
        {(p.x || p.y) ? <button title="Put back" onClick={() => setSt((s) => ({ ...s, [id]: { ...p, x: 0, y: 0 } }))} className="w-6 h-5 rounded text-white/45 hover:text-white hover:bg-white/10 text-[11px] leading-none">↺</button> : null}
      </div>
    );
    // Spread on a card's own header to make the whole header a drag handle.
    const grip = { onPointerDown: (e: React.PointerEvent) => { if (!(e.target as HTMLElement).closest("button,input,a")) start(e, id, p); } };
    return { style, cls, bar, grip };
  };
  /** Shrink (or restore) a set of cards at once, e.g. to see the whole graph. */
  const setMin = (ids: string[], min: boolean) => setSt((s) => ({ ...s, ...Object.fromEntries(ids.map((id) => [id, { ...(s[id] ?? { x: 0, y: 0 }), min }])) }));
  const isMin = (id: string) => !!st[id]?.min;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => Object.assign(mv, { setMin, isMin }), [st]);
}
