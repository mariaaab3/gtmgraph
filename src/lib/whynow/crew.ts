// Your crew: the user-facing team, one agent per job the system does, in pipeline order:
// ICP -> discovery -> graph -> enrichment -> intros -> outreach -> pipeline, plus events and data.
// You send a request, the Concierge reads it and hands it to the agent who owns that job.
// Agents answer from the main model and offer one-tap actions. Nobody sends anything for you:
// Outreach drafts and queues, you approve and send.
// Rules first so it runs offline; an LLM can replace `route` with the same output.

import type { WhyNowResult, WhyNowLead } from "./engine";
import { coreLeadFor, companyName, personName, daysSince, type Core, type CoreStage } from "./crewCore";

export interface CrewMember { id: string; name: string; role: string; color: string; emoji: string; handles: string; stage: string; example: string }
export const CREW: CrewMember[] = [
  { id: "concierge", name: "Concierge", role: "Front desk", stage: "Any request", color: "#fff4d6", emoji: "◎", handles: "Reads every request and hands it to the right agent.", example: "What can you all do?" },
  { id: "strategist", name: "Strategist", role: "Ideal customer", stage: "1 · ICP", color: "#ffb86b", emoji: "◆", handles: "Who you sell to, how leads are scored, and why one ranks above another.", example: "Who is my ideal customer?" },
  { id: "scout", name: "Scout", role: "Finds leads", stage: "2 · Discovery", color: "#5ea8ff", emoji: "◇", handles: "Best leads right now, who just raised, who fits.", example: "Who should I sell to this week?" },
  { id: "grapher", name: "Grapher", role: "Builds graphs", stage: "3 · Graph", color: "#3ee0ff", emoji: "◫", handles: "Builds a graph for any question, spins off layers, compares and combines saved graphs.", example: "Show investors and people I know" },
  { id: "researcher", name: "Researcher", role: "Briefs and enrichment", stage: "4 · Enrichment", color: "#b38cff", emoji: "◍", handles: "Everything known about a company or person, with sources and dates.", example: "Tell me about Coastal Care Clinics" },
  { id: "connector", name: "Connector", role: "Warm intros", stage: "5 · Intros", color: "#ffd166", emoji: "∞", handles: "Who can introduce you, and the warmest path in.", example: "Who can introduce me to Harborline?" },
  { id: "outreach", name: "Outreach", role: "Drafts and sequences", stage: "6 · Outreach", color: "#4fd18b", emoji: "✎", handles: "Intro asks, first emails and follow-ups. Queues them for your approval; never sends.", example: "Write outreach for Harborline" },
  { id: "pipeline", name: "Pipeline", role: "Tracks deals", stage: "7 · Pipeline", color: "#ff9f43", emoji: "▤", handles: "Where every lead stands, what's due, and what has gone quiet.", example: "Where's my pipeline at?" },
  { id: "events", name: "Event host", role: "Who to meet", stage: "Events", color: "#ff6fb1", emoji: "✦", handles: "Ranks a guest list you paste and plans your conversations.", example: "Who should I meet at the hackathon?" },
  { id: "data", name: "Data keeper", role: "Sources and imports", stage: "Data", color: "#c9d2e6", emoji: "⛁", handles: "What's in your graph, where it came from, and how to add more.", example: "What data do we have?" },
];

export type CrewAction = { label: string; kind: "ask" | "lead" | "event" | "gallery" | "copy" | "stage" | "crew" | "core"; arg?: string };
/** A command-bus call, carried in a "core" action's arg. */
export const coreArg = (type: "decide" | "send" | "moveLead", payload: Record<string, unknown>, done: string) => JSON.stringify({ type, payload, done });
export interface CrewReply { bot: string; text: string; actions: CrewAction[]; draft?: string }

// --- Pipeline fallback for the hosted demo (no backend): kept in this browser only. ---
export const STAGES = ["to contact", "intro asked", "emailed", "replied", "meeting", "won", "parked"] as const;
export type Stage = (typeof STAGES)[number];
export type Pipe = Record<string, { stage: Stage; daysAgo: number; at: number }>;
const PIPE_KEY = "gtmgraph.pipeline.v1";
export function loadPipe(): Pipe { try { return JSON.parse(localStorage.getItem(PIPE_KEY) ?? "{}"); } catch { return {}; } }
export function setStage(id: string, stage: Stage): Pipe { const p = loadPipe(); p[id] = { stage, daysAgo: 0, at: Date.now() }; try { localStorage.setItem(PIPE_KEY, JSON.stringify(p)); } catch { /* per-browser only */ } return p; }
const age = (e: Pipe[string]) => Math.floor((Date.now() - e.at) / 864e5) + e.daysAgo;

