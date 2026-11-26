// Cluster view: the main model as floating groups instead of stacked layers.
//   Each group (Who you know, Who funds them, Companies to sell to, Your customers)
//   is a 3D cloud around its own anchor; You sit in the middle.
//   Pick two or more groups to spin off a focused graph of just those groups and
//   the relationships between them (e.g. Who you know × Who funds them).
// @ts-expect-error no types
import { forceSimulation, forceLink, forceManyBody, forceX, forceY, forceZ } from "d3-force-3d";
import type { WNGraph } from "@/lib/whynow/engine";
import type { TargetLayout } from "./WhyNowGraph3D";
import { LAYERS, WN_COLORS, layerOf, type LayerId } from "./whynowColors";
import { LINK_PRIORITY, pastel } from "./whynowTarget";

export interface ClusterView { graph: WNGraph; target: TargetLayout; groups: LayerId[]; cross: number }
type CNode = { id: string; g: LayerId | "you"; x?: number; y?: number; z?: number; fx?: number; fy?: number; fz?: number };
const cache = new Map<string, ClusterView>();

/** Anchors on a circle; two groups sit side by side so the bridge between them reads left to right. */
function anchors(groups: LayerId[], R: number): Record<string, { x: number; z: number }> {
  const out: Record<string, { x: number; z: number }> = {};
  groups.forEach((g, i) => {
    const a = groups.length === 2 ? (i === 0 ? Math.PI : 0) : (i * 2 * Math.PI) / groups.length + Math.PI / 2;
    out[g] = { x: R * Math.cos(a), z: -R * Math.sin(a) };
  });
  return out;
}

