"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, Citation, EmailStatus } from "@/lib/types";

export function useAppState() {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    const r = await fetch("/api/state", { cache: "no-store" });
    setState(await r.json());
  }, []);

  useEffect(() => {
    let alive = true;
    const loop = async () => {
      try { await refresh(); } catch { /* ignore */ }
      if (alive) timer.current = setTimeout(loop, 1200);
    };
    loop();
    return () => { alive = false; if (timer.current) clearTimeout(timer.current); };
  }, [refresh]);

  const act = useCallback(async (type: string, payload?: unknown) => {
    setError(null);
    const r = await fetch("/api/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, payload }) });
    const j = await r.json();
    if (j.error) setError(j.error);
    await refresh();
    return j;
  }, [refresh]);

  return { state, act, error, setError };
}

export function Conf({ v }: { v: number }) {
  const pct = Math.round(v * 100);
  const color = v >= 0.75 ? "var(--accent)" : v >= 0.55 ? "var(--warn)" : "var(--bad)";
  return (
    <span className="inline-flex items-center gap-1.5" title={`confidence ${v.toFixed(2)}`}>
      <span className="inline-block h-1.5 w-12 rounded bg-[#ece8df] overflow-hidden">
        <span className="block h-full" style={{ width: `${pct}%`, background: color }} />
      </span>
      <span className="mono text-[11px]" style={{ color }}>{v.toFixed(2)}</span>
    </span>
  );
}

export function Tier({ t, score }: { t: "A" | "B" | "C"; score?: number }) {
  const bg = t === "A" ? "#2f5d50" : t === "B" ? "#b07a1c" : "#8c877c";
  return (
    <span className="inline-flex items-center gap-1">
      {score !== undefined && <span className="mono text-xs font-semibold w-6 text-right">{score}</span>}
      <span className="text-[10px] font-bold text-white rounded px-1.5 py-0.5 whitespace-nowrap shrink-0" style={{ background: bg }}>TIER {t}</span>
    </span>
  );
}

export function EmailBadge({ s, mx, conf }: { s: EmailStatus; mx?: boolean; conf?: number }) {
  const map = { valid: ["✓ verified", "#2f5d50"], risky: ["~ risky", "#a15c07"], invalid: ["✕ invalid", "#a3261d"], unverified: ["○ not enriched", "#8c877c"] } as const;
  const [txt, col] = map[s];
  return (
    <span className="inline-flex items-center gap-1">
      <span className="chip" style={{ color: col, borderColor: col + "55" }}>{txt}</span>
      {mx !== undefined && <span className="chip" style={{ color: mx ? "#2f5d50" : "#a3261d" }}>MX {mx ? "✓" : "✕"}</span>}
      {conf !== undefined && <span className="mono text-[10px] text-[var(--muted)]">{conf.toFixed(2)}</span>}
    </span>
  );
}

export function Cites({ c }: { c: Citation[] }) {
  if (!c?.length) return <span className="text-[var(--muted)] text-xs">no source</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {c.map((x, i) => {
        const internal = x.url.startsWith("intake://");
        let host = x.url;
        try { host = internal ? "intake" : new URL(x.url).hostname.replace(/^www\./, ""); } catch { /* keep */ }
        return internal ? (
          <span key={i} className="chip" title={x.snippet}>[{i + 1}] {host}</span>
        ) : (
          <a key={i} href={x.url} target="_blank" rel="noreferrer" className="chip hover:underline text-[var(--accent)]" title={`${x.title}\n${x.snippet}`}>
            [{i + 1}] {host}
          </a>
        );
      })}
    </span>
  );
}

export function Section({ title, kicker, children, right }: { title: string; kicker?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="mb-6">
      <div className="flex items-end justify-between mb-3 gap-4">
        <div>
          {kicker && <div className="label mb-1">{kicker}</div>}
          <h2 className="serif text-2xl leading-tight">{title}</h2>
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="card p-8 text-center text-sm text-[var(--muted)]">{children}</div>;
}

export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
