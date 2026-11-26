"use client";
// Layered, guided 3D why-now graph.
// Four stacked glass layers; every node lives on its layer. Guidance lives inside
// the 3D scene: light beacons ("start here"), a spotlight that dims every layer
// except the one in focus, callout bubbles pinned to nodes, and a camera that
// flies to whatever matters next. People glide toward "You" as relationships warm.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph3D, { type ForceGraphMethods } from "react-force-graph-3d";
import * as THREE from "three";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
// @ts-expect-error d3-force-3d ships no types
import { forceX, forceZ } from "d3-force-3d";
import type { WNGraph, WNLabel, WNNode } from "@/lib/whynow/engine";
import { WN_COLORS, LAYERS, CLUSTERS, layerOf, assignClusters, clusterColor, warmColor, type LayerId } from "./whynowColors";

const SIZE: Record<WNLabel, number> = { Product: 12, Prospect: 7, Customer: 7, Investor: 7, FundingRound: 5.5, Person: 4.2, Outcome: 3.8, Signal: 2.8, Competitor: 4.4, You: 9, Event: 8 };
const ALWAYS_LABELLED: WNLabel[] = ["Product", "Prospect", "Customer", "Investor", "You"];
const PATH = "#ffd166";
const GAP = 120;

type GNode = WNNode & { x?: number; y?: number; z?: number; fx?: number; fy?: number; fz?: number; bx?: number; bz?: number };
type GLink = { id: string; type: string; source: string | GNode; target: string | GNode; confidence: number; evidence: string };
interface Obj { group: THREE.Group; mesh: THREE.Mesh; core: THREE.MeshStandardMaterial; halo: THREE.Mesh; label?: THREE.Sprite; grow: number; inner?: THREE.Mesh; outer?: THREE.Mesh; r: number }

export interface Highlight {
  pathNodes: Set<string>; pathLinks: Set<string>; shownNodes: Set<string>; shownLinks: Set<string>; focus: string | null;
}
export interface CameraGoal { key: string; ids: string[]; close?: boolean }
export interface Callout { nodeId: string; title: string; body: string; tone?: "gold" | "green" | "blue" }
export interface Rel { user: number | null; ai: number; warmth: number }
/** Target layout for search views: the question sits at the centre, best matches nearest to it. */
export interface TargetLayout { title: string; pos: Record<string, { x: number; y: number; z: number }>; tint: Record<string, string>; slices: { name: string; color: string; a0: number; a1: number }[]; rings: number[]; links?: Record<string, number>; groups?: { name: string; color: string; x: number; y: number; z: number }[] }

function textSprite(text: string, o: { color: string; size: number; weight: number; bg?: string; mono?: boolean; scale?: number }) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = `${o.weight} ${o.size}px ${o.mono ? 'ui-monospace, "SF Mono", Menlo, monospace' : 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif'}`;
  ctx.font = font;
  const t = text.length > 40 ? text.slice(0, 39) + "…" : text;
  const padX = o.bg ? 16 : 4;
  const w = Math.ceil(ctx.measureText(t).width) + padX * 2;
  canvas.width = w; canvas.height = o.size + 24;
  ctx.font = font;
  if (o.bg) { ctx.fillStyle = o.bg; ctx.beginPath(); ctx.roundRect(0, 0, w, canvas.height, canvas.height / 2); ctx.fill(); }
  ctx.fillStyle = o.color; ctx.textBaseline = "middle";
  ctx.fillText(t, padX, canvas.height / 2 + 2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  const s = o.scale ?? 0.13;
  sprite.scale.set(w * s, canvas.height * s, 1);
  return sprite;
}

