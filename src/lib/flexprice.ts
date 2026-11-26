// Flexprice adapter (server only). Usage-based billing for the GTM engine.
//
// - Every metered event is queued and shipped to Flexprice in batches
//   (POST /v1/events/bulk), retried with the same event_id + timestamp so
//   Flexprice de-duplicates.
// - setup() makes the account billable: customer (by external id), one metered
//   feature per GTM meter, and a prepaid credit wallet seeded with the grant.
// - The local balance is always the enforcement source, so the credit gate
//   decides instantly and keeps working if Flexprice is slow or keys are missing.
//   The Flexprice wallet balance is read back and shown next to it.
//
// No FLEXPRICE_API_KEY → mock mode: the same flow runs against an in-memory
// "wallet" and events are marked `local`.

import { getState, now } from "./store";
import type { UsageEvent } from "./types";
import { CREDIT_COST, METER_LABEL } from "./rates";

const KEY = () => process.env.FLEXPRICE_API_KEY || "";
const BASE = () =>
  (process.env.FLEXPRICE_API_URL ||
    ({ us: "https://us.api.flexprice.io/v1", india: "https://api.cloud.flexprice.io/v1", eu: "https://eu.api.flexprice.io/v1", canada: "https://canada.api.flexprice.io/v1" } as Record<string, string>)[
      (process.env.FLEXPRICE_REGION || "us").toLowerCase()
    ] ||
    "https://us.api.flexprice.io/v1").replace(/\/$/, "");
export const CUSTOMER_EXTERNAL_ID = () => process.env.FLEXPRICE_CUSTOMER_ID || "gtm-demo-org";

export interface GateEvent { at: string; event: UsageEvent["event"]; needed: number; balance: number }
export interface FlexStatus {
  mode: "live" | "mock";
  base: string;
  customerExternalId: string;
  customerId?: string;
  walletId?: string;
  walletBalance?: number;
  walletCurrency?: string;
  features: { event: string; name: string; id?: string; status: "ok" | "exists" | "failed" | "mock" }[];
  lastSyncAt?: string;
  queued: number;
  sent: number;
  failed: number;
  lastError?: string;
  log: { at: string; text: string; ok: boolean }[];
  gates: GateEvent[];
}

interface Pending { ev: UsageEvent; body: Record<string, unknown>; attempts: number }
interface S { status: FlexStatus; queue: Pending[]; timer?: ReturnType<typeof setTimeout>; flushing: boolean }

const g = globalThis as unknown as { __flex?: S };
function st(): S {
  if (!g.__flex) {
    g.__flex = {
      queue: [],
      flushing: false,
      status: { mode: KEY() ? "live" : "mock", base: BASE(), customerExternalId: CUSTOMER_EXTERNAL_ID(), features: [], queued: 0, sent: 0, failed: 0, log: [], gates: [] },
    };
  }
  g.__flex.status.mode = KEY() ? "live" : "mock";
  return g.__flex;
}

function log(text: string, ok = true) {
  const s = st().status;
  s.log.unshift({ at: now(), text, ok });
  s.log.length = Math.min(s.log.length, 40);
  if (!ok) s.lastError = text;
}

