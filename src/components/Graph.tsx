"use client";
import { useMemo, useState } from "react";
import type { AppState, GraphNode } from "@/lib/types";
import { Section, Empty } from "./ui";

const COLORS: Record<GraphNode["label"], string> = {
  Product: "#1b1a17",
  Company: "#2f5d50",
  Person: "#3a6ea5",
  Competitor: "#a3261d",
  Signal: "#b07a1c",
  School: "#7a5ea8",
  ICP: "#1b1a17",
  Segment: "#5c7f3a",
  Persona: "#8a5a83",
};

interface P { x: number; y: number; vx: number; vy: number }

function layout(nodes: GraphNode[], edges: { from: string; to: string }[], W: number, H: number) {
  const pos = new Map<string, P>();
  nodes.forEach((n, i) => {
    const a = (i / nodes.length) * Math.PI * 2;
    const r = n.label === "Product" ? 0 : n.label === "Competitor" ? 140 : n.label === "Company" ? 230 : 330;
    pos.set(n.id, { x: W / 2 + Math.cos(a) * r, y: H / 2 + Math.sin(a) * r * 0.75, vx: 0, vy: 0 });
  });
  for (let it = 0; it < 260; it++) {
    for (let i = 0; i < nodes.length; i++) {
      const a = pos.get(nodes[i].id)!;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = pos.get(nodes[j].id)!;
        let dx = a.x - b.x, dy = a.y - b.y;
        const d2 = dx * dx + dy * dy + 0.01;
        const f = 5200 / d2;
        const d = Math.sqrt(d2);
        dx /= d; dy /= d;
        a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
    }
    for (const e of edges) {
      const a = pos.get(e.from), b = pos.get(e.to);
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) + 0.01;
      const f = (d - 95) * 0.02;
      a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
    }
    for (const n of nodes) {
      const p = pos.get(n.id)!;
      p.vx += (W / 2 - p.x) * 0.0015; p.vy += (H / 2 - p.y) * 0.0025;
      p.x += Math.max(-12, Math.min(12, p.vx)); p.y += Math.max(-12, Math.min(12, p.vy));
      p.vx *= 0.55; p.vy *= 0.55;
      p.x = Math.max(20, Math.min(W - 20, p.x)); p.y = Math.max(20, Math.min(H - 20, p.y));
    }
  }
  return pos;
}

export function GraphView({ s }: { s: AppState }) {
  const [sel, setSel] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const W = 900, H = 620;
  const pos = useMemo(() => layout(s.nodes, s.edges, W, H), [s.nodes.length, s.edges.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s.nodes.length) return <Empty>The knowledge graph is built during discovery.</Empty>;
  const insight = s.insights.find((i) => i.id === sel);
  const hl = new Set(insight?.pathIds ?? []);
  const neighbors = new Set<string>();
  if (hover) for (const e of s.edges) { if (e.from === hover) neighbors.add(e.to); if (e.to === hover) neighbors.add(e.from); }
  const dim = (id: string) => (hl.size ? !hl.has(id) : hover ? id !== hover && !neighbors.has(id) : false);
  const counts = s.edges.reduce<Record<string, number>>((a, e) => ((a[e.type] = (a[e.type] ?? 0) + 1), a), {});
  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
      <div className="xl:col-span-2">
        <Section kicker="Module 3 · Knowledge graph" title={`${s.nodes.length} nodes · ${s.edges.length} edges`}>
          <div className="card p-2">
            <div className="flex flex-wrap gap-2 px-2 pb-2 text-[11px]">
              {Object.entries(COLORS).map(([k, c]) => <span key={k} className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full" style={{ background: c }} />{k}</span>)}
              <span className="ml-auto text-[var(--muted)]">{Object.entries(counts).map(([k, v]) => `${k}:${v}`).join(" · ")}</span>
            </div>
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-[#fcfbf8] rounded">
              <defs>
                <marker id="arr" viewBox="0 0 10 10" refX="16" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#b8b2a5" /></marker>
              </defs>
              {s.edges.map((e) => {
                const a = pos.get(e.from), b = pos.get(e.to);
                if (!a || !b) return null;
                const on = hl.has(e.from) && hl.has(e.to);
                const faded = dim(e.from) || dim(e.to);
                return (
                  <g key={e.id} opacity={faded ? 0.08 : 1}>
                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={on ? "#2f5d50" : "#cfc9bc"} strokeWidth={on ? 2.5 : 1} markerEnd="url(#arr)" />
                    {(on || hover === e.from || hover === e.to) && <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 3} fontSize="9" fill="#6b675e" textAnchor="middle">{e.type}</text>}
                  </g>
                );
              })}
              {s.nodes.map((n) => {
                const p = pos.get(n.id)!;
                const r = n.label === "Product" ? 13 : n.label === "Company" ? 9 : n.label === "Competitor" ? 8 : 6;
                return (
                  <g key={n.id} opacity={dim(n.id) ? 0.15 : 1} onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} style={{ cursor: "pointer" }}>
                    <circle cx={p.x} cy={p.y} r={r} fill={COLORS[n.label]} stroke={hl.has(n.id) ? "#f2c14e" : "#fff"} strokeWidth={hl.has(n.id) ? 3 : 1.5} opacity={n.props.excluded ? 0.4 : 1} />
                    {(n.label !== "Signal" || hover === n.id || hl.has(n.id)) && (
                      <text x={p.x + r + 3} y={p.y + 3} fontSize={n.label === "Company" || n.label === "Product" ? 11 : 9} fill="#1b1a17">{n.name.length > 34 ? n.name.slice(0, 34) + "…" : n.name}</text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </Section>
      </div>
      <div>
        <Section kicker="Multi-hop graph reasoning" title="Insights">
          <div className="grid gap-2 max-h-[680px] overflow-auto pr-1">
            {(["warm_intro", "job_to_cycle", "displacement"] as const).map((k) => (
              <div key={k}>
                <div className="label my-2">{k === "warm_intro" ? "Warm introduction paths" : k === "job_to_cycle" ? "Job reqs → active buying cycle" : "Competitor displacement"}</div>
                {s.insights.filter((i) => i.kind === k).map((i) => (
                  <button key={i.id} onClick={() => setSel(sel === i.id ? null : i.id)} className={`card p-3 text-left text-xs w-full mb-2 ${sel === i.id ? "ring-2 ring-[#f2c14e]" : ""}`}>
                    <div className="font-semibold text-[13px]">{i.title}</div>
                    <div className="mt-1 text-[var(--muted)]">{i.path.join("  →  ")}</div>
                    {sel === i.id && <pre className="mono mt-2 p-2 bg-[#1b1a17] text-[#e8e4da] rounded text-[10px] whitespace-pre-wrap">{i.cypher}</pre>}
                  </button>
                ))}
                {!s.insights.some((i) => i.kind === k) && <div className="text-xs text-[var(--muted)]">none found</div>}
              </div>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}
