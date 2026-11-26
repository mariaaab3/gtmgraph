// Scene builder for the Bevy renderer. Pure: same inputs as WhyNowGraph3D,
// output matches the Rust `Scene` struct in bevygraph/src/lib.rs.
// @ts-expect-error no types
import { forceSimulation, forceLink, forceManyBody, forceX, forceZ } from "d3-force-3d";
import type { WNGraph, WNLabel, WNNode } from "./engine";
import type { Highlight, Callout, CameraGoal, Rel, TargetLayout } from "@/components/WhyNowGraph3D";
import { WN_COLORS, LAYERS, CLUSTERS, layerOf, assignClusters, clusterColor, warmColor, type LayerId } from "@/components/whynowColors";

export interface SNode { id: string; name: string; pos: [number, number, number]; color: string; size: number; label: boolean; opacity: number; halo: boolean; glow: number }
export interface SLink { a: string; b: string; color: string }
export interface SPlane { center: [number, number, number]; size: [number, number]; color: string; label: string; opacity: number }
export interface SRing { radius: number; color: string }
export interface SSlice { a0: number; a1: number; radius: number; color: string; label: string }
export interface SCallout { node: string; title: string; body: string; color: string }
export interface SCam { target: [number, number, number]; dist: number; pitch: number; key: string; orbit: boolean }
export interface Scene {
  nodes: SNode[]; links: SLink[]; planes: SPlane[]; rings: SRing[]; slices: SSlice[]; beacons: string[];
  callout: SCallout | null; core: string | null; camera: SCam | null; agent: [string, string] | null;
}

export interface SceneInput {
  graph: WNGraph; hl: Highlight; visible: Record<LayerId, boolean>; spread: number; order: LayerId[];
  colorMode: "type" | "cluster"; scores: Record<string, number>; youId: string; rels: Record<string, Rel>;
  beacons: string[]; spotlight: LayerId[] | null; callout: Callout | null; camera: CameraGoal | null;
  target?: TargetLayout | null; agent?: { key: string; path: string[]; color?: string } | null; cameraFallbackKey?: string;
}

const SIZE: Record<WNLabel, number> = { Product: 12, Prospect: 7, Customer: 7, Investor: 7, FundingRound: 5.5, Person: 4.2, Outcome: 3.8, Signal: 2.8, Competitor: 4.4, You: 9, Event: 8 };
const ALWAYS_LABELLED: WNLabel[] = ["Product", "Prospect", "Customer", "Investor", "You"];
const PATH = "#ffd166";
const GAP = 120;
const layerY = (order: LayerId[], id: LayerId, spread: number) => (order.indexOf(id) - (order.length - 1) / 2) * GAP * spread;

/** Any CSS colour we emit (#rgb, #rrggbb, rgb(), rgba()) → #rrggbbaa, optionally scaled alpha. */
export function toHex8(c: string, alphaMul = 1): string {
  let r = 255, g = 255, b = 255, a = 1;
  const s = c.trim();
  const m = s.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const p = m[1].split(",").map((x) => parseFloat(x));
    [r, g, b] = p; a = p[3] ?? 1;
  } else if (s.startsWith("#")) {
    let h = s.slice(1);
    if (h.length === 3) h = h.split("").map((x) => x + x).join("");
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  }
  a = Math.max(0, Math.min(1, a * alphaMul));
  const x = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
  return `#${x(r)}${x(g)}${x(b)}${x(a * 255)}`;
}
const alphaOf = (hex8: string) => parseInt(hex8.slice(7, 9), 16) / 255;

type LNode = { id: string; label: WNLabel; x?: number; y?: number; z?: number; fy?: number };
const layoutCache = new Map<string, Map<string, { x: number; z: number }>>();

