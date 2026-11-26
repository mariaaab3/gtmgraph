import { NextResponse } from "next/server";
import { getState, save } from "@/lib/store";
import { say } from "@/lib/agents";
import { ledgerRows } from "@/lib/billing";
import * as flex from "@/lib/flexprice";
import * as band from "@/lib/band";

export const dynamic = "force-dynamic";

// Band + Flexprice bonus status (keys never leave the server; only masked).
// GET  /api/bonus                         → { flex, band, roster, ledger }
// POST /api/bonus { action }              → flexSetup | flexSync | flexFlush | bandSetup | bandPing
function payload() {
  return { flex: flex.flexStatus(), band: band.bandStatus(), roster: band.ROSTER, ledger: ledgerRows() };
}

let lastWalletSync = 0;
export async function GET() {
  band.pullGraphAgents((from, to, text) => say(from, to, text));
  void flex.flush();
  if (Date.now() - lastWalletSync > 15000) { lastWalletSync = Date.now(); void flex.syncWallet(); }
  return NextResponse.json(payload());
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  switch (b.action) {
    case "flexSetup": await flex.setup(); break;
    case "flexSync": await flex.syncWallet(); break;
    case "flexFlush": await flex.flush(); break;
    case "bandSetup": await band.setup(); break;
    case "bandPing":
      say("Planner", ["Builder", "Reviewer", "Security"], "@Builder @Reviewer @Security roll call: confirm you can see this room. Telemetry check from the GTM Engine.");
      break;
    default:
      return NextResponse.json({ error: "unknown action" }, { status: 400 });
  }
  save();
  void getState();
  return NextResponse.json(payload());
}
