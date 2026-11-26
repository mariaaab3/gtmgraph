// Events track: attendee triage for an event you're going to.
// Inputs are things the user can already see: their own Luma calendar export,
// the public event page, and the guest list they paste after approval.
// Parsing and ranking run in the browser; nothing is stored until the user
// marks someone "plan to meet". Unmatched names are dropped.

import type { WNGraph, WNNode, WNLink } from "./engine";

export interface EventInfo { id: string; name: string; date: string; time: string; venue: string; city: string; theme: string; url: string; agenda: [string, string][]; approval: boolean }
/** Public facts from https://luma.com/x05cmrqh (read 2026-11-24). */
export const HWBAY4: EventInfo = {
  id: "evt_hwbay4", name: "HackwithBay 4.0", date: "2026-11-24", time: "9:30 AM – 7:00 PM", venue: "AWS Builder Loft", city: "San Francisco, CA",
  theme: "Thoughtful Agents for Productivity", url: "https://luma.com/x05cmrqh", approval: true,
  agenda: [["10:00", "Opening & presentations"], ["11:00", "Hacking begins"], ["12:00", "Lunch"], ["15:30", "Submission deadline"], ["16:00", "Final presentations (top 5)"], ["16:40", "Closing"], ["17:00", "Networking"]],
};
/** Organisers shown publicly on the event page. */
export const HWBAY4_ORGS = [
  { id: "org_devnovate", name: "Devnovate", role: "Presenter", url: "https://luma.com/devnovate" },
  { id: "org_awsloft", name: "AWS Builder Loft", role: "Host", url: "https://luma.com/user/awsbuilderloft" },
];
export const HWBAY4_HOSTS = [{ id: "per_aviral", name: "Aviral", title: "Event host (Luma)", url: "https://luma.com/user/usr-kpQUGVbfViXAj2x" }];

/** A fictional guest list in the shape people paste from Luma, for rehearsing. */
export const SAMPLE_GUEST_LIST = `Jamie Chen · Head of Growth at Loomstack
Priyanka Rao — Founder & CEO, Tallyfin (Series A, AI for AP teams)
Marcus Webb
Sofia Alvarez · Software Engineer at Brightwave
Dev Patel · VP Sales, Orbitly
Hannah Kim · Student, Berkeley
Leo Martins · RevOps Lead at Cartograph
Aisha Bello · Partnerships, Nimbus Data
Tom Fischer · ML Engineer at Quanta Labs
Grace Liu · Co-founder, Signalboard (GTM analytics)
Ravi Kumar · DevRel at Graphwise
Nora Svensson · Product Designer
Owen Brooks · Head of Marketing at Fieldnote
Mei Tanaka · Data Scientist, Lumen Health
Carlos Ortega · Founder, Pipewright (sales agents)
Elif Demir · Investor at Northbeam Ventures (B2B AI)
Sam Patel · Backend Engineer
Julia Novak · Director of Sales Development, Kernel Cloud`;

export interface Goals { roles: string[]; interests: string[]; companies: string[] }
export const DEFAULT_GOALS: Goals = {
  roles: ["founder", "ceo", "head of growth", "growth", "vp sales", "sales", "revops", "gtm", "marketing", "partnerships", "business development", "investor"],
  interests: ["gtm", "sales", "outbound", "agents", "graph", "ap", "analytics", "b2b"],
  companies: [],
};

export interface Attendee { id: string; name: string; headline: string; title: string; company: string; source: "pasted" | "web" | "none"; matchConfidence: number }
export interface Ranked extends Attendee { score: number; tier: "A" | "B" | "C"; why: string; slice: "buyer" | "organizer" | "interest" | "warm"; parts: { role: number; company: number; interest: number; warm: number }; talkingPoints: string[]; intro: string }

