// Bridge from the crew to the core GTM pipeline (src/lib/pipeline.ts), over the app's command bus:
// GET /api/state for leads, drafts and companies; POST /api/action {type, payload} to act.
// Outreach and Pipeline agents use this when it's reachable. In the hosted static demo there is no
// backend, so they fall back to local drafts and a browser-only pipeline, and say so.
// Nothing here sends on its own: "send" only dispatches drafts the user already approved.

export type CoreStage = "Matched" | "Contacted" | "Replied" | "Meeting Booked" | "Closed Won" | "Closed Lost";
export const CORE_STAGES: CoreStage[] = ["Matched", "Contacted", "Replied", "Meeting Booked", "Closed Won", "Closed Lost"];
export interface CoreDraft {
  id: string; leadId: string; personId: string; companyId: string; step: number; dayOffset: number; channel: string;
  subject?: string; body: string; status: "pending_review" | "approved" | "rejected" | "sent"; reviewerNotes: string[];
  kind?: "warm_intro" | "cold"; introVia?: { personId: string; name: string; bridge: string; path: string[] }; sentAt?: string;
}
export interface CoreLead { id: string; personId: string; companyId: string; stage: CoreStage; owner: string; history: { stage: CoreStage; at: string; actor: string; actorName: string; note?: string }[] }
export interface Core {
  leads: CoreLead[]; outreach: CoreDraft[];
  companies: { id: string; name: string; domain: string }[];
  people: { id: string; name: string; title: string; companyId: string }[];
  busy?: string | null;
}

export async function loadCore(): Promise<Core | null> {
  if (process.env.NEXT_PUBLIC_STATIC) return null;
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (!r.ok) return null;
    const s = await r.json();
    return Array.isArray(s?.leads) && Array.isArray(s?.outreach) && Array.isArray(s?.companies) ? (s as Core) : null;
  } catch { return null; }
}

export async function coreAction(type: "decide" | "send" | "moveLead", payload: Record<string, unknown>): Promise<string | null> {
  try {
    const r = await fetch("/api/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, payload }) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? null : (j.error ?? `error ${r.status}`);
  } catch (e) { return (e as Error).message; }
}

const norm = (s: string) => s.toLowerCase().replace(/^www\./, "").replace(/[^a-z0-9]/g, "");
/** Map a graph company (by domain, then name) to its core pipeline lead, if it has one. */
export function coreLeadFor(core: Core, company: { name: string; domain?: unknown }): CoreLead | undefined {
  const d = typeof company.domain === "string" ? norm(company.domain) : "";
  const c = core.companies.find((x) => (d && norm(x.domain) === d) || norm(x.name) === norm(company.name));
  return c ? core.leads.find((l) => l.companyId === c.id) : undefined;
}
export const companyName = (core: Core, l: CoreLead) => core.companies.find((c) => c.id === l.companyId)?.name ?? l.companyId;
export const personName = (core: Core, id: string) => core.people.find((p) => p.id === id)?.name ?? "them";
export const daysSince = (iso?: string) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 864e5) : 0);