async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(`${BASE()}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "x-api-key": KEY() },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  let data: unknown = null;
  try { data = await res.json(); } catch { /* empty body */ }
  return { ok: res.ok, status: res.status, data: data as T };
}

/** Flexprice wants string property values. */
function stringProps(p: Record<string, unknown>) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null) out[k] = typeof v === "string" ? v : JSON.stringify(v);
  return out;
}

/** Queue one usage event for Flexprice (called by billing.meter). */
export function track(ev: UsageEvent, props: Record<string, unknown> = {}) {
  const s = st();
  if (s.status.mode === "mock") {
    ev.synced = "local";
    if (s.status.walletBalance !== undefined) s.status.walletBalance = +(s.status.walletBalance - ev.credits).toFixed(2);
    return;
  }
  ev.synced = "queued";
  s.queue.push({
    ev,
    attempts: 0,
    body: {
      event_name: ev.event,
      external_customer_id: CUSTOMER_EXTERNAL_ID(),
      event_id: ev.id,
      timestamp: ev.at,
      source: "gtm-engine",
      properties: stringProps({ quantity: ev.quantity, credits: ev.credits, lead_id: ev.leadId, ...props }),
    },
  });
  s.status.queued = s.queue.length;
  if (!s.timer) s.timer = setTimeout(() => { s.timer = undefined; void flush(); }, 600);
}

/** Ship queued events in one bulk request. Retries keep event_id + timestamp. */
export async function flush() {
  const s = st();
  if (s.flushing || !s.queue.length || s.status.mode === "mock") return;
  s.flushing = true;
  const batch = s.queue.splice(0, 500);
  try {
    const r = await call("POST", "/events/bulk", { events: batch.map((b) => b.body) });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
    for (const b of batch) b.ev.synced = "flexprice";
    s.status.sent += batch.length;
    s.status.lastSyncAt = now();
    log(`Sent ${batch.length} usage event${batch.length > 1 ? "s" : ""} to Flexprice`);
  } catch (e) {
    const retry = batch.filter((b) => ++b.attempts < 4);
    const dropped = batch.length - retry.length;
    for (const b of batch) if (b.attempts >= 4) b.ev.synced = "local";
    s.queue.unshift(...retry);
    s.status.failed += dropped;
    log(`Event ingest failed: ${(e as Error).message}${retry.length ? `, will retry ${retry.length}` : ""}`, false);
    if (retry.length && !s.timer) s.timer = setTimeout(() => { s.timer = undefined; void flush(); }, 2000 * (retry[0].attempts + 1));
  } finally {
    s.flushing = false;
    s.status.queued = s.queue.length;
    if (s.queue.length && !s.timer) s.timer = setTimeout(() => { s.timer = undefined; void flush(); }, 300);
  }
}

export function recordGate(event: UsageEvent["event"], needed: number, balance: number) {
  const s = st().status;
  s.gates.unshift({ at: now(), event, needed, balance });
  s.gates.length = Math.min(s.gates.length, 20);
}

type Wallet = { id: string; currency?: string; balance?: string; credit_balance?: string; real_time_credit_balance?: string; wallet_status?: string };

async function findWallet(customerId: string): Promise<Wallet | null> {
  for (const path of [`/customers/wallets?id=${encodeURIComponent(customerId)}&include_real_time_balance=true`, `/customers/${encodeURIComponent(customerId)}/wallets`]) {
    try {
      const r = await call<Wallet[] | { items?: Wallet[] }>("GET", path);
      if (!r.ok) continue;
      const list = Array.isArray(r.data) ? r.data : r.data?.items ?? [];
      const w = list.find((x) => x.wallet_status !== "closed") ?? list[0];
      if (w) return w;
    } catch { /* try next */ }
  }
  return null;
}

/** One-click account setup: customer, metered features, prepaid wallet. Idempotent. */
export async function setup(): Promise<FlexStatus> {
  const s = st();
  const app = getState();
  if (s.status.mode === "mock") {
    s.status.customerId = "mock_cust";
    s.status.walletId = "mock_wallet";
    s.status.walletBalance = app.credits.balance;
    s.status.walletCurrency = "credits";
    s.status.features = (Object.keys(CREDIT_COST) as UsageEvent["event"][]).map((e) => ({ event: e, name: METER_LABEL[e], status: "mock" }));
    s.status.lastSyncAt = now();
    log("Mock mode: created local customer, 5 meters and a prepaid wallet. Add FLEXPRICE_API_KEY to go live.");
    return s.status;
  }
  try {
    // 1. Customer
    const ext = CUSTOMER_EXTERNAL_ID();
    let c = await call<{ id: string }>("GET", `/customers/external/${encodeURIComponent(ext)}`);
    if (!c.ok) {
      c = await call<{ id: string }>("POST", "/customers", { external_id: ext, name: app.intake.name ? `${app.intake.name} (GTM Engine)` : "GTM Engine demo org", metadata: { source: "gtm-engine" } });
      if (!c.ok) throw new Error(`customer: HTTP ${c.status} ${JSON.stringify(c.data).slice(0, 160)}`);
      log(`Created Flexprice customer ${ext}`);
    } else log(`Found Flexprice customer ${ext}`);
    s.status.customerId = c.data.id;

    // 2. One metered feature per meter (SUM of quantity)
    s.status.features = [];
    for (const e of Object.keys(CREDIT_COST) as UsageEvent["event"][]) {
      const r = await call<{ id?: string }>("POST", "/features", {
        name: METER_LABEL[e],
        type: "metered",
        lookup_key: `gtm_${e}`,
        description: `GTM Engine meter: ${METER_LABEL[e]} (${CREDIT_COST[e]} credits each)`,
        meter: { name: `${METER_LABEL[e]} meter`, event_name: e, aggregation: { type: "SUM", field: "quantity" }, reset_usage: "BILLING_PERIOD" },
      });
      s.status.features.push({ event: e, name: METER_LABEL[e], id: r.data?.id, status: r.ok ? "ok" : r.status === 409 || r.status === 400 ? "exists" : "failed" });
    }
    log(`Meters: ${s.status.features.map((f) => `${f.name} ${f.status}`).join(", ")}`, !s.status.features.some((f) => f.status === "failed"));

    // 3. Prepaid wallet, seeded with the current grant
    let w = await findWallet(c.data.id);
    if (!w) {
      const r = await call<Wallet>("POST", "/wallets", { customer_id: c.data.id, name: "GTM credits", currency: "usd", wallet_type: "PRE_PAID", conversion_rate: "1", metadata: { source: "gtm-engine" } });
      if (!r.ok) throw new Error(`wallet: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
      w = r.data;
      await call("POST", `/wallets/${w.id}/top-up`, { credits_to_add: String(app.credits.granted), transaction_reason: "FREE_CREDIT_GRANT", description: "Initial GTM Engine grant", idempotency_key: `grant-${ext}` });
      log(`Created prepaid wallet with ${app.credits.granted} credits`);
    } else log(`Found wallet ${w.id}`);
    s.status.walletId = w.id;
    await syncWallet();
  } catch (e) {
    log(`Setup failed: ${(e as Error).message}`, false);
  }
  return s.status;
}