/** Target scene: concentric match rings, coloured "why it matched" slices, a white core for the question. */
function buildTarget(g: ForceGraphMethods<GNode, GLink>, t: TargetLayout, zoom: number) {
  const scene = g.scene();
  const grp = new THREE.Group();
  const R = Math.max(...t.rings);
  for (const s of t.slices) {
    const col = new THREE.Color(s.color);
    const wedge = new THREE.Mesh(new THREE.RingGeometry(22, R, 64, 1, s.a0, s.a1 - s.a0), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }));
    wedge.rotation.x = -Math.PI / 2; wedge.position.y = -2; grp.add(wedge);
    for (const a of [s.a0]) {
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(22 * Math.cos(a), -1.5, -22 * Math.sin(a)), new THREE.Vector3(R * Math.cos(a), -1.5, -R * Math.sin(a))]), new THREE.LineBasicMaterial({ color: 0x8a94ad, transparent: true, opacity: 0.35 }));
      grp.add(ln);
    }
    const mid = (s.a0 + s.a1) / 2;
    const lab = textSprite(s.name.toUpperCase(), { color: s.color, size: 40, weight: 800, mono: true, scale: 0.16 });
    lab.position.set((R + 34) * Math.cos(mid), 6, -(R + 34) * Math.sin(mid));
    grp.add(lab);
  }
  t.rings.forEach((r, i) => {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.5, r + 0.5, 128), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.28 - i * 0.05, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = -1; grp.add(ring);
    const lab = textSprite(["closest match", "strong", "related", "context"][i] ?? "", { color: "#c9d2e6", size: 26, weight: 500, mono: true, scale: 0.12 });
    lab.position.set(0, 0, r + 6); grp.add(lab);
  });
  // White core: the question itself.
  const core = new THREE.Mesh(new THREE.SphereGeometry(6, 32, 24), new THREE.MeshBasicMaterial({ color: 0xfff8ec }));
  const glow = new THREE.Mesh(new THREE.SphereGeometry(13, 32, 24), new THREE.MeshBasicMaterial({ color: 0xfff6e0, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false }));
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 2, 120, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  beam.position.y = 60;
  const q = textSprite(`“${t.title}”`, { color: "#fff8ec", size: 40, weight: 700, bg: "rgba(10,12,20,0.85)", scale: 0.11 });
  q.position.set(0, 128, 0);
  if (t.rings.length) grp.add(core, glow, beam, q);
  else if (t.groups) {
    for (const G of t.groups) {
      const lab = textSprite(G.name.toUpperCase(), { color: G.color, size: 40, weight: 800, mono: true, scale: 0.15 });
      lab.position.set(G.x, G.y, G.z); grp.add(lab);
    }
  } else {
    // Timeline: a "today" marker on the right and a time axis.
    const axis = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-220, -60, 0), new THREE.Vector3(220, -60, 0)]), new THREE.LineBasicMaterial({ color: 0x8a94ad, transparent: true, opacity: 0.6 }));
    const today = textSprite("TODAY", { color: "#fff6e0", size: 34, weight: 800, mono: true, scale: 0.12 }); today.position.set(200, -48, 0);
    const past = textSprite("← EARLIER", { color: "#8a94ad", size: 30, weight: 700, mono: true, scale: 0.1 }); past.position.set(-180, -48, 0);
    grp.add(axis, today, past);
  }
  scene.add(grp);
  g.cameraPosition({ x: 0, y: 300 * zoom, z: 380 * zoom }, { x: 0, y: 0, z: 0 }, 0);
  return () => { scene.remove(grp); };
}

const layerY = (order: LayerId[], id: LayerId, spread: number) => (order.indexOf(id) - (order.length - 1) / 2) * GAP * spread;
const arc = (r1: number, r2: number, frac: number) => new THREE.RingGeometry(r1, r2, 64, 1, Math.PI / 2, -Math.max(0.001, frac) * Math.PI * 2);