/** Layered force layout (x/z only; y is set per layer), cached per structure. */
function layeredXZ(graph: WNGraph, clusters: Map<string, string>): Map<string, { x: number; z: number }> {
  const key = graph.nodes.map((n) => n.id).join() + "|" + graph.links.map((l) => l.id).join();
  const hit = layoutCache.get(key);
  if (hit) return hit;
  const nodes: LNode[] = graph.nodes.map((n) => ({ id: n.id, label: n.label, fy: layerY(LAYERS.map((L) => L.id), layerOf(n.label), 1) }));
  const ids = new Set(nodes.map((n) => n.id));
  const links = graph.links.filter((l) => ids.has(l.source) && ids.has(l.target)).map((l) => ({ source: l.source, target: l.target, type: l.type }));
  const anchor = (n: LNode) => {
    if (n.label === "You") return { x: 0, z: 0 };
    const i = CLUSTERS.findIndex((c) => c.id === clusters.get(n.id));
    return i < 0 ? { x: 0, z: 0 } : { x: 150 * Math.cos((i * 2 * Math.PI) / 3 - Math.PI / 2), z: 150 * Math.sin((i * 2 * Math.PI) / 3 - Math.PI / 2) };
  };
  const sim = forceSimulation(nodes, 3)
    .force("link", forceLink(links).id((d: LNode) => d.id)
      .distance((l: { type: string }) => (["HAS_SIGNAL", "ACHIEVED", "USES"].includes(l.type) ? 26 : 34))
      .strength((l: { type: string }) => (l.type === "KNOWS" ? 0.05 : 0.4)))
    .force("charge", forceManyBody().strength(-95))
    .force("cx", forceX((n: LNode) => anchor(n).x).strength((n: LNode) => (n.label === "You" ? 1 : 0.09)))
    .force("cz", forceZ((n: LNode) => anchor(n).z).strength((n: LNode) => (n.label === "You" ? 1 : 0.09)))
    .stop();
  for (let i = 0; i < 300; i++) sim.tick();
  const out = new Map(nodes.map((n) => [n.id, { x: n.x ?? 0, z: n.z ?? 0 }]));
  layoutCache.set(key, out);
  return out;
}

/** Bevy's default font has no curly quotes, middle dots, arrows or dashes: swap in ASCII. */
const glyphs = (t: string) => t.replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(/\u00b7/g, "-").replace(/[\u2013\u2014]/g, "-").replace(/\u2192/g, "->").replace(/\u2194/g, "<->").replace(/\u2026/g, "...");

