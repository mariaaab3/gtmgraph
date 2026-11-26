import { NextResponse } from "next/server";
import { getState, save, resetState, audit } from "@/lib/store";
import * as P from "@/lib/pipeline";
import { topUp } from "@/lib/billing";
import { resolveHuman } from "@/lib/agents";
import { intakeChat } from "@/lib/intake";
import { adjustExpansion } from "@/lib/icp";
import type { Stage } from "@/lib/types";

export const dynamic = "force-dynamic";

// Single command endpoint. Long-running steps are started in the background
// (the UI polls /api/state and streams the Agent Thinking feed meanwhile).
export async function POST(req: Request) {
  const { type, payload = {} } = await req.json();
  const s = getState();
  const bg = (name: string, fn: () => Promise<void> | void) => {
    if (s.busy) throw new Error(`Busy: ${s.busy}`);
    void P.runTask(name, fn).catch(() => {});
  };
  try {
    switch (type) {
      case "reset": resetState(); break;
      case "updateIntake": s.intake = { ...s.intake, ...payload }; break;
      case "chat": await intakeChat(payload.message); break;
      case "runICP": bg("Inferring ICP", P.runICP); break;
      case "approveICP":
        P.approveICP(payload.edits);
        bg("Discovery → graph → enrichment → drafting", P.runPostApproval);
        break;
      case "setExpansion": P.setExpansion(payload.id, payload.status); break;
      case "adjustExpansion":
        if (adjustExpansion(payload.id, payload.edits ?? {})) P.setExpansion(payload.id, "accepted");
        break;
      case "rerunDiscovery": bg("Discovery → graph → enrichment → drafting", P.runPostApproval); break;
      case "enrich": bg("Enriching contacts", async () => { await P.runEnrichment(["A", "B"]); await P.generateOutreach(); }); break;
      case "decide": P.decideDraft(payload.id, payload.decision, payload.edits); break;
      case "approveAllClean":
        for (const d of s.outreach.filter((o) => o.status === "pending_review" && o.step === 1 && !o.reviewerNotes.some((n) => n.startsWith("⛔") || n.startsWith("⚠"))))
          P.decideDraft(d.id, "approved");
        break;
      case "send": bg("Dispatching approved outreach", P.sendApproved); break;
      case "simulate": P.simulateEngagement(); break;
      case "refreshSignals": bg("Ingesting fresh signals", P.refreshSignals); break;
      case "moveLead": P.moveLead(payload.id, payload.stage as Stage, "rep", payload.rep ?? "Rep (Maria)", payload.note ?? "Manual move on Kanban"); break;
      case "topUp": topUp(Number(payload.amount ?? 200)); audit("rep", "Admin", "Credits topped up", String(payload.amount ?? 200)); break;
      case "setCredits": s.credits.balance = Number(payload.balance); break;
      case "humanDecision":
        if (payload.decisionId.startsWith("icp_") && payload.status === "approved") {
          P.approveICP();
          bg("Discovery → graph → enrichment → drafting", P.runPostApproval);
        } else resolveHuman(payload.decisionId, payload.status);
        break;
      default: return NextResponse.json({ error: `unknown action ${type}` }, { status: 400 });
    }
    save();
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