export function clusterView(full: WNGraph, youId: string, groups: LayerId[] = LAYERS.map((l) => l.id)): ClusterView {
  const key = groups.join() + "|" + full.nodes.length + "|" + full.links.length;
  const hit = cache.get(key);
  if (hit) return hit;
  const spin = groups.length < LAYERS.length;
  const inG = new Set(groups);
  // In a spin-off keep only nodes of the chosen groups, plus You.
  let nodes = full.nodes.filter((n) => n.id === youId || inG.has(layerOf(n.label)));
  const ids0 = new Set(nodes.map((n) => n.id));
  let links = full.links.filter((l) => ids0.has(l.source) && ids0.has(l.target));
  if (spin) {
    // Drop nodes with no link into another chosen group: the spin-off is about the relationships between groups.
    const grp = new Map(nodes.map((n) => [n.id, n.id === youId ? "you" : layerOf(n.label)]));
    const bridged = new Set<string>([youId]);
    for (const l of links) if (grp.get(l.source) !== grp.get(l.target)) { bridged.add(l.source); bridged.add(l.target); }
    // Keep one hop of context inside a group so a bridge node isn't floating alone (e.g. an investor's round).
    for (const l of links) if (bridged.has(l.source) || bridged.has(l.target)) { if (grp.get(l.source) === grp.get(l.target)) { bridged.add(l.source); bridged.add(l.target); } }
    nodes = nodes.filter((n) => bridged.has(n.id));
    const ids = new Set(nodes.map((n) => n.id));
    links = links.filter((l) => ids.has(l.source) && ids.has(l.target));
  }
  const R = spin && groups.length === 2 ? 150 : 175;
  const A = anchors(groups, R);
  const groupOf = (id: string, label: string) => (id === youId ? "you" : layerOf(label as never));
  const sim: CNode[] = nodes.map((n) => {
    const g = groupOf(n.id, n.label);
    return g === "you" ? { id: n.id, g, fx: 0, fy: 30, fz: 0 } : { id: n.id, g, x: A[g].x + (Math.random() - 0.5) * 40, y: (Math.random() - 0.5) * 40, z: A[g].z + (Math.random() - 0.5) * 40 };
  });
  const byId = new Map(sim.map((n) => [n.id, n]));
  const simLinks = links.map((l) => ({ source: l.source, target: l.target, cross: byId.get(l.source)!.g !== byId.get(l.target)!.g }));
  const s = forceSimulation(sim, 3)
    .force("link", forceLink(simLinks).id((d: CNode) => d.id).distance((l: { cross: boolean }) => (l.cross ? 90 : 26)).strength((l: { cross: boolean }) => (l.cross ? 0.02 : 0.35)))
    .force("charge", forceManyBody().strength(-48).distanceMax(160))
    .force("x", forceX((n: CNode) => (n.g === "you" ? 0 : A[n.g].x)).strength(0.16))
    .force("y", forceY(0).strength(0.08))
    .force("z", forceZ((n: CNode) => (n.g === "you" ? 0 : A[n.g].z)).strength(0.16))
    .stop();
  for (let i = 0; i < 320; i++) s.tick();

  const pos: TargetLayout["pos"] = {}, tint: TargetLayout["tint"] = {};
  for (const n of sim) pos[n.id] = { x: n.x ?? 0, y: n.y ?? 0, z: n.z ?? 0 };
  for (const n of nodes) {
    const g = groupOf(n.id, n.label);
    const L = LAYERS.find((x) => x.id === g);
    // Group colour for the main type of each group, a paler shade for the supporting types.
    tint[n.id] = g === "you" ? "#fff4d6" : L!.labels[0] === n.label || n.label === "Prospect" || n.label === "Investor" ? L!.color : pastel(L!.color, 0.45);
    if (n.label === "Product") tint[n.id] = WN_COLORS.Product;
  }
  // Links: every link between groups (that's the point of the view), and at most 2 per node inside a group.
  const out: Record<string, number> = {};
  const deg = new Map<string, number>();
  let cross = 0;
  const ranked = [...links].sort((a, b) => (LINK_PRIORITY[b.type] ?? 0.3) * b.confidence - (LINK_PRIORITY[a.type] ?? 0.3) * a.confidence);
  for (const l of ranked) {
    if (l.type === "HAS_SIGNAL") continue;
    const isCross = byId.get(l.source)!.g !== byId.get(l.target)!.g;
    if (isCross && spin) { out[l.id] = 0.9; cross++; continue; }
    // Full view: only the strongest bridges between groups, 2 per node, so the groups stay readable.
    if (isCross) {
      if ((deg.get("x" + l.source) ?? 0) >= 2 || (deg.get("x" + l.target) ?? 0) >= 2) continue;
      out[l.id] = 0.35; cross++;
      deg.set("x" + l.source, (deg.get("x" + l.source) ?? 0) + 1); deg.set("x" + l.target, (deg.get("x" + l.target) ?? 0) + 1);
      continue;
    }
    if ((deg.get(l.source) ?? 0) >= 2 || (deg.get(l.target) ?? 0) >= 2) continue;
    out[l.id] = 0.3;
    deg.set(l.source, (deg.get(l.source) ?? 0) + 1); deg.set(l.target, (deg.get(l.target) ?? 0) + 1);
  }
  // Warm links from You always read as warm paths.
  for (const l of links) if ((l.source === youId || l.target === youId) && (l.type === "KNOWS" || l.type === "RELATED") && l.confidence >= 0.5) out[l.id] = 1;
  const names = groups.map((g) => LAYERS.find((x) => x.id === g)!.name);
  const view: ClusterView = {
    graph: { nodes, links },
    groups, cross,
    target: {
      title: spin ? names.join(" × ") : "Main model",
      pos, tint, rings: [], slices: [], links: out,
      groups: groups.map((g) => { const L = LAYERS.find((x) => x.id === g)!; const ns = sim.filter((n) => n.g === g); const top = Math.max(20, ...ns.map((n) => n.y ?? 0)); return { name: L.name, color: L.color, x: A[g].x, y: top + 34, z: A[g].z }; }),
    },
  };
  cache.set(key, view);
  return view;
}
