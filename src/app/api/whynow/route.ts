import { NextResponse } from "next/server";
import { computeWhyNow, seedCypherScript, logConversation, updateRelationship, addMemory, runLens, saveView, resetDemo } from "@/lib/whynow/neo4j";

export const dynamic = "force-dynamic";

// GET /api/whynow                 → ranked why-now leads + graph (Neo4j live, or cached fallback)
// GET /api/whynow?format=cypher   → the seed as a Cypher script for Neo4j Browser / Aura
export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.get("format") === "cypher") {
    return new NextResponse(seedCypherScript(), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  return NextResponse.json(await computeWhyNow());
}

// POST /api/whynow
//   { action: "log", personId, note, sentiment }            → log a conversation (also becomes a memory)
//   { action: "brief", personId, userScore?, feeling?, brief? } → brief the AI on a relationship
//   { action: "remember", nodeId, text }                    → add a memory to any node
//   { action: "lens", q }                                   → assemble a view of the main model for a question
//   { action: "save_view", name, q }                        → save a lens as a named view
//   { action: "reset" }                                     → back to the demo's starting state
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  if (b.action === "lens") {
    if (typeof b.q !== "string" || !b.q.trim()) return NextResponse.json({ error: "q required" }, { status: 400 });
    return NextResponse.json(await runLens(b.q.slice(0, 200)));
  }
  if (b.action === "save_view") {
    if (typeof b.q !== "string" || typeof b.name !== "string") return NextResponse.json({ error: "name and q required" }, { status: 400 });
    await saveView({ id: `view_you_${Date.now().toString(36)}`, name: b.name.slice(0, 80), q: b.q.slice(0, 200), by: "you" });
    return NextResponse.json({ ok: true });
  }
  if (b.action === "reset") return NextResponse.json(await resetDemo());
  if (b.action === "remember") {
    if (typeof b.nodeId !== "string" || typeof b.text !== "string" || !b.text.trim()) return NextResponse.json({ error: "nodeId and text required" }, { status: 400 });
    return NextResponse.json(await addMemory(b.nodeId, b.text.slice(0, 500)));
  }
  if (typeof b.personId !== "string") return NextResponse.json({ error: "personId required" }, { status: 400 });
  if (b.action === "log") {
    if (!["great", "good", "meh", "bad"].includes(b.sentiment)) return NextResponse.json({ error: "sentiment must be great|good|meh|bad" }, { status: 400 });
    return NextResponse.json(await logConversation(b.personId, String(b.note ?? "").slice(0, 500), b.sentiment));
  }
  if (b.action === "brief") {
    const userScore = typeof b.userScore === "number" ? Math.max(0, Math.min(1, b.userScore)) : undefined;
    const feeling = ["close", "friendly", "owe_them", "cold", "avoid"].includes(b.feeling) ? b.feeling : undefined;
    return NextResponse.json(await updateRelationship(b.personId, { userScore, feeling, brief: typeof b.brief === "string" ? b.brief.slice(0, 2000) : undefined }));
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
