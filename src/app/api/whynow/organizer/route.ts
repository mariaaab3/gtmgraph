import { NextResponse } from "next/server";
import { organizerTick, organizerAct } from "@/lib/whynow/organizer";

export const dynamic = "force-dynamic";

// GET  /api/whynow/organizer                       → advance the organizer agent and return its state
// POST /api/whynow/organizer { action, id? }        → approve | dismiss a proposal, pause | resume | reset the agent
export async function GET() {
  return NextResponse.json(await organizerTick());
}
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  if (!["approve", "dismiss", "pause", "resume", "reset"].includes(b.action)) return NextResponse.json({ error: "unknown action" }, { status: 400 });
  return NextResponse.json(await organizerAct(b.action, typeof b.id === "string" ? b.id : undefined));
}
