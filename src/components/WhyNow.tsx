"use client";
// Why-now stage. One main model (Neo4j), many views on demand:
//   overview  - the whole model as four stacked layers
//   world     - one lead's own world (its people, money, proof and your way in)
//   lens      - a view assembled for a question, laid out as a target
// A guided tour walks Maya's story; the organizer agent works alongside.
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeCached, money, type WhyNowLead, type WhyNowResult, type WNGraph, type WNLink, type WNNode, type Relationship } from "@/lib/whynow/engine";
import { keyScore, type LensResult, type Memory } from "@/lib/whynow/memory";
import type { OrganizerState, Proposal } from "@/lib/whynow/organizer";
import type { Highlight, Callout, CameraGoal, Rel } from "./WhyNowGraph3D";
import { WN_COLORS, LAYERS, CLUSTERS, layerOf, ALL_LAYERS_ON, warmColor, type LayerId } from "./whynowColors";
import { clusterView } from "./whynowClusters";
import { useMovable } from "./movable";
import { BotsPanel } from "./BotsPanel";
import { CrewChat } from "./CrewChat";
import { specialistTake, type CrewAction } from "@/lib/whynow/crew";
import { provStats, nodeProv } from "@/lib/whynow/provenance";
import { realGraph, REAL, REAL_YOU } from "@/lib/whynow/realdata";
import { SavedGallery, SOURCE_COLORS, snapshot, loadSaved, storeSaved, combineLayout, type SavedGraph } from "./SavedGraphs";
import { targetLayout, eventTarget, SLICES, EVENT_SLICES, type SliceId } from "./whynowTarget";
import { planView, timelinePositions, type ViewSpec } from "@/lib/whynow/viewAgent";
import { HWBAY4, HWBAY4_ORGS, HWBAY4_HOSTS, SAMPLE_GUEST_LIST, DEFAULT_GOALS, parseGuestList, rankAttendees, eventGraph, type Ranked } from "@/lib/whynow/events";

const BevyGraph = dynamic(() => import("./BevyGraph"), { ssr: false });
const Graph3D = dynamic(() => import("./WhyNowGraph3D"), {
  ssr: false,
  loading: () => <div className="absolute inset-0 grid place-items-center text-xs text-white/50">Loading 3D graph…</div>,
});

const EMPTY: Highlight = { pathNodes: new Set(), pathLinks: new Set(), shownNodes: new Set(), shownLinks: new Set(), focus: null };
const HOP_MS = 1300;
const DEFAULT_ORDER: LayerId[] = ["world", "capital", "market", "people"]; // bottom → top
const glass = "rounded-2xl border border-white/10 bg-[#0b0e17]/75 backdrop-blur-md text-[#e9edf5] shadow-[0_8px_40px_rgba(0,0,0,0.45)]";
const confTone = (c: number) => (c >= 0.85 ? "#ffd166" : c >= 0.75 ? "#ffb347" : "#ff7a59");
const LENS_EXAMPLES = ["who can intro me to a healthcare CFO", "what changed in the last 60 days", "who should I meet at the hackathon", "who funds my customers"];
const FEELINGS = [["close", "Close"], ["friendly", "Friendly"], ["owe_them", "I owe them"], ["cold", "Gone cold"], ["avoid", "Avoid"]] as const;
const SENTIMENTS = [["great", "Great", "#4fd18b"], ["good", "Good", "#9be7b8"], ["meh", "Meh", "#9fb2d6"], ["bad", "Bad", "#ff7a59"]] as const;

type Scene = { kind: "real" } | { kind: "combined"; sources: SavedGraph[] } | { kind: "overview" } | { kind: "world"; id: string } | { kind: "lens"; lens: LensResult; name: string } | { kind: "event" } | { kind: "timeline"; days: number };
const MARIA_PRODUCT = { name: "GTM Engine", pitch: "It tells you who to talk to and why now, from a live Neo4j graph." };
interface TourStep { key: string; title: string; body: string; scene: "overview" | "world" | "lens"; spotlight?: LayerId[]; beacons?: string[]; callout?: Callout | null; camera?: CameraGoal | null; warm?: boolean; inspect?: string | null; lensQ?: string; glow?: "lens" | "organizer" | "saved"; groups?: LayerId[]; save?: boolean }

const linkBetween = (g: WNGraph, a: string, b: string) => g.links.find((l) => (l.source === a && l.target === b) || (l.source === b && l.target === a));
const firstName = (s: string) => s.split(" ")[0];

/** A lead's own world: its people, signals, money, the investor link to your customers, and your way in. */
function worldGraph(res: WhyNowResult, lead: WhyNowLead): WNGraph {
  const ids = new Set<string>([lead.prospectId, res.product.id, res.you.id, lead.round.id, lead.investor.id, ...lead.shared.map((s) => s.id)]);
  const L = res.graph.links;
  for (const l of L) {
    if (l.target === lead.prospectId && (l.type === "WORKS_AT" || l.type === "SITS_ON_BOARD")) ids.add(l.source);
    if (l.source === lead.prospectId && (l.type === "HAS_SIGNAL" || l.type === "USES")) ids.add(l.target);
    if (l.target === lead.round.id && (l.type === "LED" || l.type === "PARTICIPATED_IN")) ids.add(l.source);
    if (lead.shared.some((s) => s.id === l.source) && l.type === "ACHIEVED") ids.add(l.target);
    if (lead.shared.some((s) => s.id === l.target) && l.type === "WORKS_AT") ids.add(l.source);
  }
  if (lead.partner) ids.add(lead.partner.id);
  for (const id of res.warm[lead.prospectId]?.nodeIds ?? []) ids.add(id);
  return { nodes: res.graph.nodes.filter((n) => ids.has(n.id)), links: L.filter((l) => ids.has(l.source) && ids.has(l.target)) };
}

