import { getState, uid, now, think, audit } from "./store";
import type { UsageEvent } from "./types";
import { CREDIT_COST, CREDIT_USD } from "./rates";
import { track, recordGate, topUpWallet } from "./flexprice";

// Usage-based metering + credit enforcement (Flexprice bonus).
// Every billable operation calls meter(). The event is debited from the local
// balance at once (so the gate decides instantly) and queued for Flexprice's
// bulk ingest when FLEXPRICE_API_KEY is set (see flexprice.ts).

export { CREDIT_COST };

export class CreditError extends Error {
  constructor(public needed: number, public balance: number) {
    super(`Insufficient credits: need ${needed}, balance ${balance}`);
  }
}

/** Throws CreditError if the org can't afford `quantity` of `event`. Call BEFORE the costly work. */
export function requireCredits(event: UsageEvent["event"], quantity = 1) {
  const s = getState();
  const needed = CREDIT_COST[event] * quantity;
  if (s.credits.balance - needed < 0) {
    think("Security", "billing", `Credit gate: blocked ${event} x${quantity} (needs ${needed}, balance ${s.credits.balance.toFixed(1)}).`);
    recordGate(event, needed, s.credits.balance);
    audit("system", "Flexprice gate", "credit_gate_blocked", event, `needed ${needed} cr, balance ${s.credits.balance.toFixed(1)} cr`);
    throw new CreditError(needed, s.credits.balance);
  }
}

export function meter(event: UsageEvent["event"], quantity = 1, props: Record<string, unknown> = {}, leadId?: string) {
  const s = getState();
  const credits = CREDIT_COST[event] * quantity;
  s.credits.balance = Math.max(0, +(s.credits.balance - credits).toFixed(2));
  const ev: UsageEvent = {
    id: uid("use"),
    at: now(),
    event,
    quantity,
    credits,
    usd: +(credits * CREDIT_USD).toFixed(4),
    leadId,
    synced: "local",
  };
  s.usage.unshift(ev);
  if (s.usage.length > 1000) s.usage.length = 1000;
  track(ev, props);
  return ev;
}

export function topUp(amount: number) {
  const s = getState();
  s.credits.balance += amount;
  s.credits.granted += amount;
  void topUpWallet(amount);
}

/** Per-lead cost allocation for the billing ledger (credits). */
export function ledgerByLead() {
  const s = getState();
  const map = new Map<string, number>();
  for (const u of s.usage) if (u.leadId) map.set(u.leadId, (map.get(u.leadId) ?? 0) + u.credits);
  return map;
}

/** Ledger rows: one per lead, split by meter, in credits and USD. */
export function ledgerRows() {
  const s = getState();
  const rows = new Map<string, { leadId: string; byEvent: Partial<Record<UsageEvent["event"], number>>; credits: number; usd: number }>();
  for (const u of s.usage) {
    if (!u.leadId) continue;
    const r = rows.get(u.leadId) ?? { leadId: u.leadId, byEvent: {}, credits: 0, usd: 0 };
    r.byEvent[u.event] = (r.byEvent[u.event] ?? 0) + u.credits;
    r.credits += u.credits;
    r.usd += u.credits * CREDIT_USD;
    rows.set(u.leadId, r);
  }
  return [...rows.values()].sort((a, b) => b.credits - a.credits);
}
