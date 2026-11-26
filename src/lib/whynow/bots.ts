// The bots that work inside the graph, in one place: who they are, what they read,
// what they may write, and who they report to. The panel, the docs and Band all read this.
//
// Three tiers, by how much they can change the main model:
//   1. Readers  - build views, never write.
//   2. Proposers - suggest links and views; nothing lands until you approve.
//   3. Writers  - write only from a source you gave them, with a source link on every record.

export type BotTier = "reader" | "proposer" | "writer";
export interface Bot {
  id: string; name: string; tier: BotTier; color: string; reportsTo: string | null;
  job: string; reads: string; writes: string; trigger: string; guardrail: string;
}

export const BOTS: Bot[] = [
  { id: "organizer", name: "Organizer", tier: "proposer", color: "#3ee0ff", reportsTo: null,
    job: "Runs the team. Takes the keepers' proposals, checks them against the schema, removes duplicates, and asks you to approve.",
    reads: "Every node's top 3 key memories, plus all pending proposals", writes: "RELATED links and saved views, only after you tap Approve",
    trigger: "Always on, one step every 3 s while the page is open", guardrail: "Schema check, must cite 2 memories, skips pairs already linked" },
  { id: "keeper_people", name: "Who you know keeper", tier: "proposer", color: "#ffd166", reportsTo: "organizer",
    job: "Looks after your contacts. Finds people who share a community, employer or event, and outlines warm paths.",
    reads: "Person, You and Event memories", writes: "Nothing directly. Hands proposals to the Organizer",
    trigger: "When a contact gets a new memory or conversation", guardrail: "Never invents a relationship; every link cites your own notes" },
  { id: "keeper_capital", name: "Who funds them keeper", tier: "proposer", color: "#b38cff", reportsTo: "organizer",
    job: "Looks after investors and rounds. Spots shared investors and co-investors across your customers and prospects.",
    reads: "Investor and FundingRound memories", writes: "Nothing directly. Hands proposals to the Organizer",
    trigger: "When a round lands (Fireround feed) or an investor memory changes", guardrail: "Only links investors named in a sourced round" },
  { id: "keeper_market", name: "Companies to sell to keeper", tier: "proposer", color: "#5ea8ff", reportsTo: "organizer",
    job: "Looks after prospects, signals and competitors. Groups companies by segment and flags fresh buying signals.",
    reads: "Prospect, Signal and Competitor memories", writes: "Nothing directly. Hands proposals to the Organizer",
    trigger: "When a signal is added or a company is scored", guardrail: "Signals need a source URL and a date" },
  { id: "keeper_world", name: "Your customers keeper", tier: "proposer", color: "#4fd18b", reportsTo: "organizer",
    job: "Looks after customers and their results, the proof that makes a warm intro land.",
    reads: "Customer and Outcome memories", writes: "Nothing directly. Hands proposals to the Organizer",
    trigger: "When a customer outcome is logged", guardrail: "Outcomes come from your own records only" },
  { id: "view_agent", name: "View agent", tier: "reader", color: "#fff4d6", reportsTo: "organizer",
    job: "Turns each request into a view: clusters, a spin-off, a white-core search, a timeline, a lead's world or an event.",
    reads: "The main model and node memories (full-text index)", writes: "Nothing. Each view is saved as a card in your browser",
    trigger: "Every search or suggested question", guardrail: "Read-only; the data never forks" },
  { id: "fireround", name: "Funding feed", tier: "writer", color: "#ff9f43", reportsTo: "keeper_capital",
    job: "Pulls recent funding rounds from Fireround and adds companies, rounds, investors and funding signals.",
    reads: "Fireround via Firecrawl's API (5 credits a call)", writes: "Prospect, FundingRound, Investor, Signal (ws 'fireround'), idempotent MERGE",
    trigger: "When you press pull, capped at 5 pages", guardrail: "Source link and date on every record; sample data until a key is set" },
  { id: "event_triage", name: "Event triage", tier: "writer", color: "#ffffff", reportsTo: "keeper_people",
    job: "Ranks a guest list you paste for an event and drafts who to meet and what to say.",
    reads: "Your pasted guest list, your goals, public event page", writes: "Only people you mark 'plan to meet' or 'met' (WANTS_TO_MEET, KNOWS)",
    trigger: "When you paste a list", guardrail: "Nothing stored until you act; unmatched names dropped; no bulk import or scraping" },
  { id: "visual_critic", name: "Visual critic", tier: "reader", color: "#ff6fb1", reportsTo: "organizer",
    job: "Screenshots each view and scores how readable it is: overlap, clutter, contrast, labels. Suggests fixes.",
    reads: "Rendered screenshots of the views", writes: "A scorecard, never the graph",
    trigger: "After each build", guardrail: "Advises only" },
];

export const TIERS: { id: BotTier; name: string; blurb: string }[] = [
  { id: "proposer", name: "Proposers", blurb: "Suggest links and views. Nothing lands until you approve." },
  { id: "reader", name: "Readers", blurb: "Build views and reports. Never write." },
  { id: "writer", name: "Writers", blurb: "Write only from a source you gave them, with a link on every record." },
];
