import type { WNLabel } from "@/lib/whynow/engine";

// Node colours for the why-now graph (shared by the 3D canvas and the legend).
export const WN_COLORS: Record<WNLabel, string> = {
  Product: "#fff4d6",
  Customer: "#4fd18b",
  Prospect: "#5ea8ff",
  Investor: "#b38cff",
  FundingRound: "#ffc94d",
  Person: "#e6ebf5",
  Outcome: "#3ee0c8",
  Signal: "#ff9f43",
  Competitor: "#ff5d5d",
  You: "#fff4d6",
  Event: "#ffffff",
};

// The graph is split into four stacked layers, bottom to top.
export type LayerId = "world" | "capital" | "market" | "people";
export const LAYERS: { id: LayerId; name: string; color: string; labels: WNLabel[]; blurb: string }[] = [
  { id: "world", name: "Your customers", color: "#4fd18b", labels: ["Product", "Customer", "Outcome"], blurb: "Ledgerline, who pays you, their results" },
  { id: "capital", name: "Who funds them", color: "#b38cff", labels: ["Investor", "FundingRound"], blurb: "Investors and fresh funding rounds" },
  { id: "market", name: "Companies to sell to", color: "#5ea8ff", labels: ["Prospect", "Signal", "Competitor"], blurb: "Prospects, buying signals, competitors" },
  { id: "people", name: "Who you know", color: "#ffd166", labels: ["Person", "You", "Event"], blurb: "You, your contacts, their buyers" },
];
export const layerOf = (l: WNLabel): LayerId => LAYERS.find((x) => x.labels.includes(l))!.id;
export const ALL_LAYERS_ON: Record<LayerId, boolean> = { world: true, capital: true, market: true, people: true };

// Clusters (market segments). Same cluster = same x/z region on every layer,
// so a segment lines up vertically through the stack.
export interface Cluster { id: string; name: string; color: string; industries: string[] }
export const CLUSTERS: Cluster[] = [
  { id: "food", name: "Food & logistics", color: "#2ee6c5", industries: ["Food Distribution", "Third-Party Logistics", "Farm Supplies Wholesale", "Refrigerated Warehousing"] },
  { id: "health", name: "Healthcare", color: "#ff6fb1", industries: ["Dental Service Organization", "Outpatient Healthcare"] },
  { id: "industrial", name: "Industrial", color: "#ffa94d", industries: ["Building Materials Wholesale", "Industrial Machinery"] },
];
export const NEUTRAL = { id: "core", name: "Shared / core", color: "#8a94ad" };

type MiniNode = { id: string; label: string; props: Record<string, unknown> };
type MiniLink = { type: string; source: string; target: string };
/** Assign every node to a cluster through the company it belongs to. */
export function assignClusters(nodes: MiniNode[], links: MiniLink[]): Map<string, string> {
  const m = new Map<string, string>();
  const byInd = (ind: unknown) => CLUSTERS.find((c) => c.industries.includes(String(ind)))?.id;
  for (const n of nodes) if (n.label === "Customer" || n.label === "Prospect") { const c = byInd(n.props.industry); if (c) m.set(n.id, c); }
  const via = (type: string, from: "source" | "target") => {
    for (const l of links) if (l.type === type) { const own = from === "source" ? l.source : l.target, co = from === "source" ? l.target : l.source; if (!m.has(own) && m.has(co)) m.set(own, m.get(co)!); }
  };
  via("WORKS_AT", "source"); via("HAS_SIGNAL", "target"); via("ACHIEVED", "target"); via("RAISED", "target");
  // Investors take the segment most of their portfolio is in (their thesis).
  for (const n of nodes) if (n.label === "Investor") {
    const counts = new Map<string, number>();
    for (const l of links) if (l.source === n.id && l.type === "INVESTED_IN" && m.has(l.target)) counts.set(m.get(l.target)!, (counts.get(m.get(l.target)!) ?? 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best) m.set(n.id, best[0]);
  }
  via("PARTNER_AT", "source");
  return m;
}
export const clusterColor = (id: string | undefined) => CLUSTERS.find((c) => c.id === id)?.color ?? NEUTRAL.color;

/** Cold blue → warm amber for relationship warmth (0..1). */
export function warmColor(w: number) {
  const c1 = [94, 168, 255], c2 = [255, 170, 60];
  const k = Math.max(0, Math.min(1, (w - 0.15) / 0.6));
  return `rgb(${c1.map((v, i) => Math.round(v + (c2[i] - v) * k)).join(",")})`;
}