export function buildScene(input: SceneInput): Scene {
  const { graph, hl, visible, spread, order, colorMode, scores, youId, rels, beacons, spotlight, callout, camera, target = null, agent = null, cameraFallbackKey = "default" } = input;
  const clusters = assignClusters(graph.nodes, graph.links);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const pos = new Map<string, [number, number, number]>();

  if (target) {
    for (const n of graph.nodes) { const p = target.pos[n.id]; pos.set(n.id, p ? [p.x, p.y, p.z] : [0, 0, 0]); }
  } else {
    const xz = layeredXZ(graph, clusters);
    const you = xz.get(youId);
    for (const n of graph.nodes) {
      const p = xz.get(n.id) ?? { x: 0, z: 0 };
      const k = rels[n.id] ? rels[n.id].warmth * 0.62 : 0;
      const x = you ? p.x + (you.x - p.x) * k : p.x;
      const z = you ? p.z + (you.z - p.z) * k : p.z;
      pos.set(n.id, [x, layerY(order, layerOf(n.label), spread), z]);
    }
  }

  const active = hl.pathNodes.size > 0;
  const spot = spotlight ? new Set(spotlight) : null;
  const small = graph.nodes.length <= 30 || !!target;
  const isVisible = (n: WNNode) => !!target || visible[layerOf(n.label)];

  const nodes: SNode[] = [];
  for (const n of graph.nodes) {
    if (!isVisible(n)) continue;
    const lid = layerOf(n.label);
    const col = target?.tint[n.id] ?? (colorMode === "cluster" && n.label !== "You" ? clusterColor(clusters.get(n.id)) : WN_COLORS[n.label]);
    const onPath = hl.pathNodes.has(n.id), shown = hl.shownNodes.has(n.id);
    const inSpot = !spot || spot.has(lid);
    const beacon = beacons.includes(n.id);
    let op = 0.95;
    if (active) op = shown ? 1 : onPath ? 0.3 : inSpot ? 0.16 : 0.05;
    else if (spot) op = inSpot || beacon ? 0.95 : 0.07;
    const anchor = n.label === "Product" || n.label === "Prospect" || n.label === "You" || n.label === "Event";
    const hasRel = !!rels[n.id];
    const label = n.label === "Signal" ? false : active ? shown : beacon || (spot ? inSpot && (ALWAYS_LABELLED.includes(n.label) || hasRel) : anchor || (small && (ALWAYS_LABELLED.includes(n.label) || hasRel)));
    const sc = n.label === "Prospect" ? scores[n.id] : undefined;
    const grow = sc ? 1 + (sc / 100) * 1.6 : 1;
    const size = SIZE[n.label] * grow * (target && n.label === "You" ? 0.45 : 1);
    const name = n.label === "You" ? `You - ${n.name}` : n.label === "Outcome" ? String(n.props.summary ?? n.name) : n.label === "Person" && n.props.title ? `${n.name} - ${n.props.title}` : n.name;
    nodes.push({ id: n.id, name: glyphs(name), pos: pos.get(n.id)!, color: toHex8(col), size, label, opacity: op, halo: active && shown, glow: (active && shown) || beacon ? 0.6 : 0 });
  }
  const shownIds = new Set(nodes.map((n) => n.id));

  const confColor = (c: number) => (c >= 0.85 ? PATH : c >= 0.75 ? "#ffb347" : "#ff7a59");
  const links: SLink[] = [];
  for (const l of graph.links) {
    if (!shownIds.has(l.source) || !shownIds.has(l.target)) continue;
    const a = byId.get(l.source), b = byId.get(l.target);
    const isYou = l.type === "KNOWS" && (a?.label === "You" || b?.label === "You");
    let c: string;
    const tw = target?.links?.[l.id];
    if (target?.links && !active) c = tw === undefined ? "rgba(0,0,0,0)" : tw === 1 ? "#fff3c4" : `rgba(235,240,255,${(0.25 + 0.6 * tw).toFixed(2)})`;
    else if (active) c = hl.shownLinks.has(l.id) ? (l.type === "KNOWS" ? warmColor(l.confidence) : confColor(l.confidence)) : hl.pathLinks.has(l.id) ? "rgba(255,209,102,0.22)" : "rgba(120,135,165,0.05)";
    else if (isYou) c = warmColor(l.confidence);
    else if (l.type === "RELATED") c = "#3ee0ff";
    else if (spot) c = "rgba(120,135,165,0.07)";
    else c = l.type === "HAS_SIGNAL" ? "rgba(0,0,0,0)" : "rgba(160,175,205,0.16)";
    const hex = toHex8(c);
    if (alphaOf(hex) < 0.06) continue;
    links.push({ a: l.source, b: l.target, color: hex });
  }

  const planes: SPlane[] = [];
  if (!target && nodes.length) {
    const xs = nodes.map((n) => n.pos[0]), zs = nodes.map((n) => n.pos[2]);
    const minX = Math.min(...xs) - 45, maxX = Math.max(...xs) + 45, minZ = Math.min(...zs) - 45, maxZ = Math.max(...zs) + 45;
    for (const L of LAYERS) {
      if (!visible[L.id]) continue;
      planes.push({ center: [(minX + maxX) / 2, layerY(order, L.id, spread), (minZ + maxZ) / 2], size: [maxX - minX, maxZ - minZ], color: toHex8(L.color), label: L.name, opacity: !spot || spot.has(L.id) ? 1 : 0.2 });
    }
  }

  let rings: SRing[] = [], slices: SSlice[] = [], core: string | null = null;
  if (target) {
    rings = target.rings.map((r) => ({ radius: r, color: "#ffffffff" }));
    const R = Math.max(0, ...target.rings);
    slices = target.slices.map((s) => ({ a0: s.a0, a1: s.a1, radius: R, color: toHex8(s.color), label: s.name }));
    if (target.rings.length) core = glyphs(target.title);
    // Cluster view: a floating title over each group (a zero-size plane carries just its label).
    for (const G of target.groups ?? []) planes.push({ center: [G.x, G.y, G.z], size: [0.01, 0.01], color: toHex8(G.color), label: glyphs(G.name), opacity: 1 });
  }

  let cam: SCam;
  const goal = camera ? camera.ids.map((id) => pos.get(id)).filter(Boolean) as [number, number, number][] : [];
  if (camera && goal.length) {
    const c: [number, number, number] = [0, 1, 2].map((i) => goal.reduce((s, p) => s + p[i], 0) / goal.length) as [number, number, number];
    const ext = Math.max(30, ...goal.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2])));
    cam = { key: camera.key, target: c, dist: camera.close ? 210 : ext * 2.6 + 170, pitch: 0.5, orbit: false };
  } else {
    cam = { key: cameraFallbackKey, target: [0, 0, 0], dist: target ? 520 : 640, pitch: 0.55, orbit: true };
  }

  const toneColor = callout?.tone === "green" ? "#4fd18b" : callout?.tone === "blue" ? "#5ea8ff" : PATH;
  const agentNode = agent?.path.filter((id) => shownIds.has(id)).at(-1);

  return {
    nodes, links, planes, rings, slices,
    beacons: beacons.filter((b) => shownIds.has(b)),
    callout: callout && shownIds.has(callout.nodeId) ? { node: callout.nodeId, title: glyphs(callout.title), body: glyphs(callout.body), color: toneColor } : null,
    core, camera: cam,
    agent: agentNode ? [agentNode, agent?.color ?? "#3ee0ff"] : null,
  };
}