export function WhyNowView({ fullscreen = false, initial }: { fullscreen?: boolean; initial?: { lead?: string; inspect?: string; order?: LayerId[]; color?: "type" | "cluster"; step?: number; tour?: boolean; q?: string; event?: string; engine?: string; stacked?: boolean; groups?: LayerId[] } }) {
  const [res, setRes] = useState<WhyNowResult | null>(null);
  const [org, setOrg] = useState<OrganizerState | null>(null);
  const [scene, setScene] = useState<Scene>({ kind: "overview" });
  const [tour, setTour] = useState<number | null>(initial?.tour === false || initial?.lead || initial?.q ? null : initial?.step ?? 0);
  const [inspect, setInspect] = useState<string | null>(initial?.inspect ?? null);
  const [hop, setHop] = useState(0);
  const [showWarm, setShowWarm] = useState(false);
  const [visible, setVisible] = useState<Record<LayerId, boolean>>(initial?.groups?.length ? { world: false, capital: false, market: false, people: false, ...Object.fromEntries(initial.groups.map((g) => [g, true])) } : ALL_LAYERS_ON);
  const [order, setOrder] = useState<LayerId[]>(initial?.order ?? DEFAULT_ORDER);
  const [spread, setSpread] = useState(1);
  const [colorMode, setColorMode] = useState<"type" | "cluster">(initial?.color ?? "cluster");
  const [layersOpen, setLayersOpen] = useState(false);
  const [stacked, setStacked] = useState(initial?.stacked ?? false);
  const [cypher, setCypher] = useState<string | null>(null);
  const [pulse, setPulse] = useState<{ id: string; good: boolean; n: number } | null>(null);
  const [flash, setFlash] = useState<Callout | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [camera, setCamera] = useState<CameraGoal | null>(null);
  const [lensQ, setLensQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [spec, setSpec] = useState<ViewSpec | null>(null);
  const [saved, setSaved] = useState<SavedGraph[]>([]);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const mv = useMovable(["right"]); // the keepers panel starts as a small tab; one click opens it
  const [botsOpen, setBotsOpen] = useState(false);
  const [crewOpen, setCrewOpen] = useState(false);
  const [searchQ, setSearchQ] = useState<string | null>(null);
  const [provOpen, setProvOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [realPick, setRealPick] = useState<string | null>(null);
  const [crewSeed, setCrewSeed] = useState<{ q: string; n: number } | null>(null);
  const take = useMemo(() => (searchQ && res ? specialistTake(searchQ, res) : null), [searchQ, res]);
  const askCrew = (q: string) => { setTour(null); setCrewOpen(true); setCrewSeed((c) => ({ q, n: (c?.n ?? 0) + 1 })); };
  const pendingSave = useRef<{ q: string; layout: string; why: string } | null>(null);
  useEffect(() => { setSaved(loadSaved()); }, []);
  // H hides or shows every panel, so the graph is never stuck behind a card.
  useEffect(() => {
    const ids = ["left", "right", "crew", "spec", "tour", "why", "impact"];
    const k = (e: KeyboardEvent) => { const t = e.target as HTMLElement; if (e.key.toLowerCase() !== "h" || e.metaKey || e.ctrlKey || t.closest("input,textarea")) return; mv.setMin(ids, !ids.some((id) => mv.isMin(id))); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [mv]);
  const keep = useCallback((g: SavedGraph) => setSaved((l) => { const next = [g, ...l.filter((x) => x.request !== g.request)]; storeSaved(next); return next; }), []);
  const [specOpen, setSpecOpen] = useState(false);
  const [spot, setSpot] = useState<LayerId[] | null>(null);
  const [guestText, setGuestText] = useState("");
  const [met, setMet] = useState<Record<string, string>>({});
  const [planned, setPlanned] = useState<Record<string, boolean>>({});
  const [calendar, setCalendar] = useState<string[] | null>(null);
  const ranked: Ranked[] = useMemo(() => rankAttendees(parseGuestList(guestText), DEFAULT_GOALS, MARIA_PRODUCT, Object.entries(met).filter(([, s]) => s === "great" || s === "good").map(([id]) => parseGuestList(guestText).find((a) => a.id === id)?.name ?? "")), [guestText, met]);
  const flashT = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const say = useCallback((c: Callout | null, ms = 6000) => { clearTimeout(flashT.current); setFlash(c); if (c) flashT.current = setTimeout(() => setFlash(null), ms); }, []);
  const note = useCallback((t: string) => { setToast(t); setTimeout(() => setToast((x) => (x === t ? null : x)), 7000); }, []);

  const load = useCallback(async () => {
    try { const j: WhyNowResult = await (await fetch("/api/whynow", { cache: "no-store" })).json(); setRes(j); return j; }
    catch { const j = computeCached("API unreachable: computed in the browser from the bundled seed"); setRes(j); return j; }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // The organizer keeps working while the stage is open.
  useEffect(() => {
    let alive = true;
    const poll = async () => { try { const j = await (await fetch("/api/whynow/organizer", { cache: "no-store" })).json(); if (alive) setOrg(j); } catch { /* agent offline: panel shows last state */ } };
    void poll();
    const t = setInterval(poll, 2500);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const runLens = useCallback(async (q: string, name?: string) => {
    if (!q.trim()) return;
    setBusy(true);
    try {
      const lens: LensResult = await (await fetch("/api/whynow", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "lens", q }) })).json();
      setInspect(null); setScene({ kind: "lens", lens, name: name ?? q }); setLensQ(q);
    } finally { setBusy(false); }
  }, []);

  // Deep links from /stage.
  const booted = useRef(false);
  useEffect(() => {
    if (!res || booted.current) return;
    booted.current = true;
    if (initial?.lead) setScene({ kind: "world", id: initial.lead });
    if (initial?.q) void runLens(initial.q);
    if (initial?.event) { setTour(null); setScene({ kind: "event" }); setCalendar([HWBAY4.name]); if (initial.event === "sample") setGuestText(SAMPLE_GUEST_LIST); }
  }, [res, initial, runLens]);

  const top = res?.leads[0] ?? null;
  const lead = scene.kind === "world" ? res?.leads.find((l) => l.prospectId === scene.id) ?? null : null;
  const nodeById = useMemo(() => new Map((res?.graph.nodes ?? []).map((n) => [n.id, n])), [res]);
  const relById = useMemo(() => new Map((res?.relationships ?? []).map((r) => [r.personId, r])), [res]);
  const name = useCallback((id: string) => nodeById.get(id)?.name ?? id, [nodeById]);

  // ---- Tour: Maya's story, beat by beat -------------------------------------------------
  const steps: TourStep[] = useMemo(() => {
    if (!res || !top) return [];
    const warm = res.warm[top.prospectId];
    const bridge = warm?.nodeIds.slice(1).filter((id) => relById.has(id)).sort((a, b) => relById.get(a)!.warmth - relById.get(b)!.warmth)[0] ?? warm?.nodeIds[1];
    const cust = top.shared[0];
    return [
      { key: "start", scene: "overview", title: `Meet ${res.product.founder}. She founded ${res.product.name}.`, body: "This is her whole market in one model: her customers, who funds them, companies she could sell to, and people she knows. The glowing beacon is today's best lead.", beacons: [top.prospectId],
        callout: { nodeId: top.prospectId, title: `Start here: ${top.prospectName}`, body: `Raised ${money(top.round.amountUsd)} ${top.round.stage} ${top.daysAgo} days ago. Why-now score ${top.score}.` } },
      { key: "customers", scene: "overview", spotlight: ["world"], title: "First, her proof: customers who already pay", body: "The green cluster is Ledgerline's customers and what they achieved. That proof is what makes a warm intro land.", beacons: top.shared.map((s) => s.id),
        callout: cust ? { nodeId: cust.id, title: cust.name, body: cust.outcome ? `${cust.outcome[0].toUpperCase()}${cust.outcome.slice(1)}.` : "Happy customer.", tone: "green" } : null, camera: { key: "cust", ids: [res.product.id, ...top.shared.map((s) => s.id)] } },
      { key: "money", scene: "overview", spotlight: ["capital", "market"], title: "Then, fresh money", body: "Companies that just raised are hiring and buying. The graph watches funding rounds and who led them.", beacons: [top.round.id],
        callout: { nodeId: top.round.id, title: `${money(top.round.amountUsd)} ${top.round.stage}, ${top.daysAgo} days ago`, body: `${top.prospectName}, ${top.investor.role === "LED" ? "led" : "joined"} by ${top.investor.name}.` }, camera: { key: "money", ids: [top.round.id, top.investor.id, top.prospectId] } },
      { key: "spin", scene: "overview", groups: ["people", "capital"], title: "Spin off any two groups", body: "Pick Who you know and Who funds them, and the graph keeps only those two clusters and the lines between them. Partners Maya already knows are the bridge to the money.", camera: null },
      { key: "connection", scene: "world", title: `The connection, inside ${top.prospectName}'s world`, body: "Each lead has its own world. The why-now path lights up hop by hop, and every hop has a confidence score.",
        callout: { nodeId: top.investor.id, title: `${top.investor.name} also backs ${top.shared.length} of your customers`, body: top.shared.map((s) => s.name).join(" and ") } },
      { key: "way-in", scene: "world", warm: true, title: "Your way in", body: "Not a cold email. The warmest chain of people from you to the buyer, scored from your relationships.",
        callout: warm ? { nodeId: warm.nodeIds[1], title: `Ask ${firstName(name(warm.nodeIds[1]))}`, body: `${warm.names.join(" → ")}. Warmth ${warm.warmth.toFixed(2)}.`, tone: "gold" } : null, camera: warm ? { key: "warm", ids: warm.nodeIds } : null },
      { key: "warmer", scene: "world", warm: true, inspect: bridge ?? null, camera: warm ? { key: "warm", ids: warm.nodeIds } : null, title: "Make it warmer", body: `You can brief the AI on any relationship and log every conversation. Try logging a great coffee with ${firstName(name(bridge ?? ""))}: watch the node move toward you.`,
        callout: bridge ? { nodeId: bridge, title: `${firstName(name(bridge))} has gone cold`, body: `Your score ${relById.get(bridge)?.userScore ?? "–"} · AI score ${relById.get(bridge)?.aiScore ?? "–"}. Log a conversation →`, tone: "blue" } : null },
      { key: "find", scene: "overview", glow: "lens", title: "Ask for anything", body: "Every node keeps its own memories. Type a question and an agent assembles a fresh view from the main model. The data never forks." },
      { key: "lens", scene: "lens", lensQ: LENS_EXAMPLES[0], title: "A view built for one question", body: "Best matches sit closest to the white core. The slice says why it matched, height is how recent, and the closer to the core, the paler and brighter." },
      { key: "saved", scene: "lens", glow: "saved", save: true, title: "Every view is kept", body: "Each request becomes a card under saved graphs. Flip through them, compare two side by side, or combine them: whatever shows up in every graph lands at the white core." },
      { key: "organizer", scene: "lens", glow: "organizer", title: "The organizer agent", body: "It reads every node's key memories and proposes new connections and views. Nothing touches the main model until you approve it." },
    ];
  }, [res, top, relById, name]);
  const step = tour !== null ? steps[tour] ?? null : null;

  // Entering a tour step drives the scene.
  useEffect(() => {
    if (!step || !res || !top) return;
    if (step.scene === "overview" && scene.kind !== "overview") setScene({ kind: "overview" });
    if (step.scene === "world" && !(scene.kind === "world" && scene.id === top.prospectId)) setScene({ kind: "world", id: top.prospectId });
    if (step.scene === "lens" && step.lensQ && scene.kind !== "lens") void runLens(step.lensQ);
    if (step.scene === "overview") setVisible(step.groups ? { world: step.groups.includes("world"), capital: step.groups.includes("capital"), market: step.groups.includes("market"), people: step.groups.includes("people") } : ALL_LAYERS_ON);
    if (step.save && scene.kind === "lens" && view) keep(snapshot(scene.name, "target", view.graph, view.target, scene.lens.hits.slice(0, 3).map((h) => nodeById.get(h.nodeId)?.name ?? h.nodeId), "Closest matches sit nearest the white core."));
    setShowWarm(!!step.warm);
    setInspect(step.inspect ?? null);
    setCamera(step.camera ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.key, res?.generatedAt === undefined]);

  // Why-now path plays hop by hop when a world opens.
  useEffect(() => {
    setHop(0);
    if (!lead) return;
    let i = 1;
    setHop(1);
    const t = setInterval(() => { i += 1; setHop(i); if (i > lead.steps.length) clearInterval(t); }, HOP_MS);
    return () => clearInterval(t);
  }, [lead?.prospectId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Views on demand ----------------------------------------------------------------------
  const view = useMemo(() => {
    if (!res) return null;
    if (scene.kind === "timeline") {
      const { ids, pos } = timelinePositions(res, scene.days, (label) => (order.indexOf(layerOf(label as WNNode["label"])) - 1.5) * 120);
      const graph = { nodes: res.graph.nodes.filter((n) => ids.has(n.id)), links: res.graph.links.filter((l) => ids.has(l.source) && ids.has(l.target)) };
      const tint = Object.fromEntries(graph.nodes.map((n) => [n.id, WN_COLORS[n.label]]));
      return { graph, key: `timeline:${scene.days}`, target: { title: `today · last ${scene.days} days`, pos, tint, rings: [], slices: [] } };
    }
    if (scene.kind === "real") {
      const cv = clusterView(realGraph(), REAL_YOU);
      // Same clusters, honest names: these leaders are not people you know.
      const rename: Record<string, string> = { "Who you know": "Their leaders", "Your customers": "You", "Companies to sell to": "Companies that just raised", "Who funds them": "Who funded them" };
      const target = cv.target ? { ...cv.target, title: "real market", groups: cv.target.groups?.map((g) => ({ ...g, name: rename[g.name] ?? g.name })) } : cv.target;
      return { graph: cv.graph, key: "real", target };
    }
    if (scene.kind === "combined") {
      const ids = new Set(scene.sources.flatMap((g) => g.nodes.map((n) => n.id)));
      const graph = { nodes: res.graph.nodes.filter((n) => ids.has(n.id)), links: res.graph.links.filter((l) => ids.has(l.source) && ids.has(l.target)) };
      return { graph, key: `combined:${scene.sources.map((g) => g.id).join()}`, target: combineLayout(scene.sources, graph, res.you.id) };
    }
    if (scene.kind === "event") {
      const graph = eventGraph(ranked);
      return { graph, key: "event", target: eventTarget(graph, ranked, HWBAY4.id, `${HWBAY4.name} · today`) };
    }
    if (scene.kind === "world" && lead) return { graph: worldGraph(res, lead), key: `world:${lead.prospectId}`, target: null };
    if (scene.kind === "lens") {
      const ids = new Set([...scene.lens.nodeIds, res.you.id]);
      const graph = { nodes: res.graph.nodes.filter((n) => ids.has(n.id)), links: res.graph.links.filter((l) => ids.has(l.source) && ids.has(l.target)) };
      return { graph, key: `lens:${scene.lens.q}:${scene.lens.nodeIds.join()}`, target: targetLayout(res, { ...scene.lens, nodeIds: [...ids] }, scene.name) };
    }
    if (stacked) return { graph: res.graph, key: "overview", target: null };
    // Default: clusters. Unticking groups spins off a graph of just the chosen groups and the links between them.
    const groups = LAYERS.map((l) => l.id).filter((id) => visible[id]);
    const cv = clusterView(res.graph, res.you.id, groups.length ? groups : LAYERS.map((l) => l.id));
    return { graph: cv.graph, key: "clusters", target: cv.target };
  }, [res, scene, lead, ranked, stacked, visible]);

  // Every request's graph becomes a saved card once its view is built.
  useEffect(() => {
    const p = pendingSave.current;
    if (!p || !view || !res) return;
    pendingSave.current = null;
    const deg = new Map<string, number>();
    for (const l of view.graph.links) { deg.set(l.source, (deg.get(l.source) ?? 0) + 1); deg.set(l.target, (deg.get(l.target) ?? 0) + 1); }
    const top = scene.kind === "lens" ? scene.lens.hits.slice(0, 3).map((h) => nodeById.get(h.nodeId)?.name ?? h.nodeId)
      : scene.kind === "event" ? ranked.slice(0, 3).map((r) => r.name)
      : view.graph.nodes.filter((n) => n.label !== "You").sort((a, b) => (deg.get(b.id) ?? 0) - (deg.get(a.id) ?? 0)).slice(0, 3).map((n) => n.name);
    const insight = scene.kind === "combined" ? `${Object.values((view.target as { srcOf?: Record<string, number[]> }).srcOf ?? {}).filter((s) => s.length === scene.sources.length).length} nodes appear in every source graph.` : p.why;
    keep(snapshot(p.q, p.layout, view.graph, view.target, top, insight));
  }, [view, res, scene, ranked, nodeById, keep]);
  const combine = (gs: SavedGraph[]) => {
    setGalleryOpen(false); setTour(null); setInspect(null);
    pendingSave.current = { q: gs.map((g) => g.request).join(" + "), layout: "combined", why: "" };
    setScene({ kind: "combined", sources: gs });
  };

  const inspected = inspect && scene.kind !== "event" ? nodeById.get(inspect) ?? null : null;
  const inspectedAtt = inspect && scene.kind === "event" ? ranked.find((r) => r.id === inspect) ?? null : null;
  const inspectLinks: WNLink[] = useMemo(() => (inspect && res ? res.graph.links.filter((l) => l.source === inspect || l.target === inspect) : []), [inspect, res]);

  const hl: Highlight = useMemo(() => {
    if (!res) return EMPTY;
    if (inspected && !step?.inspect) {
      const ids = new Set([inspected.id, ...inspectLinks.map((l) => (l.source === inspected.id ? l.target : l.source))]);
      const ls = new Set(inspectLinks.map((l) => l.id));
      return { pathNodes: ids, pathLinks: ls, shownNodes: ids, shownLinks: ls, focus: inspected.id };
    }
    if (lead && showWarm && res.warm[lead.prospectId]) {
      const w = res.warm[lead.prospectId];
      const n = new Set(w.nodeIds), l = new Set(w.linkIds);
      return { pathNodes: n, pathLinks: l, shownNodes: n, shownLinks: l, focus: w.nodeIds.at(-1) ?? null };
    }
    if (lead) {
      const all = lead.steps, shown = all.slice(0, Math.min(hop, all.length));
      return { pathNodes: new Set(all.flatMap((s) => s.nodeIds)), pathLinks: new Set(all.flatMap((s) => s.linkIds)), shownNodes: new Set(shown.flatMap((s) => s.nodeIds)), shownLinks: new Set(shown.flatMap((s) => s.linkIds)), focus: lead.prospectId };
    }
    if (scene.kind === "event") {
      const a = ranked.filter((r) => r.tier === "A").map((r) => r.id);
      const nodes = new Set<string>([...a, HWBAY4.id]);
      const links = new Set(a.map((id) => `${id}|ATTENDING|${HWBAY4.id}`));
      return a.length ? { pathNodes: nodes, pathLinks: links, shownNodes: nodes, shownLinks: links, focus: a[0] } : EMPTY;
    }
    if (scene.kind === "lens") {
      const nodes = new Set<string>(), links = new Set<string>();
      for (const h of scene.lens.hits) { nodes.add(h.nodeId); for (let i = 1; i < h.path.length; i++) { nodes.add(h.path[i - 1]); nodes.add(h.path[i]); const l = linkBetween(res.graph, h.path[i - 1], h.path[i]); if (l) links.add(l.id); } }
      return { pathNodes: nodes, pathLinks: links, shownNodes: nodes, shownLinks: links, focus: scene.lens.hits[0]?.nodeId ?? null };
    }
    return EMPTY;
  }, [res, lead, hop, showWarm, inspected, inspectLinks, scene, step?.inspect]);

  const scores = useMemo(() => Object.fromEntries((res?.leads ?? []).map((l) => [l.prospectId, l.score])), [res]);
  const rels: Record<string, Rel> = useMemo(() => Object.fromEntries((res?.relationships ?? []).map((r) => [r.personId, { user: r.userScore, ai: r.aiScore, warmth: r.warmth }])), [res]);
  const pending = (org?.proposals ?? []).filter((p) => p.status === "pending");
  const proposalLines = useMemo(() => pending.filter((p) => p.insight).map((p) => ({ id: p.id, a: p.insight!.a, b: p.insight!.b })), [pending.map((p) => p.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!res || !view) return <div className="p-10 serif text-xl">Running the why-now query…</div>;

  // ---- Actions --------------------------------------------------------------------------------
  const post = async (body: Record<string, unknown>) => {
    const r = await fetch("/api/whynow", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j: WhyNowResult = await r.json();
    return j;
  };
  const diffWarm = (before: WhyNowResult, after: WhyNowResult, only?: string) => {
    for (const [pid, w] of Object.entries(after.warm)) {
      if (only && pid !== only) continue;
      const b = before.warm[pid];
      if (!b) note(`New way into ${name(pid)}: ${w.names.join(" → ")} (warmth ${w.warmth.toFixed(2)})`);
      else if (b.nodeIds.join() !== w.nodeIds.join()) note(`Your way into ${name(pid)} changed: ${w.names.join(" → ")} (${b.warmth.toFixed(2)} → ${w.warmth.toFixed(2)})`);
    }
  };
  const logConv = async (personId: string, noteText: string, sentiment: string) => {
    const before = res, r0 = relById.get(personId);
    const j = await post({ action: "log", personId, note: noteText, sentiment });
    setRes(j);
    const r1 = j.relationships.find((r) => r.personId === personId);
    setPulse({ id: personId, good: sentiment === "great" || sentiment === "good", n: Date.now() });
    if (r0 && r1) say({ nodeId: personId, title: `${firstName(name(personId))}: warmth ${r0.warmth.toFixed(2)} → ${r1.warmth.toFixed(2)}`, body: r1.warmth > r0.warmth ? "Moving toward you. Saved to the main model as a conversation and a memory." : "Cooling off. Logged.", tone: r1.warmth > r0.warmth ? "green" : "blue" });
    diffWarm(before, j, lead?.prospectId);
  };
  const brief = async (personId: string, patch: Record<string, unknown>) => { const j = await post({ action: "brief", personId, ...patch }); setRes(j); };
  const remember = async (nodeId: string, text: string) => { const j = await post({ action: "remember", nodeId, text }); setRes(j); };
  const orgAct = async (action: string, id?: string) => {
    const j: OrganizerState = await (await fetch("/api/whynow/organizer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, id }) })).json();
    setOrg(j);
    const p = j.proposals.find((x) => x.id === id);
    if (action === "approve" && p?.insight) {
      const before = res;
      const after = await load();
      setPulse({ id: p.insight.a, good: true, n: Date.now() });
      say({ nodeId: p.insight.b, title: "New connection in the main model", body: `${p.title} · RELATED ${p.insight.confidence.toFixed(2)}`, tone: "blue" });
      if (after) diffWarm(before, after);
      if (scene.kind === "lens") void runLens(scene.lens.q, scene.name);
    }
    if (action === "approve" && p?.view) void runLens(p.view.q, p.view.name);
  };
  const reset = async () => { setBusy(true); try { const j = await post({ action: "reset" }); setRes(j); await orgAct("reset"); setScene({ kind: "overview" }); setTour(0); } finally { setBusy(false); } };

  /** The view agent picks the form; we just carry it out. */
  const ask = (q: string, save = true) => {
    const s = planView(q, res);
    setSearchQ(q);
    pendingSave.current = save ? { q, layout: s.layout, why: s.why } : null;
    if (s.layout === "layers" && s.query.layers?.length) {
      // A request about some groups spins off a graph of just those groups.
      const want = new Set(s.query.layers);
      setSpec(s); setInspect(null); setScene({ kind: "overview" }); setSpot(null);
      setVisible({ world: want.has("world"), capital: want.has("capital"), market: want.has("market"), people: want.has("people") });
      return;
    }
    setSpec(s); setInspect(null); setShowWarm(false); setCamera(null);
    if (s.layout === "event") { setCalendar((c) => c ?? [HWBAY4.name]); setGuestText((g) => g || SAMPLE_GUEST_LIST); setScene({ kind: "event" }); }
    else if (s.layout === "world" && s.query.leadId) setScene({ kind: "world", id: s.query.leadId });
    else if (s.layout === "timeline") setScene({ kind: "timeline", days: s.query.days ?? 60 });
    else if (s.layout === "layers") { setScene({ kind: "overview" }); setSpot(s.query.layers?.length ? (s.query.layers as LayerId[]) : null); }
    else void runLens(q);
  };
  const openLead = (id: string) => {
    setTour(null); setInspect(null); setShowWarm(false);
    setCamera({ key: `dive:${id}:${Date.now()}`, ids: [id], close: true });
    setTimeout(() => { setScene({ kind: "world", id }); setCamera(null); }, 900);
  };
  const back = () => { setScene({ kind: "overview" }); setInspect(null); setShowWarm(false); setCamera(null); if (tour !== null) setTour(null); };
  const pickNode = (n: WNNode) => {
    if (scene.kind === "real") { setRealPick(n.id); return; }
    if (scene.kind === "event") { setInspect(n.id === inspect ? null : n.id); return; } if (n.label === "Prospect" && scene.kind === "overview" && scores[n.id] !== undefined) { openLead(n.id); return; } setInspect(n.id === inspect ? null : n.id); };
  const move = (id: LayerId, dir: 1 | -1) => setOrder((o) => { const i = o.indexOf(id), j = i + dir; if (j < 0 || j >= o.length) return o; const c = [...o]; [c[i], c[j]] = [c[j], c[i]]; return c; });
  const go = (i: number) => { if (i < 0) return; if (i >= steps.length) { setTour(null); setCamera(null); return; } setTour(i); };

  const topAtt = scene.kind === "event" ? ranked[0] : undefined;
  const callout = flash ?? step?.callout ?? (topAtt ? { nodeId: topAtt.id, title: `Meet first: ${topAtt.name} · ${topAtt.score}`, body: topAtt.why } : null) ?? (scene.kind === "lens" && scene.lens.hits[0] ? { nodeId: scene.lens.hits[0].nodeId, title: `Closest match: ${name(scene.lens.hits[0].nodeId)}`, body: res.memories.find((m) => m.id === scene.lens.hits[0].memoryIds[0])?.text ?? "" } : null);
  const beacons = step?.beacons ?? (scene.kind === "event" ? [] : null) ?? (scene.kind === "overview" && !inspected && top ? [top.prospectId] : []);
  const organizerOpen = !inspected;

  return (
    <div className={`relative overflow-hidden bg-[#03040a] ${fullscreen ? "h-screen w-screen" : "h-[calc(100vh-150px)] min-h-[680px] rounded-2xl border border-[#1c2130]"}`}>
      {initial?.engine === "bevy" ? (
        <BevyGraph viewKey={view.key} graph={view.graph} hl={hl} visible={scene.kind === "lens" ? ALL_LAYERS_ON : visible} spread={scene.kind === "world" ? 0.8 : spread} order={order} colorMode={colorMode} scores={scores}
          youId={res.you.id} rels={rels} beacons={beacons} spotlight={step?.spotlight ?? (scene.kind === "overview" ? spot : null)} callout={callout} camera={camera} pulse={pulse}
          agent={org ? { key: org.agentKey, path: org.agentPath, color: org.agentColor } : null} proposals={proposalLines} target={view.target}
          onPick={pickNode} onBackground={() => setInspect(null)} />
      ) : (
      <Graph3D key={view.key} graph={view.graph} hl={hl} visible={scene.kind === "lens" ? ALL_LAYERS_ON : visible} spread={scene.kind === "world" ? 0.8 : spread} order={order} colorMode={colorMode} scores={scores}
        youId={res.you.id} rels={rels} beacons={beacons} spotlight={step?.spotlight ?? (scene.kind === "overview" ? spot : null)} callout={callout} camera={camera} pulse={pulse}
        agent={org ? { key: org.agentKey, path: org.agentPath, color: org.agentColor } : null} proposals={proposalLines} zoom={scene.kind === "overview" ? 1.22 : scene.kind === "world" ? 1.15 : scene.kind === "timeline" ? 0.85 : 1.55} target={view.target}
        onPick={pickNode} onBackground={() => setInspect(null)} />
      )}

      {/* Title + breadcrumb */}
      <div className="absolute top-4 left-5 max-w-[330px]">
        <div className="mono text-[10.5px] tracking-[0.18em] text-[#ffd166]/80 pointer-events-none">{scene.kind === "overview" ? "MAIN MODEL · ALL LAYERS" : scene.kind === "world" ? "LEAD WORLD" : scene.kind === "event" ? "EVENT TRIAGE · MAYA" : scene.kind === "real" ? `REAL DATA · ${REAL.provenance.pctSourced}% SOURCED` : scene.kind === "timeline" ? "TIMELINE" : "VIEW ON DEMAND"}</div>
        {scene.kind === "overview" ? (
          <>
            <div className="serif text-[26px] leading-tight text-white drop-shadow pointer-events-none">Who should {res.product.founder} email today?</div>
            <button onClick={() => { setTour(null); setInspect(null); setScene({ kind: "event" }); }} className="mt-1 mono text-[11px] px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 text-white">◎ Maya @ {HWBAY4.name}</button>
          </>
        ) : (
          <div className="flex items-center gap-2 mt-0.5">
            <button onClick={back} className="mono text-[11px] px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white">← All leads</button>
            <div className="serif text-[22px] leading-tight text-white truncate">{scene.kind === "world" ? lead?.prospectName : scene.kind === "event" ? `Who to meet at ${HWBAY4.name}` : scene.kind === "timeline" ? `Last ${scene.days} days` : scene.kind === "combined" ? `Combined: ${scene.sources.length} graphs` : scene.kind === "real" ? "Who just raised (real)" : `“${scene.name}”`}</div>
          </div>
        )}
      </div>

      {/* Lens bar */}
      <div className={`absolute top-4 left-1/2 -translate-x-1/2 w-[520px] max-w-[calc(100%-32px)] ${step?.glow === "lens" ? "ring-2 ring-[#fff6e0] shadow-[0_0_40px_rgba(255,246,224,0.35)] rounded-2xl" : ""}`}>
        <form onSubmit={(e) => { e.preventDefault(); setTour(null); ask(lensQ); }} className={`flex items-center gap-2 px-3 py-2 ${glass}`}>
          <span className="text-white/50 text-[15px]">⌕</span>
          <input value={lensQ} onChange={(e) => setLensQ(e.target.value)} placeholder="Find… e.g. who can intro me to a healthcare CFO" className="flex-1 bg-transparent outline-none text-[14px] placeholder:text-white/35" />
          <button disabled={busy} className="mono text-[11px] px-2.5 py-1 rounded-lg bg-[#fff6e0] text-[#0b0e17] font-semibold disabled:opacity-50">{busy ? "…" : "build view"}</button>
        </form>
        <div className="flex flex-wrap gap-1.5 mt-1.5 justify-center">
          <button onClick={() => { setTour(null); setInspect(null); setRealPick(null); setSpec(null); setScene({ kind: "real" }); }} className="text-[11px] px-2 py-0.5 rounded-full bg-[#4fd18b]/20 text-[#bff5d6] border border-[#4fd18b]/40 hover:bg-[#4fd18b]/30" title="Real companies that just raised, from public sources. Every fact links to its source.">◆ real market · {REAL.provenance.companies} companies that just raised</button>
          {(org?.views ?? []).map((v) => <button key={v.id} onClick={() => { setTour(null); void runLens(v.q, v.name); }} className="text-[11px] px-2 py-0.5 rounded-full bg-[#3ee0ff]/15 text-[#9ff3ff] border border-[#3ee0ff]/30">★ {v.name}</button>)}
          {LENS_EXAMPLES.filter((q) => !(org?.views ?? []).some((v) => v.q === q)).map((q) => <button key={q} onClick={() => { setTour(null); setLensQ(q); ask(q); }} className="text-[11px] px-2 py-0.5 rounded-full bg-white/[0.06] text-white/60 hover:text-white">{q}</button>)}
        </div>
      </div>

      {spec && !step && (
        <div style={mv("spec").style} className={`absolute left-1/2 -translate-x-1/2 top-[118px] w-[520px] max-w-[calc(100%-32px)] px-3 py-2 ${glass} ${mv("spec").cls}`}>
          {mv("spec").cls && mv("spec", "View agent").bar}
          <div {...mv("spec").grip} className="flex items-center gap-2 cursor-grab active:cursor-grabbing select-none">
            <span className="mono text-[10px] tracking-widest text-[#9ff3ff]">VIEW AGENT · {spec.layout.toUpperCase()}</span>
            <span className="text-[11.5px] text-white/70 flex-1 truncate">{spec.why}</span>
            <button onClick={() => setSpecOpen(!specOpen)} className="mono text-[10px] text-white/50">{specOpen ? "hide" : "spec"}</button>
            {!mv("spec").cls && <span className="[&>.mv-bar]:!m-0">{mv("spec", "View agent").bar}</span>}
            <button onClick={() => setSpec(null)} className="text-white/40 text-[13px]">×</button>
          </div>
          {take && !["grapher", "concierge"].includes(take.member.id) && (
            <div className="mt-2 pt-2 border-t border-white/10 flex gap-2">
              <span className="w-5 h-5 rounded-full shrink-0 grid place-items-center text-[10px] text-black font-bold mt-0.5" style={{ background: take.member.color }}>{take.member.emoji}</span>
              <div className="min-w-0 flex-1">
                <div className="mono text-[9.5px] tracking-widest" style={{ color: take.member.color }}>{take.member.name.toUpperCase()} · {take.member.role.toUpperCase()}</div>
                {take.reply && <div className="text-[12px] text-white/85 leading-snug whitespace-pre-wrap line-clamp-4">{take.reply.text}</div>}
                <div className="mt-1 flex flex-wrap gap-1">
                  {take.reply?.actions.filter((a) => a.kind === "lead" || a.kind === "event" || a.kind === "gallery").slice(0, 2).map((a, j) => <button key={j} onClick={() => { if (a.kind === "lead" && a.arg) openLead(a.arg); else if (a.kind === "gallery") setGalleryOpen(true); else { setCalendar((c) => c ?? [HWBAY4.name]); setGuestText((g) => g || SAMPLE_GUEST_LIST); setScene({ kind: "event" }); } }} className="mono text-[10.5px] rounded-full px-2 py-0.5 bg-white/10 hover:bg-white/20">{a.label} →</button>)}
                  <button onClick={() => askCrew(searchQ!)} className="mono text-[10.5px] rounded-full px-2 py-0.5 bg-[#ffd166] text-black font-semibold">{take.reply ? `more from ${take.member.name}` : `ask ${take.member.name}`} →</button>
                </div>
              </div>
            </div>
          )}
          {specOpen && <pre className="mono text-[10px] leading-snug mt-1.5 max-h-[220px] overflow-auto whitespace-pre-wrap text-white/75">{JSON.stringify(spec, null, 2)}</pre>}
        </div>
      )}

      {/* Tour card */}
      {step && (
        <div className={`absolute left-1/2 -translate-x-1/2 bottom-5 w-[640px] max-w-[calc(100%-32px)] px-4 py-3 z-10 ${glass} ring-1 ring-[#ffd166]/40 ${mv("tour").cls}`} style={mv("tour").style}>
          {mv("tour", `Tour · step ${tour! + 1}`).bar}
          <div className="flex items-center gap-2 mb-1">
            <span className="mono text-[10px] tracking-widest text-[#ffd166]">STEP {tour! + 1} OF {steps.length}</span>
            <div className="flex gap-1 ml-2">{steps.map((s, i) => <button key={s.key} onClick={() => go(i)} className={`h-1.5 rounded-full ${i === tour ? "w-5 bg-[#ffd166]" : "w-1.5 bg-white/25"}`} />)}</div>
            <button onClick={() => { setTour(null); setCamera(null); }} className="ml-auto mono text-[10.5px] text-white/45 hover:text-white">skip tour</button>
          </div>
          <div className="flex items-end gap-3">
            <div className="flex-1">
              <div className="text-[16px] font-semibold leading-snug">{step.title}</div>
              <div className="text-[12.5px] text-white/75 leading-snug mt-0.5">{step.body}</div>
            </div>
            <button disabled={tour === 0} onClick={() => go(tour! - 1)} className="mono text-[12px] px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] disabled:opacity-30">←</button>
            <button onClick={() => go(tour! + 1)} className="mono text-[12px] px-4 py-1.5 rounded-lg bg-[#ffd166] text-[#1a1406] font-semibold whitespace-nowrap">{tour === steps.length - 1 ? "Explore" : "Next →"}</button>
          </div>
        </div>
      )}
      {!step && tour === null && (
        <button onClick={() => { setScene({ kind: "overview" }); setTour(0); }} className="absolute left-1/2 -translate-x-1/2 bottom-16 mono text-[11px] px-3 py-1.5 rounded-full bg-white/[0.07] text-white/60 hover:text-white z-10" style={{ display: lead ? "none" : undefined }}>▶ replay the tour</button>
      )}

      {/* Toast */}
      {crewOpen && res && tour === null && (() => { const m = mv("crew", "Your crew"); return <CrewChat res={res} seed={crewSeed} bar={m.bar} grip={m.grip} style={m.style} cls={m.cls} onClose={() => setCrewOpen(false)} onAction={(a: CrewAction) => {
        if (a.kind === "ask" && a.arg) ask(a.arg); else if (a.kind === "lead" && a.arg) openLead(a.arg); else if (a.kind === "gallery") setGalleryOpen(true);
        else if (a.kind === "event") { setCalendar((c) => c ?? [HWBAY4.name]); setGuestText((g) => g || SAMPLE_GUEST_LIST); setScene({ kind: "event" }); } }} />; })()}
      {botsOpen && <BotsPanel org={org} onClose={() => setBotsOpen(false)} act={(a) => void orgAct(a)} />}
      {galleryOpen && <SavedGallery list={saved} onClose={() => setGalleryOpen(false)} onDelete={(id) => setSaved((l) => { const n = l.filter((x) => x.id !== id); storeSaved(n); return n; })}
        onCombine={combine} onOpen={(g) => { setGalleryOpen(false); if (g.layout === "combined") { const ids = g.request.split(" + "); const src = saved.filter((x) => ids.includes(x.request)); if (src.length >= 2) { setScene({ kind: "combined", sources: src }); return; } } ask(g.request, false); }} />}
      {toast && <div className={`absolute left-1/2 -translate-x-1/2 ${step ? "bottom-[150px]" : "bottom-24"} px-4 py-2.5 rounded-xl bg-[#0f2a1d]/90 border border-[#4fd18b]/60 text-[13.5px] text-[#c9f5da] shadow-[0_0_30px_rgba(79,209,139,0.25)] z-20`}>✦ {toast}</div>}

      {/* Left column */}
      <div className={`absolute left-5 top-[100px] w-[300px] max-h-[calc(100%-170px)] overflow-auto p-3 ${glass} ${mv("left").cls}`} style={mv("left").style}>
        {mv("left", "Leads & matches").bar}
        {scene.kind === "overview" && <LeadList res={res} open={openLead} name={name} />}
        {scene.kind === "real" && <RealPanel pick={realPick} setPick={setRealPick} />}
        {scene.kind === "world" && lead && <WorldPanel res={res} lead={lead} showWarm={showWarm} setShowWarm={setShowWarm} pick={setInspect} />}
        {scene.kind === "timeline" && (
          <>
            <div className="mono text-[10px] tracking-widest text-white/50 mb-2">WHAT CHANGED · NEWEST FIRST</div>
            {res.graph.nodes.filter((n) => typeof n.props.days_ago === "number" && (n.props.days_ago as number) <= scene.days).sort((a, b) => (a.props.days_ago as number) - (b.props.days_ago as number)).map((n) => {
              const co = res.graph.links.find((l) => (l.type === "RAISED" || l.type === "HAS_SIGNAL") && l.target === n.id)?.source;
              return (
                <button key={n.id} onClick={() => setInspect(n.id)} className="w-full text-left flex gap-2 rounded-lg px-2 py-1.5 hover:bg-white/[0.06]">
                  <span className="mono text-[11px] text-[#ffd166] w-9 shrink-0">{String(n.props.days_ago)}d</span>
                  <span className="text-[12px] leading-snug"><b>{co ? name(co) : ""}</b> {n.label === "FundingRound" ? `raised ${n.name}` : n.name}</span>
                </button>
              );
            })}
          </>
        )}
        {scene.kind === "event" && <EventPanel ranked={ranked} guestText={guestText} setGuestText={setGuestText} calendar={calendar} setCalendar={setCalendar} pick={setInspect} planned={planned} met={met} />}
        {scene.kind === "combined" && view.target && (() => {
          const srcOf = (view.target as unknown as { srcOf: Record<string, number[]> }).srcOf;
          const all = view.graph.nodes.filter((n) => srcOf[n.id]?.length === scene.sources.length && n.label !== "You");
          return (
            <div className="p-3 flex flex-col gap-2">
              <div className="mono text-[10px] tracking-widest text-white/50">COMBINED FROM</div>
              {scene.sources.map((g, i) => <div key={g.id} className="flex items-center gap-2 text-[12.5px]"><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: SOURCE_COLORS[i % SOURCE_COLORS.length] }} />“{g.request}”</div>)}
              <div className="mono text-[10px] tracking-widest text-white/50 mt-2">IN EVERY GRAPH · {all.length} · AT THE WHITE CORE</div>
              {all.length ? all.map((n) => <button key={n.id} onClick={() => setInspect(n.id)} className="text-left text-[13px] rounded-lg px-2 py-1.5 bg-white/[0.06] hover:bg-white/[0.12]">{n.name}<span className="text-white/45"> · {String(n.props.title ?? n.label)}</span></button>) : <div className="text-[12px] text-white/60">No overlap. These graphs share no nodes.</div>}
              <div className="text-[11px] text-white/45 mt-1">Closer to the centre = found in more of the graphs. Saved as its own card.</div>
            </div>
          );
        })()}
        {scene.kind === "lens" && <LensPanel res={res} lens={scene.lens} name={name} pick={setInspect} target={view.target as ReturnType<typeof targetLayout> | null} save={async () => { await fetch("/api/whynow", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save_view", name: scene.name, q: scene.lens.q }) }); note(`Saved the view “${scene.name}”`); }} showCypher={() => setCypher(scene.lens.cypher)} />}
      </div>

      {/* Right column: organizer, or the card for what you clicked */}
      <div style={mv("right").style} className={`absolute right-5 top-4 w-[330px] max-h-[calc(100%-32px)] overflow-auto ${glass} ${step?.glow === "organizer" ? "" : mv("right").cls} ${step?.glow === "organizer" ? "ring-2 ring-[#3ee0ff] shadow-[0_0_40px_rgba(62,224,255,0.3)]" : ""}`}>
        <div className="mv-bar px-3 pt-2">{mv("right", inspected ? inspected.name : inspectedAtt ? inspectedAtt.name : "Graph keepers").bar}</div>
        {inspectedAtt ? (
          <AttendeeCard key={inspectedAtt.id} a={inspectedAtt} close={() => setInspect(null)} planned={!!planned[inspectedAtt.id]} met={met[inspectedAtt.id]}
            plan={async () => { setPlanned((x) => ({ ...x, [inspectedAtt.id]: true })); await fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "plan", person: inspectedAtt }) }); note(`Saved ${inspectedAtt.name} to your main model: WANTS_TO_MEET at ${HWBAY4.name}`); }}
            logMet={async (s, n) => { const before = inspectedAtt.score; setMet((x) => ({ ...x, [inspectedAtt.id]: s })); setPulse({ id: inspectedAtt.id, good: s === "great" || s === "good", n: Date.now() }); await fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "met", id: inspectedAtt.id, sentiment: s, note: n }) }); say({ nodeId: inspectedAtt.id, title: `Met ${inspectedAtt.name.split(" ")[0]}`, body: s === "great" || s === "good" ? `Warm now. Score ${before} → higher, moving toward the core.` : "Logged.", tone: "green" }); }} />
        ) : inspected ? (
          <NodeCard key={inspected.id} res={res} node={inspected} links={inspectLinks} rel={relById.get(inspected.id) ?? null} close={() => setInspect(null)} name={name}
            onLog={(n, s) => logConv(inspected.id, n, s)} onBrief={(p) => brief(inspected.id, p)} onRemember={(t) => remember(inspected.id, t)} />
        ) : organizerOpen && scene.kind !== "event" && <OrganizerPanel org={org} name={name} act={orgAct} compact={scene.kind === "world" || (!!step && step.glow !== "organizer")} focus={view.graph.nodes.map((n) => n.id)} openView={(p) => p.view && runLens(p.view.q, p.view.name)} />}
      </div>

      {/* Why-now path + impact, inside a lead's world */}
      {lead && !showWarm && !step?.inspect && (
        <div style={mv("why").style} className={`absolute left-[340px] right-[370px] ${step ? "bottom-[150px]" : "bottom-5"} p-4 rounded-2xl border border-white/10 bg-[#0b0e17]/75 backdrop-blur-md text-[#e9edf5] ${mv("why").cls ? `${mv("why").cls} !right-auto` : ""}`}>
          {mv("why").cls && mv("why", "Why now").bar}
          <div {...mv("why").grip} className="flex items-center gap-3 mb-2 cursor-grab active:cursor-grabbing select-none">
            <div className="mono text-[10px] tracking-widest text-white/50">WHY NOW · {lead.prospectName.toUpperCase()} · SCORE {lead.score}</div>
            {!mv("why").cls && <span className="[&>.mv-bar]:!m-0 order-last">{mv("why", "Why now").bar}</span>}
            <div className="ml-auto mono text-[11px] text-white/70" title="Path confidence: how sure we are every fact on this chain is true. Warmth: how likely your contact is to help.">sure of the facts <b style={{ color: confTone(lead.confidence.path) }}>{lead.confidence.path.toFixed(2)}</b>{res.warm[lead.prospectId] && <> · warmth of your way in <b style={{ color: warmColor(res.warm[lead.prospectId].warmth) }}>{res.warm[lead.prospectId].warmth.toFixed(2)}</b></>}</div>
          </div>
          <div className="flex flex-wrap items-center gap-y-2 text-[14.5px] leading-snug">
            {lead.steps.map((s, i) => (
              <span key={i} className="inline-flex items-center transition-all duration-700" style={{ opacity: i < hop ? 1 : 0.12 }}>
                {i > 0 && <span className="text-[#ffd166] mx-2">→</span>}
                <span>{s.text}</span>
                <span className="ml-1.5 mono text-[10px] px-1.5 py-0.5 rounded-full border" style={{ color: confTone(s.confidence), borderColor: confTone(s.confidence) + "66" }} title={s.evidence}>{s.confidence.toFixed(2)}</span>
              </span>
            ))}
          </div>
          <div className="mt-2 text-[11px] text-white/45">Small numbers = how sure we are of each fact (hover for the source). Weakest hop: {lead.confidence.weakest}</div>
        </div>
      )}
      {lead && !showWarm && !inspected && <ImpactPanel l={lead} visible={hop > lead.steps.length} m={mv("impact", "Impact")} />}

      {/* Bottom-left: layers + source */}
      <div className="absolute left-5 bottom-5 flex items-end gap-2" style={{ display: lead && !showWarm ? "none" : undefined }}>
        <div className="relative">
          {layersOpen && scene.kind !== "lens" && <LayersPopover stacked={stacked} setStacked={setStacked} order={order} visible={visible} setVisible={setVisible} move={move} resetOrder={() => setOrder(DEFAULT_ORDER)} colorMode={colorMode} setColorMode={setColorMode} spread={spread} setSpread={setSpread} />}
          <button onClick={() => setLayersOpen(!layersOpen)} className={`mono text-[11px] px-3 py-1.5 ${glass}`}>☰ layers</button>
          <button onClick={() => { if (tour !== null) { setTour(null); setCrewOpen(true); } else setCrewOpen((o) => !o); }} className={`mono text-[11px] px-3 py-1.5 rounded-full bg-[#ffd166] text-black font-semibold`}>☺ ask your crew · {9}</button>
          <button onClick={() => setGalleryOpen(true)} className={`mono text-[11px] px-3 py-1.5 ${glass} ${step?.glow === "saved" ? "ring-2 ring-[#ffd166] shadow-[0_0_30px_rgba(255,209,102,0.4)]" : ""}`}>▦ saved graphs · {saved.length}</button>
          <div className={`hidden md:flex items-center gap-3 mono text-[10.5px] px-3 py-1.5 text-white/70 ${glass}`} title="Each line is a real relationship. Hover one for its type and confidence.">
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-[#5ea8ff]" />bigger = better lead</span>
            <span className="flex items-center gap-1"><span className="w-4 h-[2px] bg-[#ffd166]" />your warm path</span>
            <span className="flex items-center gap-1"><span className="w-4 h-[2px] bg-[#c9d2e6]/70" />works at · invested</span>
            <span className="flex items-center gap-1"><span className="w-4 h-[2px] border-t border-dashed border-[#3ee0ff]" />suggested link</span>
          </div>
        </div>
        {(() => { const ps = scene.kind === "real" ? { facts: REAL.provenance.facts, sourced: REAL.provenance.sourced, withUrl: REAL.provenance.sourced, dated: REAL.provenance.withDate, pct: REAL.provenance.pctSourced, sample: false, bySource: Object.entries(REAL.provenance.sources).map(([k, v]) => [`${k}: ${v}`, ""] as [string, string]) } : provStats(res); return (
          <span className="relative">
            <button onClick={() => setProvOpen((o) => !o)} title="Every node, link and memory carries where it came from. Click for the breakdown." className={`mono text-[10.5px] px-2 py-1.5 ${glass} text-[#8ef0b8]`}>✓ {ps.facts} facts · {ps.pct}% sourced{ps.sample ? " · sample" : ""}</button>
            {provOpen && <div className={`absolute bottom-9 left-0 w-[300px] p-3 text-[11.5px] leading-snug ${glass}`}>
              <div className="mono text-[10px] tracking-widest text-white/50 mb-1">PROVENANCE</div>
              <div className="text-white/85">{ps.sourced} of {ps.facts} facts name their source; {ps.withUrl} link to the page, {ps.dated} carry a date. Hover any line or open any node to see its source.</div>
              {ps.sample && <div className="mt-1 text-[#ffd166]/90">This is Maya&apos;s sample world: the companies and people are fictional, so their sources are too. Real data keeps the same badges with live links.</div>}
              <div className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 max-h-[180px] overflow-auto">{ps.bySource.slice(0, 14).flatMap(([k, v]) => [<span key={k} className="truncate text-white/70">{k}</span>, <span key={k + "#n"} className="mono text-white/50 text-right">{v}</span>])}</div>
            </div>}
          </span>); })()}
        <span className="relative">
          <button onClick={() => setMoreOpen((o) => !o)} className={`mono text-[11px] px-3 py-1.5 ${glass}`}>⋯ more</button>
          {moreOpen && <div onClick={() => setMoreOpen(false)} className={`absolute bottom-9 right-0 p-2 flex flex-col items-stretch gap-1.5 w-[240px] ${glass}`}>
          <button onClick={() => mv.setMin(["left", "right", "crew", "spec", "tour", "why", "impact"], !["left", "right", "crew", "spec", "tour", "why", "impact"].some((id) => mv.isMin(id)))} title="Shrink every panel to a small tab so you can see the whole graph (shortcut: H)" className={`text-left mono text-[11px] px-3 py-1.5 ${glass}`}>{["left", "right"].some((id) => mv.isMin(id)) ? "▣ show panels" : "◱ hide panels"}</button>
            <button onClick={() => setBotsOpen(true)} className={`text-left mono text-[11px] px-3 py-1.5 ${glass}`}>◉ dev bots · 9 (inside the graph)</button>
        <button onClick={() => setCypher(cypher ? null : scene.kind === "lens" ? scene.lens.cypher : showWarm ? res.warmCypher : res.cypher)} className={`text-left mono text-[11px] px-3 py-1.5 ${glass}`}>{"{ }"} cypher</button>
        <span className={`text-left mono text-[10.5px] px-2 py-1.5 ${glass} ${res.source === "neo4j" ? "text-[#4fd18b]" : "text-white/60"}`} title={res.note ?? "Live Cypher on Neo4j"}>{res.source === "neo4j" ? "● neo4j live" : "○ cached"} · {res.graph.nodes.length} nodes · {res.memories.length} memories</span>
        <button onClick={reset} className={`text-left mono text-[10.5px] px-2 py-1.5 ${glass} text-white/45 hover:text-white`} title="Back to the demo's starting state">↺ reset demo</button>
          </div>}
        </span>
      </div>
      {cypher && <pre onClick={() => setCypher(null)} className={`absolute left-5 bottom-16 w-[480px] max-h-[45%] overflow-auto mono text-[10.5px] leading-relaxed p-3 whitespace-pre cursor-pointer ${glass}`}>{cypher}</pre>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function LeadList({ res, open, name }: { res: WhyNowResult; open: (id: string) => void; name: (id: string) => string }) {
  return (
    <>
      <div className="mono text-[10px] tracking-widest text-white/50 mb-2">LEADS · CLICK TO ENTER ITS WORLD</div>
      <div className="grid gap-2">
        {res.leads.map((l, i) => {
          const w = res.warm[l.prospectId];
          return (
            <button key={l.prospectId} onClick={() => open(l.prospectId)} className={`text-left rounded-xl px-3 py-2.5 transition ${i === 0 ? "bg-[#ffd166]/[0.1] ring-1 ring-[#ffd166]/60" : "bg-white/[0.04] hover:bg-white/[0.08]"}`}>
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-[14px] leading-tight">{l.prospectName}</div>
                  <div className="text-[11px] text-white/55 mt-0.5">{money(l.round.amountUsd)} {l.round.stage} · {l.daysAgo}d ago · {l.investor.name}</div>
                </div>
                <div className="text-right"><div className="mono text-xl font-semibold leading-none" style={{ color: l.score >= 70 ? "#ffd166" : "#9fb2d6" }}>{l.score}</div><div className="mono text-[9px] text-white/40">why now</div></div>
              </div>
              <div className="flex flex-wrap gap-1 mt-2 text-[10.5px]">
                <span className="px-1.5 py-0.5 rounded-full bg-white/[0.06]">{l.shared.length} shared customer{l.shared.length > 1 ? "s" : ""}</span>
                {w && <span className="px-1.5 py-0.5 rounded-full" style={{ background: "rgba(255,179,71,0.14)", color: warmColor(w.warmth) }}>way in: {firstName(w.names[1] ?? "")} · {w.warmth.toFixed(2)}</span>}
                <span className="px-1.5 py-0.5 rounded-full bg-white/[0.06]" style={{ color: confTone(l.confidence.path) }}>conf {l.confidence.path.toFixed(2)}</span>
              </div>
            </button>
          );
        })}
        {res.excluded.map((x) => {
          const w = res.warm[x.prospectId];
          return (
            <div key={x.prospectId} className="rounded-xl px-3 py-2 bg-white/[0.03] text-[11px] text-white/45">
              <div className="text-[12.5px] text-white/60 font-semibold">{x.prospectName}</div>
              {x.round} · {x.daysAgo}d · {x.reason}
              {w && <div className="mt-1 text-[#9ff3ff]">✦ but now you have a way in: {w.names.slice(1).map(firstName).join(" → ")} ({w.warmth.toFixed(2)})</div>}
            </div>
          );
        })}
      </div>
      <div className="mt-3 text-[11px] text-white/40 leading-snug">Bigger planets score higher. Click a node to see its memories and connections. {name(res.you.id)} sits in the middle.</div>
    </>
  );
}

function WorldPanel({ res, lead, showWarm, setShowWarm, pick }: { res: WhyNowResult; lead: WhyNowLead; showWarm: boolean; setShowWarm: (b: boolean) => void; pick: (id: string) => void }) {
  const w = res.warm[lead.prospectId];
  return (
    <>
      <div className="mono text-[10px] tracking-widest text-white/50 mb-2">{lead.prospectName.toUpperCase()}</div>
      <div className="text-[12.5px] text-white/75 leading-snug">{lead.industry} · {money(lead.round.amountUsd)} {lead.round.stage}, {lead.daysAgo} days ago</div>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.05] p-0.5 mt-3">
        <button onClick={() => setShowWarm(false)} className={`mono text-[11px] rounded-md py-1 ${!showWarm ? "bg-white/15 text-white" : "text-white/55"}`}>why now</button>
        <button onClick={() => setShowWarm(true)} className={`mono text-[11px] rounded-md py-1 ${showWarm ? "bg-white/15 text-white" : "text-white/55"}`}>your way in</button>
      </div>
      {showWarm && (w ? (
        <div className="mt-3">
          <div className="flex items-baseline justify-between"><div className="text-[13px] font-semibold">Warmest path to {w.names.at(-1)}</div><div className="mono text-[18px]" style={{ color: warmColor(w.warmth) }}>{w.warmth.toFixed(2)}</div></div>
          <div className="mt-2 grid gap-1.5">
            {w.nodeIds.map((id, i) => {
              const r = res.relationships.find((x) => x.personId === id);
              return (
                <div key={id}>
                  {i > 0 && <div className="text-[10.5px] text-white/45 pl-3 border-l border-white/15 ml-1.5 py-0.5">{w.ties[i - 1]}</div>}
                  <button onClick={() => i > 0 && pick(id)} className="w-full text-left flex items-center gap-2 rounded-lg px-2 py-1.5 bg-white/[0.04] hover:bg-white/[0.09]">
                    <span className="w-2 h-2 rounded-full" style={{ background: i === 0 ? "#fff4d6" : r ? warmColor(r.warmth) : "#e6ebf5" }} />
                    <span className="text-[13px] flex-1">{w.names[i]}</span>
                    {r && <span className="mono text-[10.5px]" style={{ color: warmColor(r.warmth) }}>{r.warmth.toFixed(2)}</span>}
                  </button>
                </div>
              );
            })}
          </div>
          <div className="mt-2 text-[11px] text-white/45">Click a person to brief the AI or log a conversation.</div>
        </div>
      ) : <div className="mt-3 text-[12px] text-white/55">No warm path yet. Try the organizer or log a conversation.</div>)}
      {!showWarm && (
        <div className="mt-3 grid gap-1.5 text-[12px]">
          <Row k="Investor" v={`${lead.investor.name} (${lead.investor.role === "LED" ? "led" : "joined"})`} />
          <Row k="Also backs" v={lead.shared.map((s) => s.name).join(", ")} />
          {lead.partner && <Row k="Board seat" v={`${lead.partner.name}, ${lead.partner.title}`} />}
          {lead.buyer && <Row k="Buyer" v={`${lead.buyer.name}, ${lead.buyer.title}`} />}
        </div>
      )}
    </>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex gap-2"><span className="mono text-[10px] text-white/45 w-[70px] shrink-0 pt-0.5">{k.toUpperCase()}</span><span className="text-white/85">{v}</span></div>;

function LensPanel({ res, lens, name, pick, target, save, showCypher }: { res: WhyNowResult; lens: LensResult; name: (id: string) => string; pick: (id: string) => void; target: ReturnType<typeof targetLayout> | null; save: () => void; showCypher: () => void }) {
  const mem = new Map(res.memories.map((m) => [m.id, m]));
  return (
    <>
      <div className="flex items-center justify-between mb-1">
        <div className="mono text-[10px] tracking-widest text-white/50">CLOSEST MATCHES</div>
        <span className={`mono text-[10px] ${lens.source === "neo4j" ? "text-[#4fd18b]" : "text-white/50"}`}>{lens.source === "neo4j" ? "● full-text index" : "○ in-process"} · {lens.ms}ms</span>
      </div>
      <div className="text-[11px] text-white/45 mb-2">searched: {lens.terms.join(", ")}</div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 mb-2 text-[10.5px]">{SLICES.map((s) => <span key={s.id} className="inline-flex items-center gap-1 text-white/70"><span className="w-2 h-2 rounded-full" style={{ background: s.color }} />{s.name}</span>)}</div>
      <div className="grid gap-1.5">
        {lens.hits.map((h) => {
          const sl = target?.slice[h.nodeId] as SliceId | undefined, st = target?.strength[h.nodeId] ?? 0;
          const col = SLICES.find((s) => s.id === sl)?.color ?? "#fff";
          return (
            <button key={h.nodeId} onClick={() => pick(h.nodeId)} className="text-left rounded-xl px-2.5 py-2 bg-white/[0.04] hover:bg-white/[0.08]">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: target?.tint[h.nodeId] ?? col, boxShadow: `0 0 8px ${col}` }} />
                <span className="text-[13px] font-semibold flex-1 truncate">{name(h.nodeId)}</span>
                <span className="mono text-[10.5px] text-white/60">{st.toFixed(2)}</span>
              </div>
              <div className="text-[11px] text-white/55 mt-0.5 leading-snug">“{mem.get(h.memoryIds[0])?.text}”</div>
              <div className="text-[10.5px] mt-0.5" style={{ color: h.path.length ? "#ffcf8a" : "#ff8a8a" }}>{h.path.length ? `path: ${h.path.map((id) => firstName(name(id))).join(" → ")}` : "no path from you yet"}</div>
            </button>
          );
        })}
        {!lens.hits.length && <div className="text-[12px] text-white/55">Nothing in the memories matched. Try other words.</div>}
      </div>
      <div className="flex gap-1.5 mt-3">
        <button onClick={save} className="flex-1 mono text-[11px] rounded-lg py-1.5 bg-[#3ee0ff]/15 text-[#9ff3ff] hover:bg-[#3ee0ff]/25">★ save view</button>
        <button onClick={showCypher} className="flex-1 mono text-[11px] rounded-lg py-1.5 bg-white/[0.07] hover:bg-white/[0.14]">cypher</button>
      </div>
      <div className="mt-2 text-[10.5px] text-white/40 leading-snug">A view, not a copy: it reads the main model and writes nothing.</div>
    </>
  );
}

function OrganizerPanel({ org, name, act, openView, compact, focus = [] }: { org: OrganizerState | null; name: (id: string) => string; act: (a: string, id?: string) => void; openView: (p: Proposal) => void; compact?: boolean; focus?: string[] }) {
  void name;
  const [open, setOpen] = useState(false);
  // Proposals about what you're looking at come first.
  const inView = (p: Proposal) => (p.insight ? +focus.includes(p.insight.a) + +focus.includes(p.insight.b) : 0);
  const pending = (org?.proposals ?? []).filter((p) => p.status === "pending").sort((a, b) => inView(b) - inView(a) || (b.insight?.confidence ?? 0) - (a.insight?.confidence ?? 0));
  if (compact && !open) return (
    <button onClick={() => setOpen(true)} className="w-full p-3 flex items-center gap-2 text-left">
      <span className="w-2.5 h-2.5 rounded-full bg-[#3ee0ff]" style={{ boxShadow: "0 0 10px #3ee0ff" }} />
      <span className="text-[13px] font-semibold">Graph keepers</span>
      <span className="ml-auto mono text-[10.5px] text-[#9ff3ff]">{pending.length} waiting ▾</span>
    </button>
  );
  const icon: Record<string, string> = { scan: "◌", link: "⟷", view: "▦", idle: "·", approved: "✓", dismissed: "✕" };
  return (
    <div className="p-3">
      <div className="flex items-center gap-2">
        <span className="w-2.5 h-2.5 rounded-full bg-[#3ee0ff]" style={{ boxShadow: "0 0 10px #3ee0ff", opacity: org?.running ? 1 : 0.3 }} />
        <div className="text-[14px] font-semibold">Graph keepers</div>
        <button onClick={() => act(org?.running ? "pause" : "resume")} className="ml-auto mono text-[10.5px] px-2 py-0.5 rounded-md bg-white/[0.07] text-white/70">{org?.running ? "pause" : "resume"}</button>
      </div>
      <div className="flex flex-wrap gap-1 mt-1.5">{Object.entries(org?.keepers ?? {}).map(([k, v]) => <span key={k} className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ background: v.color + "22", color: v.color }}>{v.name.replace(" keeper", "")}</span>)}</div>
      <div className="text-[11px] text-white/50 mt-1 leading-snug">One keeper per layer reads its {org?.keyIndexSize ?? "…"} key memories and outlines links into other layers. The organizer reconciles them. Nothing is written until you approve.</div>
      {pending.length > 0 && <div className="mono text-[10px] tracking-widest text-[#9ff3ff] mt-3 mb-1.5">WAITING FOR YOU · {pending.length}</div>}
      <div className="grid gap-2">
        {pending.slice(0, 3).map((p) => (
          <div key={p.id} className="rounded-xl p-2.5 bg-[#3ee0ff]/[0.07] border border-[#3ee0ff]/30">
            <div className="flex items-center gap-1.5"><span className="mono text-[10px] text-[#9ff3ff]">{p.kind === "link" ? "NEW CONNECTION" : "NEW VIEW"}</span>{p.insight && <span className="ml-auto mono text-[10px]" style={{ color: confTone(p.insight.confidence + 0.1) }}>{p.insight.confidence.toFixed(2)}</span>}</div>
            <div className="text-[13.5px] font-semibold mt-0.5">{p.title}</div>
            <div className="text-[11.5px] text-white/70 leading-snug mt-0.5">{p.detail}</div>
            <div className="text-[10px] text-[#9fe7b8] mt-1">{p.checks.filter((c) => c.startsWith("✓")).join(" · ")}</div>
            <div className="flex gap-1.5 mt-2">
              <button onClick={() => act("approve", p.id)} className="flex-1 mono text-[11px] rounded-lg py-1 bg-[#3ee0ff] text-[#04161b] font-semibold">{p.kind === "link" ? "Approve" : "Open + save"}</button>
              {p.kind === "view" && <button onClick={() => openView(p)} className="mono text-[11px] rounded-lg px-2 py-1 bg-white/[0.08]">peek</button>}
              <button onClick={() => act("dismiss", p.id)} className="mono text-[11px] rounded-lg px-2 py-1 bg-white/[0.08] text-white/60">Dismiss</button>
            </div>
          </div>
        ))}
      </div>
      <div className="mono text-[10px] tracking-widest text-white/40 mt-3 mb-1">ACTIVITY</div>
      <div className="grid gap-1">
        {(org?.feed ?? []).slice(0, 6).map((a, i) => (
          <div key={a.id} className="flex gap-2 text-[11.5px] leading-snug" style={{ opacity: 1 - i * 0.13 }}>
            <span className="mono w-3 shrink-0" style={{ color: org?.keepers[a.keeper]?.color ?? "#3ee0ff" }}>{icon[a.kind] ?? "→"}</span><span className="text-white/75">{a.text}</span>
          </div>
        ))}
        {!org?.feed.length && <div className="text-[11.5px] text-white/40">Starting up…</div>}
      </div>
    </div>
  );
}

function NodeCard({ res, node, links, rel, close, name, onLog, onBrief, onRemember }: {
  res: WhyNowResult; node: WNNode; links: WNLink[]; rel: Relationship | null; close: () => void; name: (id: string) => string;
  onLog: (note: string, s: string) => Promise<void>; onBrief: (p: Record<string, unknown>) => Promise<void>; onRemember: (t: string) => Promise<void>;
}) {
  const [noteText, setNote] = useState("");
  const [memText, setMem] = useState("");
  const [score, setScore] = useState(rel?.userScore ?? rel?.aiScore ?? 0.5);
  const [briefText, setBrief] = useState(rel?.brief ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setScore(rel?.userScore ?? rel?.aiScore ?? 0.5); }, [rel?.userScore, rel?.aiScore]);
  const mems: Memory[] = res.memories.filter((m) => m.nodeId === node.id).sort((a, b) => keyScore(b) - keyScore(a));
  const org = links.find((l) => l.source === node.id && (l.type === "WORKS_AT" || l.type === "PARTNER_AT"));
  const wrap = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } finally { setBusy(false); } };
  const hist = rel ? [rel.conversations[0]?.scoreAfter ?? rel.aiScore, ...rel.conversations.map((c) => c.scoreAfter)] : [];
  return (
    <div className="p-3">
      <div className="flex items-start gap-2">
        <span className="w-3 h-3 rounded-full mt-1.5" style={{ background: WN_COLORS[node.label], boxShadow: `0 0 8px ${WN_COLORS[node.label]}` }} />
        <div className="flex-1 min-w-0">
          <div className="text-[16px] font-semibold leading-tight">{node.name}</div>
          <div className="text-[11.5px] text-white/55">{node.props.title ? `${node.props.title}${org ? ` · ${name(org.target)}` : ""}` : `${node.label} · ${LAYERS.find((L) => L.id === layerOf(node.label))!.name}`}</div>
          {(() => { const pv = nodeProv(node); return pv ? <div className="mt-1 inline-flex items-center gap-1 mono text-[10px] rounded-full px-2 py-0.5 bg-[#4fd18b]/12 text-[#8ef0b8]" title={pv.url ?? pv.source}>✓ {pv.url ? <a href={pv.url} target="_blank" rel="noreferrer" className="underline decoration-dotted">{pv.source}</a> : pv.source}{pv.date ? ` · ${pv.date}` : ""}{pv.sample ? " · sample" : ""}</div> : <div className="mt-1 mono text-[10px] text-[#ff9f43]">no source recorded</div>; })()}
        </div>
        <button onClick={close} className="text-white/50 hover:text-white text-[16px] leading-none">×</button>
      </div>

      {rel && (
        <div className="mt-3 rounded-xl bg-white/[0.04] p-2.5">
          <div className="flex items-baseline justify-between">
            <span className="mono text-[10px] tracking-widest text-white/50">WARMTH</span>
            <span className="mono text-[24px] font-semibold leading-none" style={{ color: warmColor(rel.warmth) }}>{rel.warmth.toFixed(2)}</span>
          </div>
          <div className="mt-2 text-[11px] flex justify-between"><span className="text-[#7fe3ad]">● your score {score.toFixed(2)}</span><span className="text-[#c7a8ff]">● AI score {rel.aiScore.toFixed(2)}</span></div>
          <input type="range" min={0} max={1} step={0.05} value={score} onChange={(e) => setScore(+e.target.value)} onMouseUp={() => wrap(() => onBrief({ userScore: score }))} onTouchEnd={() => wrap(() => onBrief({ userScore: score }))} className="w-full accent-[#4fd18b]" />
          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden"><div className="h-full bg-[#b38cff]" style={{ width: `${rel.aiScore * 100}%` }} /></div>
          <div className="text-[10.5px] text-white/45 mt-1">AI: {rel.aiWhy}. Warmth = 60% you + 40% AI, cooled after 90 quiet days.</div>
          <div className="flex flex-wrap gap-1 mt-2">
            {FEELINGS.map(([f, label]) => <button key={f} disabled={busy} onClick={() => wrap(() => onBrief({ feeling: f }))} className={`text-[11px] px-2 py-0.5 rounded-full border ${rel.feeling === f ? "bg-white/15 border-white/40" : "border-white/10 text-white/60"}`}>{label}</button>)}
          </div>
          <textarea value={briefText} onChange={(e) => setBrief(e.target.value)} onBlur={() => briefText !== rel.brief && wrap(() => onBrief({ brief: briefText }))} placeholder={`Brief the AI: how do you know ${firstName(node.name)}?`} rows={2} className="mt-2 w-full rounded-lg bg-black/30 border border-white/10 px-2 py-1.5 text-[12px] outline-none resize-none" />
        </div>
      )}

      {rel && (
        <div className="mt-2 rounded-xl bg-white/[0.04] p-2.5">
          <div className="flex items-center justify-between">
            <span className="mono text-[10px] tracking-widest text-white/50">LOG A CONVERSATION</span>
            <Spark xs={hist} />
          </div>
          <input value={noteText} onChange={(e) => setNote(e.target.value)} placeholder={`e.g. great coffee with ${firstName(node.name)}`} className="mt-1.5 w-full rounded-lg bg-black/30 border border-white/10 px-2 py-1.5 text-[12px] outline-none" />
          <div className="grid grid-cols-4 gap-1 mt-1.5">
            {SENTIMENTS.map(([s, label, c]) => <button key={s} disabled={busy} onClick={() => wrap(async () => { await onLog(noteText || `${label} conversation`, s); setNote(""); })} className="text-[11.5px] rounded-lg py-1 font-semibold disabled:opacity-40" style={{ background: c + "22", color: c, border: `1px solid ${c}55` }}>{label}</button>)}
          </div>
          <div className="mt-1.5 grid gap-0.5">
            {[...rel.conversations].reverse().slice(0, 2).map((c) => <div key={c.id} className="text-[10.5px] text-white/50">{c.daysAgo === 0 ? "today" : `${c.daysAgo}d ago`} · {c.note}{c.delta ? ` (${c.delta > 0 ? "+" : ""}${c.delta})` : ""}</div>)}
          </div>
        </div>
      )}
      {!rel && node.label === "Person" && <div className="mt-2 text-[11.5px] text-white/50">You don&apos;t know {firstName(node.name)} directly yet.</div>}

      <div className="mt-2 rounded-xl bg-white/[0.04] p-2.5">
        <div className="mono text-[10px] tracking-widest text-white/50">MEMORIES · {mems.length}</div>
        <div className="grid gap-1 mt-1.5">
          {mems.slice(0, 4).map((m, i) => (
            <div key={m.id} className="text-[11.5px] leading-snug">
              <span className={i < 3 && m.kind !== "profile" ? "text-white/90" : "text-white/55"}>{m.text}</span>
              <span className="mono text-[9.5px] text-white/35"> · {m.source}{m.daysAgo ? ` · ${m.daysAgo}d` : ""}{i < 3 && m.kind !== "profile" ? " · key" : ""}</span>
            </div>
          ))}
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (memText.trim()) void wrap(async () => { await onRemember(memText); setMem(""); }); }} className="flex gap-1 mt-2">
          <input value={memText} onChange={(e) => setMem(e.target.value)} placeholder="Remember something…" className="flex-1 rounded-lg bg-black/30 border border-white/10 px-2 py-1 text-[12px] outline-none" />
          <button disabled={busy} className="mono text-[11px] px-2 rounded-lg bg-white/10">save</button>
        </form>
      </div>

      <div className="mt-2 rounded-xl bg-white/[0.04] p-2.5">
        <div className="mono text-[10px] tracking-widest text-white/50 mb-1">CONNECTIONS · {links.length}</div>
        {links.slice(0, 8).map((l) => {
          const other = l.source === node.id ? l.target : l.source;
          return <div key={l.id} className="text-[11.5px] leading-snug"><span className="mono text-[9.5px] text-white/40">{l.type}</span> {name(other)} <span className="mono text-[9.5px]" style={{ color: l.type === "RELATED" ? "#3ee0ff" : confTone(l.confidence) }}>{l.confidence.toFixed(2)}</span></div>;
        })}
      </div>
    </div>
  );
}

function Spark({ xs }: { xs: number[] }) {
  if (xs.length < 2) return null;
  const w = 70, h = 18;
  const pts = xs.map((v, i) => `${(i / (xs.length - 1)) * w},${h - v * h}`).join(" ");
  return <svg width={w} height={h}><polyline points={pts} fill="none" stroke="#4fd18b" strokeWidth="1.5" /><circle cx={w} cy={h - xs.at(-1)! * h} r="2.5" fill="#4fd18b" /></svg>;
}

function LayersPopover({ stacked, setStacked, order, visible, setVisible, move, resetOrder, colorMode, setColorMode, spread, setSpread }: {
  stacked: boolean; setStacked: (b: boolean) => void; order: LayerId[]; visible: Record<LayerId, boolean>; setVisible: (f: (v: Record<LayerId, boolean>) => Record<LayerId, boolean>) => void; move: (id: LayerId, d: 1 | -1) => void; resetOrder: () => void;
  colorMode: "type" | "cluster"; setColorMode: (m: "type" | "cluster") => void; spread: number; setSpread: (n: number) => void;
}) {
  return (
    <div className={`absolute bottom-10 left-0 w-[260px] p-3 ${glass}`}>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.05] p-0.5 mb-2">
        {([false, true] as const).map((m) => <button key={String(m)} onClick={() => setStacked(m)} className={`mono text-[11px] rounded-md py-1 ${stacked === m ? "bg-white/15 text-white" : "text-white/55"}`}>{m ? "stacked" : "clusters"}</button>)}
      </div>
      <div className="flex items-center justify-between mb-2"><div className="mono text-[10px] tracking-widest text-white/50">{stacked ? "LAYERS · TOP TO BOTTOM" : "GROUPS · TICK 2+ TO SPIN OFF"}</div><button className="mono text-[10px] text-white/60" onClick={() => { resetOrder(); setVisible(() => ALL_LAYERS_ON); }}>all</button></div>
      {[...order].reverse().map((id) => {
        const L = LAYERS.find((x) => x.id === id)!;
        return (
          <div key={id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${visible[id] ? "bg-white/[0.05]" : "opacity-40"} mb-1`}>
            <button onClick={() => setVisible((v) => ({ ...v, [id]: !v[id] }))} className="w-3.5 h-3.5 rounded-sm border" style={{ borderColor: L.color, background: visible[id] ? L.color : "transparent" }} />
            <div className="flex-1 text-[12.5px] font-semibold">{L.name}</div>
            {stacked && <><button onClick={() => move(id, 1)} className="w-5 text-[10px]">▲</button><button onClick={() => move(id, -1)} className="w-5 text-[10px]">▼</button></>}
          </div>
        );
      })}
      {!stacked && <div className="flex flex-col gap-1 mt-1">
        {([["people", "capital"], ["people", "market"], ["capital", "market"], ["world", "capital"]] as LayerId[][]).map((pair) => (
          <button key={pair.join()} onClick={() => setVisible(() => ({ world: false, capital: false, market: false, people: false, ...Object.fromEntries(pair.map((p) => [p, true])) }))} className="text-left text-[11.5px] rounded-md px-2 py-1 bg-white/[0.04] hover:bg-white/[0.1] text-white/80">
            ⑂ {pair.map((p) => LAYERS.find((l) => l.id === p)!.name).join(" × ")}
          </button>
        ))}
      </div>}
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/[0.05] p-0.5 mt-2">
        {(["cluster", "type"] as const).map((m) => <button key={m} onClick={() => setColorMode(m)} className={`mono text-[11px] rounded-md py-1 ${colorMode === m ? "bg-white/15 text-white" : "text-white/55"}`}>{m === "cluster" ? "segment" : "node type"}</button>)}
      </div>
      {colorMode === "cluster" && <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-[10.5px] text-white/70">{CLUSTERS.map((c) => <span key={c.id} className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: c.color }} />{c.name}</span>)}</div>}
      {stacked && <button className="w-full mt-2 mono text-[11px] rounded-lg py-1.5 bg-white/[0.07]" onClick={() => setSpread(spread > 0.5 ? 0.15 : 1)}>{spread > 0.5 ? "⇣ collapse layers" : "⇡ spread layers"}</button>}
    </div>
  );
}

function ImpactPanel({ l, visible, m }: { l: WhyNowLead; visible: boolean; m: { style: React.CSSProperties; cls: string; bar: React.ReactNode; grip: { onPointerDown: (e: React.PointerEvent) => void } } }) {
  const { before, after } = l.impact;
  return (
    <div className={`absolute right-5 bottom-5 w-[330px] p-3 transition-[opacity,transform] duration-700 ${glass} ${visible ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6 pointer-events-none"} ${m.cls}`} style={{ top: "auto", ...m.style }}>
      {m.cls && m.bar}
      <div {...m.grip} className="flex items-center mb-2 cursor-grab active:cursor-grabbing select-none"><span className="mono text-[10px] tracking-widest text-white/50 flex-1">IMPACT · SAME PROSPECT, TWO WAYS IN</span>{!m.cls && <span className="[&>.mv-bar]:!m-0">{m.bar}</span>}</div>
      <div className="rounded-xl bg-white/[0.04] p-2.5 mb-2">
        <div className="flex justify-between text-[11px] text-white/50"><span>BEFORE · cold email</span><span className="mono">{(before.replyRate * 100).toFixed(0)}%*</span></div>
        <div className="text-[12px] mt-1 text-white/70">{before.timing}. {before.proof}.</div>
      </div>
      <div className="rounded-xl bg-[#4fd18b]/10 ring-1 ring-[#4fd18b]/40 p-2.5">
        <div className="flex justify-between text-[11px] text-[#7fe3ad]"><span>AFTER · {l.partner ? "warm intro" : "timed email"}</span><span className="mono">{(after.replyRate * 100).toFixed(0)}%*</span></div>
        <div className="text-[12px] mt-1">{after.from}. {after.timing}. Proof: {after.proof}.</div>
      </div>
      <div className="flex items-end justify-between mt-2">
        <div className="text-[10px] text-white/40 leading-tight">*assumed reply rates<br />{l.impact.acv}</div>
        <div className="mono text-[28px] font-semibold text-[#ffd166] leading-none">{(after.replyRate / before.replyRate).toFixed(0)}×</div>
      </div>
    </div>
  );
}

function EventPanel({ ranked, guestText, setGuestText, calendar, setCalendar, pick, planned, met }: { ranked: Ranked[]; guestText: string; setGuestText: (s: string) => void; calendar: string[] | null; setCalendar: (c: string[]) => void; pick: (id: string) => void; planned: Record<string, boolean>; met: Record<string, string> }) {
  const [draft, setDraft] = useState(guestText);
  useEffect(() => setDraft(guestText), [guestText]);
  const pasted = parseGuestList(guestText);
  const dropped = pasted.length - ranked.length;
  const onIcs = async (f: File) => {
    const text = await f.text();
    const names = [...text.matchAll(/^SUMMARY:(.*)$/gm)].map((m) => m[1].trim());
    setCalendar(names.length ? names : [HWBAY4.name]);
  };
  return (
    <>
      <div className="mono text-[10px] tracking-widest text-white/50">1 · YOUR CALENDAR</div>
      {calendar ? (
        <div className="mt-1 rounded-xl bg-white/[0.05] p-2.5">
          <div className="text-[13.5px] font-semibold">{HWBAY4.name}</div>
          <div className="text-[11px] text-white/60">{HWBAY4.time} · {HWBAY4.venue}, {HWBAY4.city} · “{HWBAY4.theme}”</div>
          <div className="text-[10.5px] text-white/45 mt-1">Public: presented by {HWBAY4_ORGS[0].name}, hosted by {HWBAY4_HOSTS[0].name} and {HWBAY4_ORGS[1].name}. <a className="underline" href={HWBAY4.url} target="_blank" rel="noreferrer">source</a></div>
          {calendar.length > 1 && <div className="text-[10.5px] text-white/45 mt-1">{calendar.length} events found in your export.</div>}
        </div>
      ) : (
        <div className="mt-1 flex gap-1.5">
          <label className="flex-1 text-center mono text-[11px] rounded-lg py-1.5 bg-white/[0.08] hover:bg-white/[0.14] cursor-pointer">import Luma .ics<input type="file" accept=".ics,text/calendar" className="hidden" onChange={(e) => e.target.files?.[0] && onIcs(e.target.files[0])} /></label>
          <button onClick={() => setCalendar([HWBAY4.name])} className="mono text-[11px] rounded-lg px-2 py-1.5 bg-white/[0.05] text-white/60">use HackwithBay 4.0</button>
        </div>
      )}
      <div className="mono text-[10px] tracking-widest text-white/50 mt-3">2 · PASTE THE GUEST LIST YOU CAN SEE</div>
      <textarea value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => setGuestText(draft)} rows={4} placeholder={"One per line, e.g.\nJamie Chen · Head of Growth at Loomstack"} className="mt-1 w-full rounded-lg bg-black/30 border border-white/10 px-2 py-1.5 text-[11.5px] outline-none resize-none" />
      <div className="flex gap-1.5">
        <button onClick={() => setGuestText(draft)} className="flex-1 mono text-[11px] rounded-lg py-1.5 bg-[#fff6e0] text-[#0b0e17] font-semibold">rank them</button>
        <button onClick={() => setGuestText(SAMPLE_GUEST_LIST)} className="mono text-[11px] rounded-lg px-2 py-1.5 bg-white/[0.06] text-white/60" title="Fictional people, for rehearsal">sample list</button>
      </div>
      <div className="text-[10px] text-white/40 mt-1 leading-snug">Ranked in your browser. Names without a headline are dropped ({Math.max(0, dropped)} so far). Nothing is saved unless you pick “plan to meet”.</div>
      {ranked.length > 0 && (
        <>
          <div className="mono text-[10px] tracking-widest text-white/50 mt-3 mb-1">3 · TOP {Math.min(10, ranked.length)} TO MEET</div>
          <div className="grid gap-1.5">
            {ranked.slice(0, 10).map((r, i) => {
              const col = EVENT_SLICES.find((s) => s.id === r.slice)!.color;
              return (
                <button key={r.id} onClick={() => pick(r.id)} className="text-left rounded-xl px-2.5 py-2 bg-white/[0.04] hover:bg-white/[0.08]">
                  <div className="flex items-center gap-2">
                    <span className="mono text-[10px] text-white/40">{i + 1}</span>
                    <span className="w-2.5 h-2.5 rounded-full" style={{ background: col }} />
                    <span className="text-[13px] font-semibold flex-1 truncate">{r.name}</span>
                    {met[r.id] ? <span className="text-[10px] text-[#ffcf8a]">met</span> : planned[r.id] ? <span className="text-[10px] text-[#9ff3ff]">planned</span> : null}
                    <span className={`mono text-[10px] px-1.5 rounded ${r.tier === "A" ? "bg-[#ffd166] text-[#1a1406]" : r.tier === "B" ? "bg-white/20" : "bg-white/5 text-white/50"}`}>{r.tier}</span>
                    <span className="mono text-[12px]">{r.score}</span>
                  </div>
                  <div className="text-[11px] text-white/55 mt-0.5 leading-snug">{r.why}</div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}

function AttendeeCard({ a, close, planned, met, plan, logMet }: { a: Ranked; close: () => void; planned: boolean; met?: string; plan: () => void; logMet: (s: string, note: string) => void }) {
  const [noteText, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  return (
    <div className="p-3">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <div className="text-[16px] font-semibold leading-tight">{a.name}</div>
          <div className="text-[11.5px] text-white/55">{a.title}{a.company ? ` · ${a.company}` : ""}</div>
        </div>
        <div className="text-right"><div className="mono text-[24px] font-semibold leading-none text-[#ffd166]">{a.score}</div><div className="mono text-[10px] text-white/50">tier {a.tier}</div></div>
        <button onClick={close} className="text-white/50 hover:text-white text-[16px] leading-none ml-1">×</button>
      </div>
      <div className="mt-2 text-[12px] text-white/80">{a.why}</div>
      <div className="grid grid-cols-4 gap-1 mt-2 text-center">
        {([["role", a.parts.role, 45], ["company", a.parts.company, 25], ["interests", a.parts.interest, 20], ["warm", a.parts.warm, 15]] as const).map(([k, v, m]) => (
          <div key={k} className="rounded-lg bg-white/[0.05] py-1"><div className="mono text-[12px]">{v}<span className="text-white/35">/{m}</span></div><div className="text-[9.5px] text-white/45">{k}</div></div>
        ))}
      </div>
      <div className="text-[10px] text-white/40 mt-1">Match confidence {a.matchConfidence.toFixed(2)} · source: {a.source === "pasted" ? "the guest list you pasted" : "public web"}</div>
      <div className="mt-3 rounded-xl bg-white/[0.04] p-2.5">
        <div className="mono text-[10px] tracking-widest text-white/50 mb-1">TALKING POINTS</div>
        {a.talkingPoints.map((t) => <div key={t} className="text-[12px] leading-snug mb-1">• {t}</div>)}
      </div>
      <div className="mt-2 rounded-xl bg-white/[0.04] p-2.5">
        <div className="flex items-center justify-between"><span className="mono text-[10px] tracking-widest text-white/50">IN-PERSON ASK (DRAFT)</span><button onClick={() => { void navigator.clipboard?.writeText(a.intro); setCopied(true); }} className="mono text-[10px] text-white/60">{copied ? "copied" : "copy"}</button></div>
        <div className="text-[12px] text-white/85 leading-snug mt-1">{a.intro}</div>
      </div>
      <button disabled={planned} onClick={plan} className="w-full mt-2 mono text-[12px] rounded-lg py-1.5 bg-[#3ee0ff] text-[#04161b] font-semibold disabled:opacity-50">{planned ? "✓ planned: saved to your main model" : "plan to meet"}</button>
      <div className="mt-2 rounded-xl bg-white/[0.04] p-2.5">
        <div className="mono text-[10px] tracking-widest text-white/50">{met ? `MET · ${met}` : "AFTER YOU MEET"}</div>
        <input value={noteText} onChange={(e) => setNote(e.target.value)} placeholder="what you talked about" className="mt-1.5 w-full rounded-lg bg-black/30 border border-white/10 px-2 py-1.5 text-[12px] outline-none" />
        <div className="grid grid-cols-4 gap-1 mt-1.5">
          {SENTIMENTS.map(([s, label, c]) => <button key={s} onClick={() => logMet(s, noteText)} className="text-[11.5px] rounded-lg py-1 font-semibold" style={{ background: c + "22", color: c, border: `1px solid ${c}55` }}>{label}</button>)}
        </div>
      </div>
    </div>
  );
}

// Real market panel: companies that just raised, newest first, each with its source.
function RealPanel({ pick, setPick }: { pick: string | null; setPick: (id: string | null) => void }) {
  const g = realGraph();
  const picked = pick ? g.nodes.find((n) => n.id === pick) : null;
  const cos = [...REAL.companies].sort((a, b) => b.round.announcedOn.localeCompare(a.round.announcedOn));
  const P = REAL.provenance;
  return (
    <div className="p-3">
      <div className="mono text-[10px] tracking-widest text-white/50">REAL COMPANIES THAT RAISED · NEWEST FIRST</div>
      <div className="text-[11px] text-white/55 mt-1 mb-2">{P.companies} companies, {P.investors} investors, {P.leaders} leaders, {P.hiringSignals} hiring signals, {P.competitors} competitors. {P.facts} facts, {P.pctSourced}% with a source link and date. People only appear at their own company; no invented relationships.</div>
      {picked && (() => { const pv = nodeProv(picked); return (
        <div className="mb-2 rounded-xl bg-white/[0.06] p-2.5 text-[12px]">
          <div className="flex justify-between"><b>{picked.name}</b><button onClick={() => setPick(null)} className="text-white/45">×</button></div>
          <div className="text-white/60">{picked.label}{picked.props.title ? ` · ${picked.props.title}` : ""}{picked.props.industry ? ` · ${picked.props.industry}` : ""}</div>
          {pv && <div className="mt-1 mono text-[10px] text-[#8ef0b8]">✓ {pv.url ? <a href={pv.url} target="_blank" rel="noreferrer" className="underline decoration-dotted">{pv.source}</a> : pv.source}{pv.date ? ` · ${pv.date}` : ""}</div>}
        </div>); })()}
      <div className="grid gap-1.5 max-h-[calc(100vh-330px)] overflow-auto pr-1">
        {cos.map((c) => (
          <div key={c.name} className="rounded-xl bg-white/[0.04] px-2.5 py-2">
            <div className="flex justify-between gap-2"><span className="font-semibold text-[13px] leading-tight">{c.name}</span><span className="mono text-[11px] text-[#ffd166] shrink-0">{c.round.amountUsdM ? `$${c.round.amountUsdM}M` : "undisclosed"}</span></div>
            <div className="text-[11px] text-white/55">{c.round.round} · {c.round.announcedOn}{c.round.leadInvestors?.[0] ? ` · led by ${c.round.leadInvestors[0]}` : ""}</div>
            <div className="text-[10.5px] text-white/45 truncate">{c.industry}{c.leaders?.length ? ` · ${c.leaders.map((l) => `${l.name} (${l.title})`).slice(0, 2).join(", ")}` : ""}</div>
            <a href={c.round.source_url} target="_blank" rel="noreferrer" className="mono text-[10px] text-[#8ef0b8] underline decoration-dotted">✓ {c.round.source}</a>
          </div>
        ))}
      </div>
    </div>
  );
}
