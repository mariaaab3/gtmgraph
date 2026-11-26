"use client";
// Bevy (WebAssembly) renderer for the graph. Same props as WhyNowGraph3D; the
// page sends a scene (see lib/whynow/scene.ts) and Bevy animates between forms.
import { useEffect, useMemo, useRef, useState } from "react";
import type { WNGraph, WNNode } from "@/lib/whynow/engine";
import { buildScene } from "@/lib/whynow/scene";
import type { Highlight, Callout, CameraGoal, Rel, TargetLayout } from "./WhyNowGraph3D";
import type { LayerId } from "./whynowColors";

interface BevyMod { default: (wasm: string) => Promise<unknown>; start: (canvas: string) => void; set_scene: (json: string) => void }
let modPromise: Promise<BevyMod> | null = null;
function loadBevy(): Promise<BevyMod> {
  if (modPromise) return modPromise;
  modPromise = (async () => {
    // Hosted static build: files sit next to the page and the wasm ships gzipped (decompressed here).
    const hosted = process.env.NEXT_PUBLIC_STATIC === "1";
    const base = hosted ? new URL("bevy/", document.baseURI).href : "/bevy/";
    const mod = (await import(/* webpackIgnore: true */ base + "gtm_graph.js")) as BevyMod;
    if (hosted) {
      const gz = await fetch(base + "gtm_graph_bg.wasm.gz");
      const body = gz.body!.pipeThrough(new DecompressionStream("gzip"));
      await (mod.default as unknown as (m: { module_or_path: Response }) => Promise<unknown>)({ module_or_path: new Response(body, { headers: { "Content-Type": "application/wasm" } }) });
    } else await mod.default("/bevy/gtm_graph_bg.wasm");
    try { mod.start("#bevy-canvas"); } catch (e) { if (!String((e as Error)?.message ?? e).includes("control flow")) throw e; }
    return mod;
  })();
  return modPromise;
}

declare global { interface Window { gtmGraphPick?: (id: string) => void } }

export default function BevyGraph(props: {
  graph: WNGraph; hl: Highlight; onPick: (n: WNNode) => void; onBackground?: () => void;
  visible: Record<LayerId, boolean>; spread: number; order: LayerId[];
  colorMode: "type" | "cluster"; scores: Record<string, number>;
  youId: string; rels: Record<string, Rel>;
  beacons: string[]; spotlight: LayerId[] | null; callout: Callout | null; camera: CameraGoal | null;
  pulse?: { id: string; good: boolean; n: number } | null;
  agent?: { key: string; path: string[]; color?: string } | null;
  proposals?: { id: string; a: string; b: string }[];
  zoom?: number; target?: TargetLayout | null; viewKey?: string;
}) {
  const { graph, onPick, onBackground } = props;
  const [mod, setMod] = useState<BevyMod | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const nodeById = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const pickRef = useRef({ onPick, onBackground, nodeById });
  pickRef.current = { onPick, onBackground, nodeById };

  useEffect(() => {
    let alive = true;
    loadBevy().then((m) => { if (alive) setMod(m); }).catch((e) => { if (alive) setErr(String(e?.message ?? e)); });
    window.gtmGraphPick = (id: string) => {
      const r = pickRef.current;
      const n = id ? r.nodeById.get(id) : undefined;
      if (n) r.onPick(n); else r.onBackground?.();
    };
    return () => { alive = false; };
  }, []);

  const json = useMemo(() => JSON.stringify(buildScene({
    graph: props.graph, hl: props.hl, visible: props.visible, spread: props.spread, order: props.order, colorMode: props.colorMode,
    scores: props.scores, youId: props.youId, rels: props.rels, beacons: props.beacons, spotlight: props.spotlight,
    callout: props.callout, camera: props.camera, target: props.target ?? null, agent: props.agent ?? null, cameraFallbackKey: props.viewKey ?? "default",
  })), [props.graph, props.hl, props.visible, props.spread, props.order, props.colorMode, props.scores, props.youId, props.rels, props.beacons, props.spotlight, props.callout, props.camera, props.target, props.agent, props.viewKey]);

  useEffect(() => { if (mod) mod.set_scene(json); }, [mod, json]);
  // Bevy's window may not be ready on the very first frame: send once more.
  useEffect(() => {
    if (!mod) return;
    const t = setTimeout(() => mod.set_scene(json), 300);
    return () => clearTimeout(t);
  }, [mod]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="absolute inset-0">
      <canvas id="bevy-canvas" className="absolute inset-0 w-full h-full" onContextMenu={(e) => e.preventDefault()} />
      {!mod && !err && <div className="absolute inset-0 grid place-items-center text-xs text-white/50 pointer-events-none">Loading Bevy engine…</div>}
      {err && <div className="absolute inset-0 grid place-items-center text-xs text-[#ff8a8a] pointer-events-none">Bevy engine failed to load: {err}</div>}
    </div>
  );
}
