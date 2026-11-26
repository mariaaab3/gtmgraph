"use client";
import { useCallback, useEffect, useState } from "react";
import type { AppState } from "@/lib/types";
import type { FlexStatus } from "@/lib/flexprice";
import type { BandStatus, AgentProfile } from "@/lib/band";
import { CREDIT_COST, GATED_EVENTS } from "@/lib/rates";

export interface LedgerRow { leadId: string; byEvent: Record<string, number>; credits: number; usd: number }
export interface Bonus { flex: FlexStatus; band: BandStatus; roster: AgentProfile[]; ledger: LedgerRow[] }

/** Polls the Band + Flexprice status route. */
export function useBonus(ms = 2500) {
  const [b, setB] = useState<Bonus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try { const r = await fetch("/api/bonus", { cache: "no-store" }); if (r.ok) setB(await r.json()); } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    let alive = true;
    let t: ReturnType<typeof setTimeout>;
    const loop = async () => { await refresh(); if (alive) t = setTimeout(loop, ms); };
    loop();
    return () => { alive = false; clearTimeout(t); };
  }, [refresh, ms]);
  const post = useCallback(async (action: string) => {
    setBusy(action);
    try { const r = await fetch("/api/bonus", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }); if (r.ok) setB(await r.json()); }
    finally { setBusy(null); }
  }, []);
  return { b, post, busy, refresh };
}

/** Header credit meter: balance bar, gate state, Flexprice sync state. Click → Usage & credits. */
export function CreditMeter({ s, go }: { s: AppState; go?: (tab: string) => void }) {
  const { balance, granted, gatedThreshold } = s.credits;
  const pct = Math.max(0, Math.min(100, granted ? (balance / granted) * 100 : 0));
  const blocked = GATED_EVENTS.filter((e) => balance < CREDIT_COST[e]);
  const low = blocked.length > 0 || balance <= gatedThreshold;
  const live = s.mode.billing === "flexprice";
  const queued = s.usage.filter((u) => u.synced === "queued").length;
  const color = blocked.length ? "var(--bad)" : low ? "var(--warn)" : "var(--accent)";
  const leadsEnriched = s.usage.filter((u) => u.event === "lead_enriched").reduce((a, u) => a + u.quantity, 0);
  const tip = [
    `${balance.toFixed(1)} of ${granted} credits left`,
    `${leadsEnriched} leads enriched (${CREDIT_COST.lead_enriched} cr each)`,
    blocked.length ? `GATED: ${blocked.join(", ")}` : "All pipelines open",
    live ? `Metered to Flexprice${queued ? ` (${queued} queued)` : ""}` : "Local ledger (add FLEXPRICE_API_KEY to meter to Flexprice)",
  ].join("\n");
  return (
    <button onClick={() => go?.("billing")} title={tip} className={`ml-auto chip mono flex items-center gap-2 ${blocked.length ? "border-[var(--bad)]" : ""}`} style={{ paddingTop: 4, paddingBottom: 4 }}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: live ? "var(--accent)" : "#9a958a" }} />
      <span>⛁ {balance.toFixed(1)}</span>
      <span className="w-20 h-1.5 rounded bg-[#ece8df] overflow-hidden inline-block"><span className="block h-full transition-all" style={{ width: `${pct}%`, background: color }} /></span>
      <span className="text-[var(--muted)]">{live ? "Flexprice" : "credits"}</span>
      {blocked.length > 0 && <span className="text-[var(--bad)] font-semibold">⛔ enrichment gated</span>}
    </button>
  );
}

export default CreditMeter;
