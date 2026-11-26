// Static (hosted) build: no server, so /api/* calls are answered in the browser
// from the same cached-mode functions the server uses when Neo4j is off.
import { computeWhyNow, logConversation, updateRelationship, addMemory, runLens, saveView, resetDemo } from "./neo4j";
import { organizerTick, organizerAct } from "./organizer";

const json = (x: unknown) => new Response(JSON.stringify(x), { headers: { "Content-Type": "application/json" } });

async function handle(path: string, method: string, body: Record<string, unknown>): Promise<Response> {
  if (path === "/api/whynow/organizer") {
    return json(method === "GET" ? await organizerTick() : await organizerAct(body.action as never, typeof body.id === "string" ? body.id : undefined));
  }
  if (path === "/api/whynow") {
    if (method === "GET") return json(await computeWhyNow());
    const a = body.action;
    if (a === "lens") return json(await runLens(String(body.q ?? "").slice(0, 200)));
    if (a === "save_view") { await saveView({ id: `view_you_${Date.now().toString(36)}`, name: String(body.name), q: String(body.q), by: "you" }); return json({ ok: true }); }
    if (a === "reset") return json(await resetDemo());
    if (a === "remember") return json(await addMemory(String(body.nodeId), String(body.text).slice(0, 500)));
    if (a === "log") return json(await logConversation(String(body.personId), String(body.note ?? ""), body.sentiment as never));
    if (a === "brief") return json(await updateRelationship(String(body.personId), { userScore: body.userScore as number | undefined, feeling: body.feeling as never, brief: body.brief as string | undefined }));
  }
  // Events and other write endpoints: nothing to store in the hosted demo.
  return json({ ok: true, static: true });
}

let installed = false;
export function installStaticApi() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, location.href).pathname.replace(/^.*?(\/api\/)/, "/api/");
    if (!path.startsWith("/api/")) return real(input, init);
    let body: Record<string, unknown> = {};
    try { body = init?.body ? JSON.parse(String(init.body)) : {}; } catch { /* empty */ }
    return handle(path, (init?.method ?? "GET").toUpperCase(), body);
  };
}