export default function WhyNowGraph3D(props: {
  graph: WNGraph; hl: Highlight; onPick: (n: WNNode) => void; onBackground?: () => void;
  visible: Record<LayerId, boolean>; spread: number; order: LayerId[];
  colorMode: "type" | "cluster"; scores: Record<string, number>;
  youId: string; rels: Record<string, Rel>;
  beacons: string[]; spotlight: LayerId[] | null; callout: Callout | null; camera: CameraGoal | null;
  pulse: { id: string; good: boolean; n: number } | null;
  /** Organizer agent: a light that travels along these nodes. */
  agent?: { key: string; path: string[]; color?: string } | null;
  /** Pending organizer links, drawn as dashed lines. */
  proposals?: { id: string; a: string; b: string }[];
  /** Start camera distance multiplier (smaller worlds start closer). */
  zoom?: number;
  target?: TargetLayout | null;
}) {
  const { graph, hl, onPick, onBackground, visible, spread, order, colorMode, scores, youId, rels, beacons, spotlight, callout, camera, pulse, agent = null, proposals = [], zoom = 1, target = null } = props;
  const targetRef = useRef(target); targetRef.current = target;
  const fg = useRef<ForceGraphMethods<GNode, GLink> | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);
  const calloutEl = useRef<HTMLDivElement>(null);
  const objs = useRef(new Map<string, Obj>());
  const planes = useRef(new Map<LayerId, { grp: THREE.Group; plane: THREE.MeshBasicMaterial; edge: THREE.LineBasicMaterial; label: THREE.Sprite }>());
  const beaconObjs = useRef<THREE.Object3D[]>([]);
  const pulses = useRef<{ mesh: THREE.Mesh; t0: number }[]>([]);
  const agentObj = useRef<{ grp: THREE.Group; queue: string[]; trail: THREE.Line; pts: THREE.Vector3[] } | null>(null);
  const propObjs = useRef<{ id: string; a: string; b: string; line: THREE.Line }[]>([]);
  const [size, setSize] = useState({ w: 800, h: 560 });
  const [settled, setSettled] = useState(false);
  const userMoved = useRef(false);
  const curY = useRef<Record<LayerId, number>>(Object.fromEntries(LAYERS.map((L) => [L.id, layerY(order, L.id, spread)])) as Record<LayerId, number>);
  const pull = useRef(new Map<string, number>()); // current glide toward You per person (0..1)
  const relsRef = useRef(rels); relsRef.current = rels;
  const scoresRef = useRef(scores); scoresRef.current = scores;
  const hlRef = useRef(hl); hlRef.current = hl;
  const calloutRef = useRef(callout); calloutRef.current = callout;

  const clusters = useMemo(() => assignClusters(graph.nodes, graph.links), [graph]);
  // Graph structure only changes when nodes/links change, not when warmth changes.
  const structKey = graph.nodes.map((n) => n.id).join() + "|" + graph.links.map((l) => l.id).join() + "|" + (target ? Object.entries(target.pos).map(([k, p]) => k + Math.round(p.x) + Math.round(p.z)).join() : "");
  const prevNodes = useRef(new Map<string, GNode>());
  const data = useMemo(() => {
    // Keep positions of nodes we already placed, so a new link never reshuffles the scene.
    const nodes = graph.nodes.map((n) => {
      const p = prevNodes.current.get(n.id);
      const t = target?.pos[n.id];
      if (t) return { ...n, x: t.x, y: t.y, z: t.z, fx: t.x, fy: t.y, fz: t.z, bx: t.x, bz: t.z };
      return p ? { ...n, x: p.x, y: p.y, z: p.z, fx: p.fx, fz: p.fz, bx: p.bx, bz: p.bz, fy: curY.current[layerOf(n.label)] } : { ...n, fy: curY.current[layerOf(n.label)] };
    }) as GNode[];
    prevNodes.current = new Map(nodes.map((n) => [n.id, n]));
    return { nodes, links: graph.links.map((l) => ({ ...l })) as GLink[] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structKey]);
  const nodeById = useMemo(() => new Map(data.nodes.map((n) => [n.id, n])), [data]);
  // Keep live link values (warmth/confidence) current without rebuilding the graph.
  useEffect(() => {
    const byId = new Map(graph.links.map((l) => [l.id, l]));
    for (const l of data.links) { const f = byId.get(l.id); if (f) { l.confidence = f.confidence; l.evidence = f.evidence; } }
  }, [graph, data]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scene dressing + forces.
  useEffect(() => {
    const g = fg.current;
    if (!g) return;
    const bloom = new UnrealBloomPass(new THREE.Vector2(size.w, size.h), 0.6, 0.45, 0.6);
    g.postProcessingComposer().addPass(bloom);
    const scene = g.scene();
    const starGeo = new THREE.BufferGeometry();
    const pts: number[] = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 2200; i++) {
      const r = 900 + rnd() * 900, th = rnd() * Math.PI * 2, ph = Math.acos(2 * rnd() - 1);
      pts.push(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th));
    }
    starGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0x9fb2d6, size: 1.8, sizeAttenuation: true, transparent: true, opacity: 0.75 }));
    scene.add(stars);
    const charge = g.d3Force("charge") as unknown as { strength?: (n: number) => void } | undefined;
    charge?.strength?.(-95);
    const link = g.d3Force("link") as unknown as { distance?: (fn: (l: GLink) => number) => void; strength?: (fn: (l: GLink) => number) => void } | undefined;
    link?.distance?.((l) => (["HAS_SIGNAL", "ACHIEVED", "USES"].includes(l.type) ? 26 : 34));
    link?.strength?.((l) => (l.type === "KNOWS" ? 0.05 : 0.4));
    const anchor = (n: GNode) => {
      if (n.label === "You") return { x: 0, z: 0 };
      const i = CLUSTERS.findIndex((c) => c.id === clusters.get(n.id));
      return i < 0 ? { x: 0, z: 0 } : { x: 150 * Math.cos((i * 2 * Math.PI) / 3 - Math.PI / 2), z: 150 * Math.sin((i * 2 * Math.PI) / 3 - Math.PI / 2) };
    };
    g.d3Force("cx", forceX((n: GNode) => anchor(n).x).strength((n: GNode) => (n.label === "You" ? 1 : 0.09)) as never);
    g.d3Force("cz", forceZ((n: GNode) => anchor(n).z).strength((n: GNode) => (n.label === "You" ? 1 : 0.09)) as never);
    return () => { g.postProcessingComposer().removePass(bloom); scene.remove(stars); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyPositions = useCallback(() => {
    if (targetRef.current) { fg.current?.d3ReheatSimulation(); return; }
    const you = nodeById.get(youId);
    for (const n of data.nodes) {
      n.fy = curY.current[layerOf(n.label)];
      if (n.bx === undefined) continue;
      const k = pull.current.get(n.id) ?? 0;
      n.fx = n.bx + ((you?.bx ?? 0) - n.bx) * k;
      n.fz = (n.bz ?? 0) + ((you?.bz ?? 0) - (n.bz ?? 0)) * k;
    }
    for (const [lid, p] of planes.current) p.grp.position.y = curY.current[lid] - 1;
    fg.current?.d3ReheatSimulation();
  }, [data, nodeById, youId]);

  // Glass layers, built once the layout settles. x/z are frozen afterwards.
  useEffect(() => {
    const g = fg.current;
    if (!g || !settled) return;
    const scene = g.scene();
    if (targetRef.current) return buildTarget(g, targetRef.current, zoom);
    for (const n of data.nodes) { n.bx = n.x; n.bz = n.z; n.fx = n.x; n.fz = n.z; }
    const xs = data.nodes.map((n) => n.x ?? 0), zs = data.nodes.map((n) => n.z ?? 0);
    const minX = Math.min(...xs) - 45, maxX = Math.max(...xs) + 45, minZ = Math.min(...zs) - 45, maxZ = Math.max(...zs) + 45;
    const w = maxX - minX, d = maxZ - minZ;
    for (const L of LAYERS) {
      const grp = new THREE.Group();
      const color = new THREE.Color(L.color);
      const planeMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), planeMat);
      plane.rotation.x = -Math.PI / 2;
      grp.add(plane);
      const edgeMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.6 });
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, d)), edgeMat);
      edge.rotation.x = -Math.PI / 2;
      grp.add(edge);
      const grid = new THREE.GridHelper(1, 14, color, color);
      const gm = grid.material as THREE.Material; gm.transparent = true; gm.opacity = 0.06;
      grid.scale.set(w, 1, d);
      grp.add(grid);
      for (const c of CLUSTERS) {
        const ns = data.nodes.filter((n) => clusters.get(n.id) === c.id);
        if (!ns.length) continue;
        const cx = ns.reduce((a, n) => a + (n.x ?? 0), 0) / ns.length, cz = ns.reduce((a, n) => a + (n.z ?? 0), 0) / ns.length;
        const ds = ns.map((n) => Math.hypot((n.x ?? 0) - cx, (n.z ?? 0) - cz)).sort((a, b) => a - b);
        const rad = Math.min(95, Math.max(36, ds[Math.floor(ds.length * 0.8)] ?? 0) + 14);
        const ring = new THREE.Mesh(new THREE.RingGeometry(rad - 0.6, rad, 96), new THREE.MeshBasicMaterial({ color: new THREE.Color(c.color), transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2; ring.position.set(cx - (minX + maxX) / 2, 0.5, cz - (minZ + maxZ) / 2); ring.userData.cluster = true; grp.add(ring);
      }
      const label = textSprite(L.name.toUpperCase(), { color: L.color, size: 46, weight: 800, mono: true, scale: 0.12 });
      label.position.set(-w / 2 + label.scale.x / 2 + 4, 4, d / 2 + 8);
      grp.add(label);
      const sub = textSprite(L.blurb, { color: "#c9d2e6", size: 30, weight: 500, scale: 0.09 });
      sub.position.set(-w / 2 + sub.scale.x / 2 + 4, -4, d / 2 + 8);
      grp.add(sub);
      grp.position.set((minX + maxX) / 2, curY.current[L.id] - 1, (minZ + maxZ) / 2);
      scene.add(grp);
      planes.current.set(L.id, { grp, plane: planeMat, edge: edgeMat, label });
    }
    applyPositions();
    g.cameraPosition({ x: -120 * zoom, y: 300 * zoom, z: 560 * zoom }, { x: 0, y: 0, z: 0 }, 0);
    const p = planes.current;
    return () => { for (const v of p.values()) scene.remove(v.grp); p.clear(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);

  // Animate stacking order / spread.
  useEffect(() => {
    if (!settled) return;
    const from = { ...curY.current };
    const to = Object.fromEntries(LAYERS.map((L) => [L.id, layerY(order, L.id, spread)])) as Record<LayerId, number>;
    const t0 = performance.now(), dur = 1000;
    let raf = 0;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / dur);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      for (const L of LAYERS) curY.current[L.id] = from[L.id] + (to[L.id] - from[L.id]) * e;
      applyPositions();
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [order, spread, settled, applyPositions]);

  // People glide toward You as warmth rises (and away as it cools).
  useEffect(() => {
    if (!settled) return;
    const from = new Map(pull.current);
    const target = new Map(Object.entries(rels).map(([id, r]) => [id, r.warmth * 0.62]));
    const t0 = performance.now(), dur = 1600;
    let raf = 0;
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      for (const [id, v] of target) pull.current.set(id, (from.get(id) ?? 0) + (v - (from.get(id) ?? 0)) * e);
      applyPositions();
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    // Rings: inner = your score, outer = AI score.
    for (const [id, r] of Object.entries(rels)) {
      const o = objs.current.get(id);
      if (!o?.inner || !o.outer) continue;
      o.inner.geometry.dispose(); o.inner.geometry = arc(o.r * 1.55, o.r * 1.85, r.user ?? 0);
      o.outer.geometry.dispose(); o.outer.geometry = arc(o.r * 2.05, o.r * 2.3, r.ai);
    }
    return () => cancelAnimationFrame(raf);
  }, [rels, settled, applyPositions]);

  const nodeObject = useCallback((n: GNode) => {
    const color = new THREE.Color(WN_COLORS[n.label]);
    const r = SIZE[n.label];
    const group = new THREE.Group();
    const core = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.6, roughness: 0.3, metalness: 0.15, transparent: true });
    const geo = n.label === "FundingRound" ? new THREE.OctahedronGeometry(r * 1.2) : n.label === "Investor" ? new THREE.IcosahedronGeometry(r, 0) : n.label === "Product" ? new THREE.IcosahedronGeometry(r, 3) : n.label === "You" ? new THREE.TorusKnotGeometry(r * 0.6, r * 0.2, 96, 12) : new THREE.SphereGeometry(r, 24, 16);
    const mesh = new THREE.Mesh(geo, core);
    group.add(mesh);
    const sc = n.label === "Prospect" ? scoresRef.current[n.id] : undefined;
    const grow = sc ? 1 + (sc / 100) * 1.6 : 1;
    mesh.scale.setScalar(grow);
    const halo = new THREE.Mesh(new THREE.RingGeometry(r * 1.6, r * 1.95, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(PATH), transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
    halo.rotation.x = -Math.PI / 2; halo.visible = false; halo.scale.setScalar(grow);
    group.add(halo);
    let inner: THREE.Mesh | undefined, outer: THREE.Mesh | undefined;
    const rel = relsRef.current[n.id];
    if (rel) {
      inner = new THREE.Mesh(arc(r * 1.55, r * 1.85, rel.user ?? 0), new THREE.MeshBasicMaterial({ color: new THREE.Color("#4fd18b"), transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }));
      outer = new THREE.Mesh(arc(r * 2.05, r * 2.3, rel.ai), new THREE.MeshBasicMaterial({ color: new THREE.Color("#b38cff"), transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }));
      for (const m of [inner, outer]) group.add(m);
    }
    let label: THREE.Sprite | undefined;
    if (n.label !== "Signal") {
      const txt = n.label === "You" ? `You · ${n.name}` : n.label === "Outcome" ? String(n.props.summary ?? n.name) : n.label === "Person" && n.props.title ? `${n.name} · ${n.props.title}` : n.name;
      label = textSprite(txt, { color: n.label === "You" ? "#fff4d6" : "#f2f5fb", size: 40, weight: ALWAYS_LABELLED.includes(n.label) ? 700 : 500, bg: "rgba(6,8,14,0.6)" });
      label.position.set(0, r * grow + 7, 0);
      label.visible = ALWAYS_LABELLED.includes(n.label) || !!rel;
      group.add(label);
    }
    objs.current.set(n.id, { group, mesh, core, halo, label, grow, inner, outer, r });
    return group;
  }, []);

  // Visual state: colours, spotlight, highlight, visibility.
  useEffect(() => {
    const active = hl.pathNodes.size > 0;
    const spot = spotlight ? new Set(spotlight) : null;
    for (const [id, o] of objs.current) {
      const node = nodeById.get(id);
      if (!node) continue;
      const lid = layerOf(node.label);
      o.group.visible = visible[lid];
      const tint = target?.tint[id];
      const col = new THREE.Color(tint ?? (colorMode === "cluster" && node.label !== "You" ? clusterColor(clusters.get(id)) : WN_COLORS[node.label]));
      o.core.color.copy(col); o.core.emissive.copy(col);
      const onPath = hl.pathNodes.has(id), shown = hl.shownNodes.has(id);
      const inSpot = !spot || spot.has(lid);
      const beacon = beacons.includes(id);
      let op = 0.95;
      if (active) op = shown ? 1 : onPath ? 0.3 : inSpot ? 0.16 : 0.05;
      else if (spot) op = inSpot || beacon ? 0.95 : 0.07;
      o.core.opacity = op;
      o.core.emissiveIntensity = (active && shown) || beacon ? 0.95 : 0.6;
      o.halo.visible = active && shown;
      if (target && node.label === "You") o.mesh.scale.setScalar(0.45);
      for (const ring of [o.inner, o.outer]) if (ring) ring.visible = op > 0.2;
      // Labels only where the eye should go: the path, the spotlit layer, beacons, and the few anchor nodes.
      const anchor = node.label === "Product" || node.label === "Prospect" || node.label === "You" || node.label === "Event";
      const small = graph.nodes.length <= 30 || !!target;
      if (o.label) o.label.visible = active ? shown : beacon || (spot ? inSpot && (ALWAYS_LABELLED.includes(node.label) || !!o.inner) : anchor || (small && (ALWAYS_LABELLED.includes(node.label) || !!o.inner)));
    }
    for (const [lid, p] of planes.current) {
      const on = !spot || spot.has(lid);
      p.grp.visible = visible[lid];
      p.plane.opacity = on ? (spot ? 0.1 : 0.05) : 0.015;
      p.edge.opacity = on ? 0.85 : 0.12;
      p.label.material.opacity = on ? 1 : 0.25;
      p.grp.traverse((c) => { if (c.userData.cluster) c.visible = colorMode === "cluster" && on; });
    }
  }, [hl, visible, nodeById, settled, colorMode, clusters, spotlight, beacons, target]);

  // Beacons: a column of light + expanding ground rings over "look here" nodes.
  useEffect(() => {
    const g = fg.current;
    if (!g || !settled) return;
    const scene = g.scene();
    for (const o of beaconObjs.current) scene.remove(o);
    beaconObjs.current = [];
    for (const id of beacons) {
      const n = nodeById.get(id);
      if (!n) continue;
      const grp = new THREE.Group();
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 7, 220, 24, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(PATH), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      beam.position.y = 110;
      grp.add(beam);
      for (let i = 0; i < 3; i++) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(9, 10.5, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color(PATH), transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
        ring.rotation.x = -Math.PI / 2; ring.userData.phase = i / 3; grp.add(ring);
      }
      grp.userData.nodeId = id;
      scene.add(grp);
      beaconObjs.current.push(grp);
    }
    const b = beaconObjs.current;
    return () => { for (const o of b) scene.remove(o); };
  }, [beacons, settled, nodeById]);

  // Pulse when a conversation is logged: green (warmer) or red (cooler) shockwave.
  useEffect(() => {
    const g = fg.current;
    if (!g || !pulse) return;
    const n = nodeById.get(pulse.id);
    if (!n) return;
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(new THREE.RingGeometry(6, 8, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color(pulse.good ? "#4fd18b" : "#ff5d5d"), transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.userData.nodeId = pulse.id;
      g.scene().add(m);
      pulses.current.push({ mesh: m, t0: performance.now() + i * 350 });
    }
  }, [pulse, nodeById]);

  // Organizer agent: a small bright light with a trail.
  useEffect(() => {
    const g = fg.current;
    if (!g || !settled) return;
    const scene = g.scene();
    const grp = new THREE.Group();
    const core = new THREE.Mesh(new THREE.SphereGeometry(3.2, 20, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color("#7ff7ff") }));
    const glow = new THREE.Mesh(new THREE.SphereGeometry(7, 20, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color("#3ee0ff"), transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
    grp.add(core, glow);
    const tag = textSprite("keeper", { color: "#7ff7ff", size: 30, weight: 700, mono: true, bg: "rgba(4,20,26,0.7)", scale: 0.09 });
    tag.position.set(0, 11, 0); grp.add(tag);
    grp.position.set(0, 180, 0);
    grp.visible = false;
    const trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: new THREE.Color("#3ee0ff"), transparent: true, opacity: 0.55 }));
    scene.add(grp, trail);
    agentObj.current = { grp, queue: [], trail, pts: [] };
    return () => { scene.remove(grp, trail); agentObj.current = null; };
  }, [settled]);
  useEffect(() => {
    const a = agentObj.current;
    if (!a || !agent) return;
    const path = agent.path.filter((id) => nodeById.has(id));
    if (!path.length) return;
    a.grp.visible = true;
    a.queue = [...path];
    const col = new THREE.Color(agent.color ?? "#3ee0ff");
    ((a.grp.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.copy(col).lerp(new THREE.Color("#ffffff"), 0.4);
    ((a.grp.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.copy(col);
    (a.trail.material as THREE.LineBasicMaterial).color.copy(col);
  }, [agent?.key, settled, nodeById]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pending organizer proposals: dashed cyan lines between the two nodes.
  useEffect(() => {
    const g = fg.current;
    if (!g || !settled) return;
    const scene = g.scene();
    for (const p of propObjs.current) scene.remove(p.line);
    propObjs.current = proposals.filter((p) => nodeById.has(p.a) && nodeById.has(p.b)).map((p) => {
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: new THREE.Color("#3ee0ff"), dashSize: 4, gapSize: 3, transparent: true, opacity: 0.9 }));
      scene.add(line);
      return { ...p, line };
    });
    const ps = propObjs.current;
    return () => { for (const p of ps) scene.remove(p.line); };
  }, [proposals.map((p) => p.id).join(), settled, nodeById]); // eslint-disable-line react-hooks/exhaustive-deps

  // Camera goals from the tour / selection.
  useEffect(() => {
    const g = fg.current;
    if (!g || !settled) return;
    if (!camera) { userMoved.current = false; return; }
    userMoved.current = true;
    const ns = camera.ids.map((id) => nodeById.get(id)).filter((n) => n && n.x !== undefined) as GNode[];
    if (!ns.length) return;
    const c = { x: ns.reduce((a, n) => a + n.x!, 0) / ns.length, y: ns.reduce((a, n) => a + (n.y ?? 0), 0) / ns.length, z: ns.reduce((a, n) => a + (n.z ?? 0), 0) / ns.length };
    const ext = Math.max(30, ...ns.map((n) => Math.hypot(n.x! - c.x, (n.y ?? 0) - c.y, (n.z ?? 0) - c.z)));
    const cam = g.camera().position;
    const dir = new THREE.Vector3(cam.x - c.x, 0, cam.z - c.z).normalize();
    const D = camera.close ? 210 : ext * 2.6 + 170;
    g.cameraPosition({ x: c.x + dir.x * D, y: c.y + D * (camera.close ? 0.5 : 0.42), z: c.z + dir.z * D }, c, 1500);
  }, [camera?.key, settled]); // eslint-disable-line react-hooks/exhaustive-deps

  // Per-frame: idle orbit, halo/beacon/pulse animation, callout tracking.
  useEffect(() => {
    if (!settled) return;
    let a = NaN, raf = 0;
    const tick = (t: number) => {
      const g = fg.current;
      if (g && !userMoved.current) {
        const c = { x: 0, y: 0, z: 0 };
        const cam = g.camera().position;
        const d = Math.hypot(cam.x - c.x, cam.z - c.z) || 520;
        a = (Number.isNaN(a) ? Math.atan2(cam.x - c.x, cam.z - c.z) : a) + 0.0011;
        g.cameraPosition({ x: c.x + d * Math.sin(a), y: cam.y, z: c.z + d * Math.cos(a) }, c);
      }
      const pulseK = 1 + 0.2 * Math.sin(t / 240);
      for (const [id, o] of objs.current) {
        if (o.halo.visible) o.halo.scale.setScalar(o.grow * (id === hlRef.current.focus ? pulseK * 1.3 : 1));
        if (o.grow > 1.8) o.mesh.scale.setScalar(o.grow * (1 + 0.07 * Math.sin(t / 380)));
      }
      for (const b of beaconObjs.current) {
        const n = nodeById.get(b.userData.nodeId);
        if (n) b.position.set(n.x ?? 0, n.y ?? 0, n.z ?? 0);
        b.children.forEach((ch) => {
          const mat = (ch as THREE.Mesh).material as THREE.MeshBasicMaterial;
          if (ch.userData.phase === undefined) { mat.opacity = 0.16 + 0.1 * Math.sin(t / 300); return; }
          const k = ((t / 1600 + ch.userData.phase) % 1);
          ch.scale.setScalar(1 + k * 3.2);
          mat.opacity = 0.85 * (1 - k);
        });
      }
      pulses.current = pulses.current.filter((p) => {
        const k = (performance.now() - p.t0) / 1400;
        const n = nodeById.get(p.mesh.userData.nodeId);
        if (n) p.mesh.position.set(n.x ?? 0, n.y ?? 0, n.z ?? 0);
        if (k < 0) return true;
        if (k >= 1) { fg.current?.scene().remove(p.mesh); return false; }
        p.mesh.scale.setScalar(1 + k * 7);
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - k;
        return true;
      });
      const ag = agentObj.current;
      if (ag && ag.grp.visible) {
        const target = ag.queue[0] ? nodeById.get(ag.queue[0]) : undefined;
        if (target && target.x !== undefined) {
          const tp = new THREE.Vector3(target.x, (target.y ?? 0) + 12, target.z ?? 0);
          ag.grp.position.lerp(tp, 0.06);
          if (ag.grp.position.distanceTo(tp) < 2 && ag.queue.length > 1) ag.queue.shift();
        }
        ag.grp.children[1].scale.setScalar(1 + 0.25 * Math.sin(t / 160));
        ag.pts.push(ag.grp.position.clone()); if (ag.pts.length > 60) ag.pts.shift();
        ag.trail.geometry.dispose(); ag.trail.geometry = new THREE.BufferGeometry().setFromPoints(ag.pts);
      }
      for (const p of propObjs.current) {
        const a = nodeById.get(p.a), b = nodeById.get(p.b);
        if (!a || !b) continue;
        p.line.geometry.setFromPoints([new THREE.Vector3(a.x ?? 0, a.y ?? 0, a.z ?? 0), new THREE.Vector3(b.x ?? 0, b.y ?? 0, b.z ?? 0)]);
        p.line.computeLineDistances();
        (p.line.material as THREE.LineDashedMaterial).opacity = 0.55 + 0.4 * Math.sin(t / 250);
      }
      const co = calloutRef.current, el = calloutEl.current;
      if (g && el) {
        const n = co ? nodeById.get(co.nodeId) : undefined;
        if (n && n.x !== undefined) {
          const p = g.graph2ScreenCoords(n.x, n.y ?? 0, n.z ?? 0);
          el.style.transform = `translate(${p.x}px, ${p.y}px)`;
          el.style.opacity = "1";
        } else el.style.opacity = "0";
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [settled, nodeById]);

  const end = (x: string | GNode) => (typeof x === "string" ? nodeById.get(x) : x);
  const linkOn = (l: GLink) => { const a = end(l.source), b = end(l.target); return !!a && !!b && visible[layerOf(a.label)] && visible[layerOf(b.label)]; };
  const active = hl.pathLinks.size > 0;
  const confColor = (c: number) => (c >= 0.85 ? PATH : c >= 0.75 ? "#ffb347" : "#ff7a59");
  const isYouLink = (l: GLink) => l.type === "KNOWS" && (end(l.source)?.label === "You" || end(l.target)?.label === "You");
  const toneBorder = callout?.tone === "green" ? "#4fd18b" : callout?.tone === "blue" ? "#5ea8ff" : PATH;

  return (
    <div ref={box} className="absolute inset-0" onPointerDown={() => { userMoved.current = true; }}>
      <ForceGraph3D<GNode, GLink>
        ref={fg}
        width={size.w}
        height={size.h}
        graphData={data}
        backgroundColor="#03040a"
        showNavInfo={false}
        nodeThreeObject={nodeObject}
        nodeLabel={(n) => `<div style="font:12px ui-sans-serif;padding:5px 7px;background:#0d1018;border:1px solid #2a3040;border-radius:6px;color:#e9edf5"><b>${n.name}</b><br/><span style="color:${WN_COLORS[n.label]}">:${n.label}</span>${n.props.title ? " · " + n.props.title : ""}</div>`}
        linkVisibility={linkOn}
        linkColor={(l) => {
          if (active) return hl.shownLinks.has(l.id) ? (l.type === "KNOWS" ? warmColor(l.confidence) : confColor(l.confidence)) : hl.pathLinks.has(l.id) ? "rgba(255,209,102,0.22)" : "rgba(120,135,165,0.05)";
          if (target?.links) { const w = target.links[l.id]; return w === undefined ? "rgba(120,135,165,0.04)" : w === 1 ? "#fff3c4" : `rgba(235,240,255,${(0.25 + 0.6 * w).toFixed(2)})`; }
          if (isYouLink(l)) return warmColor(l.confidence);
          if (l.type === "RELATED") return "#3ee0ff";
          if (spotlight) return "rgba(120,135,165,0.07)";
          return "rgba(160,175,205,0.3)";
        }}
        linkWidth={(l) => (hl.shownLinks.has(l.id) ? 0.6 + 2.2 * l.confidence : target?.links ? (target.links[l.id] === 1 ? 1.8 : target.links[l.id] !== undefined ? 0.4 + 1.2 * target.links[l.id] : 0) : isYouLink(l) ? 0.3 + 1.6 * l.confidence : l.type === "RELATED" ? 1.4 : 0)}
        linkOpacity={0.9}
        linkDirectionalParticles={(l) => (target?.links?.[l.id] === 1 && !active ? 3 : hl.shownLinks.has(l.id) ? Math.round(2 + 5 * l.confidence) : isYouLink(l) && l.confidence > 0.45 ? 2 : 0)}
        linkDirectionalParticleWidth={3}
        linkDirectionalParticleSpeed={0.012}
        linkDirectionalParticleColor={(l) => (l.type === "KNOWS" ? "#ffe0b0" : "#fff3c4")}
        linkLabel={(l) => `<div style="font:11px ui-monospace;padding:4px 6px;background:#0d1018;border:1px solid #2a3040;border-radius:6px;color:#e9edf5"><span style="color:#ffd166">${l.type}</span> · ${l.type === "KNOWS" ? "warmth" : "confidence"} ${l.confidence.toFixed(2)}<br/><span style="color:#8b93a7">${l.evidence}</span></div>`}
        onNodeClick={(n) => onPick(n)}
        onBackgroundClick={() => onBackground?.()}
        enableNodeDrag={false}
        warmupTicks={260}
        cooldownTicks={1}
        onEngineStop={() => { if (!settled) setSettled(true); }}
      />
      {/* Callout pinned to a node: "look here". */}
      <div ref={calloutEl} className="pointer-events-none absolute left-0 top-0" style={{ opacity: 0, display: callout ? "block" : "none" }}>
        {callout && (
          <div className="relative" style={{ transform: "translate(18px, calc(-100% - 18px))" }}>
            <svg width="40" height="40" className="absolute -left-[18px] bottom-[-18px] overflow-visible"><line x1="0" y1="40" x2="22" y2="18" stroke={toneBorder} strokeWidth="1.5" /><circle cx="0" cy="40" r="4" fill={toneBorder} /></svg>
            <div className="ml-4 max-w-[280px] rounded-xl border bg-[#0b0e17]/90 backdrop-blur px-3 py-2 text-[#e9edf5] shadow-[0_0_30px_rgba(255,209,102,0.15)]" style={{ borderColor: toneBorder }}>
              <div className="text-[13.5px] font-semibold leading-snug" style={{ color: toneBorder }}>{callout.title}</div>
              <div className="text-[12.5px] leading-snug text-white/85 mt-0.5">{callout.body}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