/** Read the real-time wallet balance back from Flexprice. */
export async function syncWallet(): Promise<FlexStatus> {
  const s = st();
  if (s.status.mode === "mock" || !s.status.walletId) return s.status;
  try {
    const r = await call<{ real_time_credit_balance?: string; credit_balance?: string; real_time_balance?: string; currency?: string }>("GET", `/wallets/${s.status.walletId}/balance/real-time`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const v = Number(r.data.real_time_credit_balance ?? r.data.credit_balance ?? r.data.real_time_balance);
    if (Number.isFinite(v)) s.status.walletBalance = v;
    s.status.walletCurrency = r.data.currency;
    s.status.lastSyncAt = now();
    // Optional: let Flexprice be the authority for the gate once prices are attached.
    if (process.env.FLEXPRICE_WALLET_AUTHORITATIVE === "true" && Number.isFinite(v)) getState().credits.balance = v;
  } catch (e) {
    log(`Wallet sync failed: ${(e as Error).message}`, false);
  }
  return s.status;
}

/** Mirror a local top-up onto the Flexprice wallet. */
export async function topUpWallet(credits: number) {
  const s = st();
  if (s.status.mode === "mock") {
    s.status.walletBalance = (s.status.walletBalance ?? 0) + credits;
    log(`Mock top-up: +${credits} credits`);
    return;
  }
  if (!s.status.walletId) return log("Top-up recorded locally; run Flexprice setup to create the wallet", false);
  try {
    const r = await call("POST", `/wallets/${s.status.walletId}/top-up`, { credits_to_add: String(credits), transaction_reason: "PURCHASED_CREDIT_DIRECT", description: "GTM Engine top-up", idempotency_key: `topup-${Date.now()}` });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    log(`Topped up Flexprice wallet by ${credits} credits`);
    await syncWallet();
  } catch (e) {
    log(`Top-up failed: ${(e as Error).message}`, false);
  }
}

export function flexStatus(): FlexStatus {
  const s = st();
  return { ...s.status, base: BASE(), customerExternalId: CUSTOMER_EXTERNAL_ID(), queued: s.queue.length };
}
