// View agent: turns a request into a declarative view spec over the one main model.
// The spec says which form to use and what each visual channel means, so a view is
// reproducible, savable and editable. The renderer morphs between forms.
//
// Rules first (fast, explainable); an LLM can replace `planView` with the same output.

import type { WhyNowResult } from "./engine";

export type Layout = "layers" | "target" | "timeline" | "world" | "event";
export interface ViewSpec {
  request: string;
  layout: Layout;
  why: string;
  query: { kind: "all" | "lens" | "lead" | "event" | "recent"; q?: string; leadId?: string; days?: number; layers?: string[] };
  encodings: Record<string, string>;
  focus?: string;
  density: { nodes: number; strategy: string };
}

const ENC: Record<Layout, Record<string, string>> = {
  layers: { height: "layer (customers → capital → market → people)", "x/z": "market segment", colour: "segment", size: "why-now score", distance: "warmth pulls people toward you" },
  target: { distance: "match strength (best at the white core)", angle: "why it matched", height: "recency of the matching memory", colour: "category, paler near the core" },
  timeline: { x: "days ago (today on the right)", height: "layer", colour: "segment", size: "why-now score" },
  world: { height: "layer", path: "why-now path, hop by hop", colour: "confidence", size: "importance in this deal" },
  event: { distance: "how worth meeting (0–100)", angle: "why: buyer fit, interests, already met, organizer", colour: "category, paler near the core" },
};

export function planView(request: string, res: WhyNowResult): ViewSpec {
  const q = request.toLowerCase();
  const n = res.graph.nodes.length;
  const density = (k: number) => ({ nodes: k, strategy: k > 150 ? "bundle leaf nodes per segment, labels on focus only" : k > 40 ? "labels on anchors and focus" : "label everything" });
  const lead = res.leads.find((l) => q.includes(l.prospectName.toLowerCase().split(" ")[0]));
  if (/hackathon|event|meet here|who should i meet|attend|luma|hackwithbay/.test(q))
    return { request, layout: "event", why: "You asked who to meet at an event: centre the event and rank people by how worth meeting they are.", query: { kind: "event" }, encodings: ENC.event, density: density(20) };
  if (lead && /world|open|deal|why|path|tell me about|show/.test(q))
    return { request, layout: "world", why: `You named ${lead.prospectName}: open its own world with the why-now path.`, query: { kind: "lead", leadId: lead.prospectId }, encodings: ENC.world, focus: lead.prospectId, density: density(20) };
  if (/recent|this (week|month)|last \d+ days|timeline|what changed|new|latest|when/.test(q)) {
    const days = Number(q.match(/last (\d+) days/)?.[1] ?? 60);
    return { request, layout: "timeline", why: "You asked about time: lay things out by how many days ago they happened.", query: { kind: "recent", days }, encodings: ENC.timeline, density: density(Math.min(n, 30)) };
  }
  if (/overview|everything|whole|all layers|big picture|market map/.test(q) || q.trim() === "")
    return { request, layout: "layers", why: "You asked for the big picture: the whole main model in stacked layers.", query: { kind: "all" }, encodings: ENC.layers, density: density(n) };
  const layers = [/investor|fund|vc|capital|raised|money/.test(q) && "capital", /customer|proof|case stud/.test(q) && "world", /prospect|compan|compet|signal/.test(q) && "market", /people|contact|know|warm|intro/.test(q) && "people"].filter(Boolean) as string[];
  if (layers.length && /^(show|highlight|only)\b/.test(q.trim()))
    return { request, layout: "layers", why: `You asked to see part of the model: spotlight the ${layers.join(" and ")} layer${layers.length > 1 ? "s" : ""}.`, query: { kind: "all", layers }, encodings: ENC.layers, density: density(n) };
  return { request, layout: "target", why: "You asked a specific question: find the closest matches in node memories and put them nearest the centre.", query: { kind: "lens", q: request }, encodings: ENC.target, density: density(12) };
}

/** Timeline positions: x = days ago, y = layer, z = spread by segment. */
export function timelinePositions(res: WhyNowResult, days: number, layerYOf: (label: string) => number) {
  const dated = res.graph.nodes.filter((n) => typeof n.props.days_ago === "number" && (n.props.days_ago as number) <= days);
  const ids = new Set<string>(dated.map((n) => n.id));
  for (const l of res.graph.links) if ((l.type === "RAISED" || l.type === "HAS_SIGNAL") && (ids.has(l.target))) ids.add(l.source);
  for (const l of res.graph.links) if ((l.type === "LED" || l.type === "PARTICIPATED_IN") && ids.has(l.target)) ids.add(l.source);
  ids.add(res.you.id);
  const pos: Record<string, { x: number; y: number; z: number }> = {};
  const ageOf = (id: string): number => {
    const n = res.graph.nodes.find((x) => x.id === id)!;
    if (typeof n.props.days_ago === "number") return n.props.days_ago as number;
    const kid = res.graph.links.find((l) => l.source === id && ids.has(l.target) && typeof res.graph.nodes.find((x) => x.id === l.target)?.props.days_ago === "number");
    return kid ? (res.graph.nodes.find((x) => x.id === kid.target)!.props.days_ago as number) : 0;
  };
  let i = 0;
  for (const id of ids) {
    const n = res.graph.nodes.find((x) => x.id === id)!;
    const age = id === res.you.id ? 0 : ageOf(id);
    pos[id] = { x: 200 - (age / days) * 420, y: layerYOf(n.label) * 0.6, z: ((i++ % 5) - 2) * 34 };
  }
  return { ids, pos };
}