const first = (s: string) => s.split(" ")[0];
function findLead(res: WhyNowResult, q: string): WhyNowLead | undefined {
  const t = q.toLowerCase();
  return res.leads.find((l) => t.includes(l.prospectName.toLowerCase()) || t.includes(l.prospectName.toLowerCase().split(" ")[0]));
}
function findNode(res: WhyNowResult, q: string) {
  const t = q.toLowerCase();
  return res.graph.nodes.filter((n) => n.label !== "You").sort((a, b) => b.name.length - a.name.length).find((n) => t.includes(n.name.toLowerCase()) || (n.name.split(" ")[0].length > 3 && t.includes(n.name.toLowerCase().split(" ")[0])));
}

/** Concierge: who owns this request? */
export function route(q: string): string {
  const t = q.toLowerCase();
  if (/what can you|who are you|help\b|team|crew/.test(t) || (/book|meeting|calendar|schedule/.test(t) && !/mark |pipeline/.test(t))) return "concierge";
  if (/icp|ideal|customer profile|who do i sell to\b/.test(t)) return "strategist";
  if (/pipeline|stage|status|my deals|stalled|gone quiet|due\b|progress|crm|mark /.test(t)) return "pipeline";
  if (/draft|write|email|message|reach out|outreach|follow.?up|sequence|dm\b|send/.test(t)) return "outreach";
  if (/event|hackathon|meet at|conference|guest|luma/.test(t)) return "events";
  if (/intro|introduc|warm|who knows|connect me|path to|way in/.test(t)) return "connector";
  if (/icp|ideal|customer profile|scor|weight|segment|why is .* (rank|above|top)|criteria/.test(t)) return "strategist";
  if (/data|import|upload|paste|csv|source|fireround|pull|sample|add (a |some )?(company|person|contact)/.test(t)) return "data";
  if (/compare|combine|what changed|timeline|last \d+ days|show|graph|view|map|spin|cluster|investors and/.test(t)) return "grapher";
  if (/tell me about|who is|brief|research|why now|background|what do we know|enrich/.test(t)) return "researcher";
  if (/lead|prospect|sell|raised|funding|who should|best|target|top/.test(t)) return "scout";
  return "grapher";
}

const STAGE_WORDS: [RegExp, CoreStage][] = [[/repl/, "Replied"], [/meeting|booked/, "Meeting Booked"], [/won|closed won|signed/, "Closed Won"], [/lost|park|dead/, "Closed Lost"], [/contact|emailed|intro asked|sent/, "Contacted"], [/match|to contact|new/, "Matched"]];
const toCoreStage = (w: string) => STAGE_WORDS.find(([r]) => r.test(w))?.[1];