const id = (s: string) => "att_" + s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
/** One line per person: "Name · Title at Company", "Name — Title, Company", or just "Name". */
export function parseGuestList(text: string): Attendee[] {
  const out: Attendee[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.length > 200) continue;
    const [namePart, ...rest] = line.split(/\s+[·•|—–-]\s+/);
    const name = namePart.trim();
    if (!/^[\p{L}][\p{L}'. -]{1,60}$/u.test(name)) continue;
    const headline = rest.join(" · ").trim();
    const m = headline.match(/^(.*?)(?:\s+at\s+|,\s*)(.+)$/i);
    out.push({ id: id(name), name, headline, title: (m ? m[1] : headline).trim(), company: (m ? m[2] : "").replace(/\s*\(.*\)$/, "").trim(), source: headline ? "pasted" : "none", matchConfidence: headline ? 0.9 : 0 });
  }
  return out;
}

const has = (hay: string, words: string[]) => words.filter((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(hay));

export function rankAttendees(list: Attendee[], goals: Goals, product: { name: string; pitch: string }, knownNames: string[] = []): Ranked[] {
  const orgNames = [...HWBAY4_ORGS.map((o) => o.name), ...goals.companies];
  return list.filter((a) => a.headline).map((a) => {
    const roleHits = has(a.title, goals.roles);
    const role = Math.min(45, roleHits.length ? 30 + 15 * Math.min(1, roleHits.length - 1) + (/founder|ceo|head|vp|director|lead/i.test(a.title) ? 10 : 0) : /engineer|designer|student|scientist/i.test(a.title) ? 4 : 10);
    const company = orgNames.some((o) => a.company.toLowerCase().includes(o.toLowerCase())) ? 25 : a.company ? 12 : 0;
    const interestHits = has(a.headline, goals.interests);
    const interest = Math.min(20, interestHits.length * 8);
    const warm = knownNames.some((k) => k.toLowerCase() === a.name.toLowerCase()) ? 15 : 0;
    const score = Math.min(100, Math.round((role + company + interest + warm) * a.matchConfidence + (1 - a.matchConfidence) * 10));
    const tier = score >= 70 ? "A" : score >= 45 ? "B" : "C";
    const slice = warm ? "warm" : company === 25 ? "organizer" : interest >= role * 0.6 && interest > 0 ? "interest" : "buyer";
    const first = a.name.split(" ")[0];
    const why = [roleHits.length ? `${a.title} (someone you want to meet)` : a.title, interestHits.length ? `into ${interestHits.join(", ")}` : "", company === 25 ? "runs this event" : "", warm ? "you already know them" : ""].filter(Boolean).join(" · ");
    const hook = interestHits.includes("ap") ? "how the graph finds AP buyers right after a raise" : interestHits.some((x) => ["gtm", "sales", "outbound"].includes(x)) ? "a warm-intro path instead of cold outbound" : interestHits.includes("graph") ? "the Neo4j model behind it" : "who in this room they should meet";
    const talkingPoints = [
      `Ask what ${a.company || "their team"} does for ${/sales|growth|gtm|revops|marketing/i.test(a.title) ? "pipeline today" : "go-to-market today"}.`,
      `Show ${product.name}: ${hook}.`,
      tier === "A" ? "Ask for 15 minutes next week, or a feedback session on the demo." : "Swap contacts if there's a fit.",
    ];
    const slot = "networking at 5:00";
    const intro = `Hi ${first}, I'm Maya, building ${product.name} here at HackwithBay. ${product.pitch} Saw you're ${a.title}${a.company ? ` at ${a.company}` : ""}. Could I grab 5 minutes at ${slot} to show you ${hook}?`;
    return { ...a, score, tier, why, slice, parts: { role, company, interest, warm }, talkingPoints, intro } as Ranked;
  }).sort((x, y) => y.score - x.score);
}

/** Graph for the event view: you, the event, its public organisers, and the ranked attendees with their companies. */
export function eventGraph(ranked: Ranked[], top = 10): WNGraph {
  const nodes: WNNode[] = [];
  const links: WNLink[] = [];
  const n = (label: WNNode["label"], nid: string, name: string, props: WNNode["props"] = {}) => { if (!nodes.some((x) => x.id === nid)) nodes.push({ id: nid, label, name, props }); };
  const l = (type: WNLink["type"], s: string, t: string, c: number, e: string) => links.push({ id: `${s}|${type}|${t}`, type, source: s, target: t, confidence: c, evidence: e });
  n("You", "you_maria", "Maya", { role: "you" });
  n("Event", HWBAY4.id, HWBAY4.name, { date: HWBAY4.date, venue: HWBAY4.venue, url: HWBAY4.url });
  l("ATTENDING", "you_maria", HWBAY4.id, 1, "Your Luma calendar");
  for (const o of HWBAY4_ORGS) { n("Prospect", o.id, o.name, { role: o.role, source_url: o.url }); l(o.role === "Host" ? "HOSTS" : "PRESENTS", o.id, HWBAY4.id, 0.95, `Luma event page: ${o.role}`); }
  for (const h of HWBAY4_HOSTS) { n("Person", h.id, h.name, { title: h.title, source_url: h.url }); l("HOSTS", h.id, HWBAY4.id, 0.95, "Luma event page: host"); }
  for (const a of ranked.slice(0, top)) {
    n("Person", a.id, a.name, { title: a.title, score: a.score, tier: a.tier });
    l("ATTENDING", a.id, HWBAY4.id, a.matchConfidence, a.source === "pasted" ? "Guest list you pasted" : "Matched by web search");
    if (a.company) { const cid = "co_" + a.company.toLowerCase().replace(/[^a-z0-9]+/g, "_"); n("Prospect", cid, a.company, {}); l("WORKS_AT", a.id, cid, a.matchConfidence, "From the headline"); }
  }
  return { nodes, links };
}