export function handle(q: string, res: WhyNowResult, pipe: Pipe = {}, core: Core | null = null): CrewReply[] {
  const bot = route(q);
  const who = CREW.find((c) => c.id === bot)!;
  const out: CrewReply[] = bot === "concierge" ? [] : [{ bot: "concierge", text: `That's one for ${who.name} (${who.role.toLowerCase()}).`, actions: [] }];
  const named = findLead(res, q);
  const lead = named ?? res.leads[0];
  const warm = lead ? res.warm[lead.prospectId] : undefined;
  const node = findNode(res, q);
  const t = q.toLowerCase();

  if (bot === "concierge" && /book|meeting|calendar|schedule/.test(t)) {
    out.push({ bot, text: "None of us can book meetings or touch your calendar yet. Outreach can draft the ask, and Pipeline can mark a lead as \"meeting\" once it's booked.", actions: [{ label: "Draft the ask", kind: "ask", arg: `write outreach for ${lead?.prospectName ?? "my top lead"}` }, { label: "Meet the crew", kind: "crew" }] });
  } else if (bot === "concierge") {
    out.push({ bot, text: `There are ${CREW.length - 1} of us, one for each step:\n${CREW.slice(1).map((c) => `${c.emoji} ${c.name} (${c.stage}): ${c.handles}`).join("\n")}\nJust ask in plain words and I'll pass it on.`,
      actions: [{ label: "Meet the crew", kind: "crew" }] });
  } else if (bot === "strategist") {
    const l = named ?? res.leads[0];
    const counts = res.graph.nodes.reduce<Record<string, number>>((a, n) => ((a[n.label] = (a[n.label] ?? 0) + 1), a), {});
    out.push({ bot, text: `Your ideal customer for ${res.product.name}: a company that raised in the last 30 days from an investor who also backs one of your ${counts.Customer ?? 0} customers, with a finance buyer you can reach.\nEach lead's score (out of 100):\n• Recency: up to 40, fresher raise scores higher\n• Shared customers: 15 each, up to 30\n• Investor led the round: 10\n• Investor's partner sits on their board: 20${l ? `\n${l.prospectName} scores ${l.score} = ${l.parts.recency} recency + ${l.parts.shared} shared + ${l.parts.led} led + ${l.parts.board} board.` : ""}${res.excluded.length ? `\nFiltered out: ${res.excluded.map((e) => `${e.prospectName} (${e.reason.toLowerCase()})`).join("; ")}.` : ""}`,
      actions: l ? [{ label: `Open ${l.prospectName}`, kind: "lead", arg: l.prospectId }, { label: "Graph my customers", kind: "ask", arg: "show my customers and who funds them" }] : [] });
  } else if (bot === "scout") {
    const top = res.leads.slice(0, 3);
    out.push({ bot, text: `Your best leads right now:\n${top.map((l, i) => `${i + 1}. ${l.prospectName}: score ${l.score}, raised ${l.round.stage} ${l.daysAgo} days ago${l.shared.length ? `, ${l.shared.length} shared customer${l.shared.length > 1 ? "s" : ""}` : ""}${pipe[l.prospectId] ? ` (${pipe[l.prospectId].stage})` : ""}`).join("\n")}${res.excluded.length ? `\nSkipped ${res.excluded.length}: ${res.excluded[0].prospectName} (${res.excluded[0].reason}).` : ""}`,
      actions: [...top.slice(0, 2).map((l) => ({ label: `Open ${l.prospectName}`, kind: "lead" as const, arg: l.prospectId })), ...(core ? [] : [{ label: "Add top 3 to pipeline", kind: "stage" as const, arg: top.map((l) => `${l.prospectId}|to contact`).join(",") }])] });
  } else if (bot === "grapher") {
    const wantsSaved = /compare|combine/.test(t);
    out.push({ bot, text: wantsSaved ? "Your saved graphs are in the gallery. Pick two to compare, or two or more to combine into one." : "Building a graph for that now. It's saved as a card so you can compare or combine it later.",
      actions: wantsSaved ? [{ label: "Open saved graphs", kind: "gallery" }] : [{ label: "Build the graph", kind: "ask", arg: q }, { label: "Saved graphs", kind: "gallery" }] });
  } else if (bot === "researcher") {
    const id = node?.id ?? lead?.prospectId;
    const n = res.graph.nodes.find((x) => x.id === id);
    const mems = res.memories.filter((m) => m.nodeId === id && m.kind !== "profile").sort((a, b) => b.importance - a.importance).slice(0, 3);
    const l = res.leads.find((x) => x.prospectId === id);
    out.push({ bot, text: `${n?.name ?? "That"}${n?.props.title ? `, ${n.props.title}` : ""}.${l ? ` Why now: ${l.narrative}` : ""}${mems.length ? `\nWhat we know:\n${mems.map((m) => `• "${m.text}" (${m.daysAgo}d ago, ${m.source})`).join("\n")}` : "\nNo notes yet. Add one from its card."}`,
      actions: l ? [{ label: `Open ${l.prospectName}`, kind: "lead", arg: l.prospectId }] : [{ label: "Show it in the graph", kind: "ask", arg: n?.name ?? q }] });
  } else if (bot === "connector") {
    if (lead && warm) out.push({ bot, text: `Warmest way into ${lead.prospectName}: ${warm.names.join(" → ")} (warmth ${warm.warmth.toFixed(2)}, ${warm.hops} hop${warm.hops > 1 ? "s" : ""}). Ask ${first(warm.names[1] ?? "")} first.`,
      actions: [{ label: "Show the path", kind: "lead", arg: lead.prospectId }, { label: "Write the ask", kind: "ask", arg: `write an intro ask for ${lead.prospectName}` }] });
    else out.push({ bot, text: `I don't see a warm path yet${lead ? ` into ${lead.prospectName}` : ""}. Log a conversation with someone close to them and I'll look again.`, actions: [{ label: "Find a way in", kind: "ask", arg: q }] });
  } else if (bot === "outreach") {
    if (!lead) out.push({ bot, text: "Tell me who it's for.", actions: [] });
    else {
      const via = warm?.names[1];
      const buyer = lead.buyer?.name;
      const proof = lead.shared[0]?.name;
      const followUp = /follow.?up/.test(t);
      const pnode = res.graph.nodes.find((n) => n.id === lead.prospectId);
      const cl = core ? coreLeadFor(core, { name: lead.prospectName, domain: pnode?.props.domain }) : undefined;
      const seq = cl && core ? core.outreach.filter((d) => d.leadId === cl.id).sort((x, y) => x.step - y.step) : [];
      if (core && cl && seq.length) {
        // The real sequence from the core pipeline: review, approve, send. Same HITL gate as the Outreach tab.
        const d = (followUp ? seq.find((x) => x.step > 1 && x.status !== "sent") : seq.find((x) => x.status !== "sent")) ?? seq[seq.length - 1];
        const to = d.kind === "warm_intro" && d.introVia ? `${d.introVia.name}, asking for an intro to ${personName(core, d.personId)}` : `${personName(core, d.personId)} by ${d.channel}`;
        const flags = d.reviewerNotes.filter((n) => n.startsWith("⛔") || n.startsWith("⚠"));
        const approved = core.outreach.filter((x) => x.status === "approved").length;
        out.push({ bot, text: `From your pipeline (${companyName(core, cl)}, ${cl.stage}). Step ${d.step} of ${seq.length}, day ${d.dayOffset}, to ${to}. Status: ${d.status.replace("_", " ")}.\nSequence: ${seq.map((x) => `day ${x.dayOffset} ${x.kind === "warm_intro" ? "intro ask" : x.channel} (${x.status.replace("_", " ")})`).join(" → ")}${flags.length ? `\nReviewer flags: ${flags.join(" ")}` : ""}\nNothing sends until you approve it.`,
          draft: `${d.subject ? `Subject: ${d.subject}\n\n` : ""}${d.body}`,
          actions: [
            ...(d.status === "pending_review" ? [{ label: "Approve", kind: "core" as const, arg: coreArg("decide", { id: d.id, decision: "approved" }, `Approved step ${d.step} for ${companyName(core, cl)}.`) }, { label: "Reject", kind: "core" as const, arg: coreArg("decide", { id: d.id, decision: "rejected" }, `Rejected step ${d.step}.`) }] : []),
            ...(approved || d.status === "pending_review" ? [{ label: `Send all approved${approved ? ` (${approved})` : ""}`, kind: "core" as const, arg: coreArg("send", {}, "Dispatching every approved draft. Live sends only happen if Unipile is connected and live sending is on; otherwise it's simulated.") }] : []),
            { label: "Copy draft", kind: "copy", arg: d.body },
            ...(!followUp && seq.length > 1 ? [{ label: "Show the follow-up", kind: "ask" as const, arg: `write a follow-up for ${lead.prospectName}` }] : []),
          ] });
      } else {
        const draft = followUp
          ? `Hi ${first(buyer ?? "there")}, circling back on my note about ${lead.prospectName}'s finance stack after the ${lead.round.stage}. ${proof ? `${proof} cut their close from 12 days to 5 with us. ` : ""}Happy to send a 3-minute walkthrough instead of a call if that's easier.`
          : via
          ? `Hi ${first(via)}, hope you're well! I saw ${lead.prospectName} just closed their ${lead.round.stage}${lead.investor ? ` with ${lead.investor.name}` : ""}. We help teams like ${proof ?? "theirs"} close the books faster, and I think we'd be useful to ${buyer ?? "their finance lead"}. Would you be open to a quick intro? Happy to send a two-line blurb you can forward.`
          : `Hi ${first(buyer ?? "there")}, congrats on the ${lead.round.stage}. Teams usually rebuild finance ops right after a raise; ${proof ? `${proof} did it with us` : "we help with exactly that"}. Worth 15 minutes next week?`;
        const plan = followUp ? "" : `\nSequence: day 0 ${via ? `ask ${first(via)} for the intro` : `email ${buyer ?? "the buyer"}`}; day 4 follow-up if no reply; day 10 a short case study from ${proof ?? "a customer"}; then I park it.`;
        const why = core ? (cl ? "\nIt's in your pipeline but has no drafts yet; the outreach module will queue a reviewed sequence once it's enriched." : `\n${lead.prospectName} isn't in your outreach pipeline yet, so I can't queue or send this. Copy it and send it yourself.`) : "\nDemo mode: no backend here, so copy it and send it yourself.";
        out.push({ bot, text: `${followUp ? "Follow-up" : "Draft"} for ${via && !followUp ? `${via}, asking for an intro to ${lead.prospectName}` : `${buyer ?? lead.prospectName}`}.${plan}${why}`,
          draft, actions: [{ label: "Copy draft", kind: "copy", arg: draft }, ...(core ? [] : [{ label: "I sent it, mark it", kind: "stage" as const, arg: `${lead.prospectId}|${via && !followUp ? "intro asked" : "emailed"}` }]), ...(followUp ? [] : [{ label: "Write the follow-up", kind: "ask" as const, arg: `write a follow-up for ${lead.prospectName}` }])] });
      }
    }
  } else if (bot === "pipeline" && core) {
    // The real pipeline: core leads and their stage history (ai/rep attributed).
    const mark = t.match(/mark (.+?) (?:as )?(to contact|intro asked|emailed|contacted|replied|meeting|won|lost|parked)\b/);
    if (mark) {
      const l = core.leads.find((x) => companyName(core, x).toLowerCase().includes(mark[1].trim()) || personName(core, x.personId).toLowerCase().includes(mark[1].trim()));
      const st = toCoreStage(mark[2]);
      if (l && st) out.push({ bot, text: `Move ${companyName(core, l)} from ${l.stage} to ${st}? It's logged with your name.`, actions: [{ label: "Confirm", kind: "core", arg: coreArg("moveLead", { id: l.id, stage: st, note: "Moved from the crew chat" }, `${companyName(core, l)} → ${st}.`) }] });
      else out.push({ bot, text: `I couldn't find "${mark[1]}" in your pipeline.`, actions: [] });
    } else if (!core.leads.length) out.push({ bot, text: "Your outreach pipeline is empty so far. It fills once your ideal customer profile is approved and discovery runs in the main app.", actions: [] });
    else {
      const by = (st: CoreStage) => core.leads.filter((l) => l.stage === st);
      const rows = (["Matched", "Contacted", "Replied", "Meeting Booked", "Closed Won", "Closed Lost"] as CoreStage[]).filter((st) => by(st).length).map((st) => { const cos = [...new Set(by(st).map((l) => companyName(core, l)))]; return `${st}: ${by(st).length} contact${by(st).length > 1 ? "s" : ""} at ${cos.slice(0, 4).join(", ")}${cos.length > 4 ? ` and ${cos.length - 4} more` : ""}`; });
      const due = by("Contacted").filter((l) => daysSince(l.history[l.history.length - 1]?.at) >= 4);
      const review = core.outreach.filter((d) => d.status === "pending_review").length;
      const graphLeads = res.leads.map((gl) => ({ gl, cl: coreLeadFor(core, { name: gl.prospectName, domain: res.graph.nodes.find((n) => n.id === gl.prospectId)?.props.domain }) }));
      out.push({ bot, text: `${rows.join("\n")}${due.length ? `\nDue for a follow-up: ${[...new Set(due.map((l) => companyName(core, l)))].join(", ")}.` : "\nNothing overdue."}${review ? `\n${review} draft${review > 1 ? "s" : ""} waiting for your review.` : ""}\nGraph leads: ${graphLeads.map(({ gl, cl }) => `${gl.prospectName} ${cl ? `(${cl.stage})` : "(not in pipeline yet)"}`).join(", ")}.`,
        actions: [...(due[0] ? [{ label: `Follow up with ${companyName(core, due[0])}`, kind: "ask" as const, arg: `write a follow-up for ${companyName(core, due[0])}` }] : []), ...graphLeads.filter((x) => x.cl).slice(0, 1).map(({ gl }) => ({ label: `Outreach for ${gl.prospectName}`, kind: "ask" as const, arg: `write outreach for ${gl.prospectName}` }))] });
    }
  } else if (bot === "pipeline") {
    const name = (id: string) => res.leads.find((l) => l.prospectId === id)?.prospectName ?? res.graph.nodes.find((n) => n.id === id)?.name ?? id;
    const mark = t.match(/mark (.+?) (?:as )?(to contact|intro asked|emailed|replied|meeting|won|parked)/);
    if (mark) {
      const l = findLead(res, mark[1]);
      if (l) out.push({ bot, text: `Moving ${l.prospectName} to "${mark[2]}".`, actions: [{ label: "Confirm", kind: "stage", arg: `${l.prospectId}|${mark[2]}` }] });
      else out.push({ bot, text: `I couldn't find "${mark[1]}" among your leads.`, actions: [] });
    } else {
      const ids = Object.keys(pipe);
      if (!ids.length) out.push({ bot, text: "Your pipeline is empty. Add your best leads and I'll track each one: to contact, intro asked, emailed, replied, meeting, won.", actions: [{ label: "Add top 3 leads", kind: "stage", arg: res.leads.slice(0, 3).map((l) => `${l.prospectId}|to contact`).join(",") }] });
      else {
        const rows = STAGES.map((s) => [s, ids.filter((i) => pipe[i].stage === s)] as const).filter(([, v]) => v.length);
        const due = ids.filter((i) => ["intro asked", "emailed"].includes(pipe[i].stage) && age(pipe[i]) >= 4);
        const next = ids.find((i) => pipe[i].stage === "to contact");
        out.push({ bot, text: `${rows.map(([s, v]) => `${s}: ${v.map(name).join(", ")}`).join("\n")}${due.length ? `\nDue for a follow-up: ${due.map(name).join(", ")}.` : "\nNothing overdue."}${next ? `\nNext up: ${name(next)}.` : ""}`,
          actions: next ? [{ label: `Write to ${name(next)}`, kind: "ask", arg: `write outreach for ${name(next)}` }, { label: `Open ${name(next)}`, kind: "lead", arg: next }] : due[0] ? [{ label: `Follow up with ${name(due[0])}`, kind: "ask", arg: `write a follow-up for ${name(due[0])}` }] : [] });
      }
    }
  } else if (bot === "events") {
    out.push({ bot, text: "Opening the event view. Paste the guest list you can see, and I'll rank who's worth meeting and draft an opener for each.", actions: [{ label: "Open the event", kind: "event" }] });
  } else if (bot === "data") {
    const counts = res.graph.nodes.reduce<Record<string, number>>((a, n) => ((a[n.label] = (a[n.label] ?? 0) + 1), a), {});
    out.push({ bot, text: `Your graph has ${res.graph.nodes.length} records and ${res.graph.links.length} links${res.source === "cached" ? " (demo data, fictional)" : " (live from Neo4j)"}:\n${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(" · ")}\nWhere it comes from: funding rounds from Fireround (sample until a key is set), your own notes and conversations, and guest lists you paste. Every record keeps its source link and date. I don't scrape or log into anything.`,
      actions: [{ label: "Paste a guest list", kind: "event" }, { label: "Show recent rounds", kind: "ask", arg: "what changed in the last 60 days" }] });
  }
  return out;
}

export const CREW_SUGGESTIONS = ["What can you all do?", "Who is my ideal customer?", "Who should I sell to this week?", "Who can introduce me to Harborline?", "Write outreach for Harborline", "Where's my pipeline at?", "Show investors and people I know", "What data do we have?"];

/** For the search bar: which agent owns this search, and its answer when it can give a grounded one. */
export function specialistTake(q: string, res: WhyNowResult, core: Core | null = null): { member: CrewMember; reply: CrewReply | null } {
  const bot = route(q);
  const member = CREW.find((c) => c.id === bot)!;
  const grounded = ["scout", "strategist", "data", "events"].includes(bot) || (bot === "pipeline" && !!core?.leads.length) || (bot !== "grapher" && bot !== "concierge" && (!!findLead(res, q) || !!findNode(res, q)));
  const reply = grounded ? handle(q, res, {}, core).find((r) => r.bot === bot) ?? null : null;
  return { member, reply };
}
