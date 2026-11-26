// Core domain types for the AI GTM Engine.

export type Confidence = number; // 0.00 – 1.00

export interface Citation {
  url: string;
  title: string;
  snippet: string;
  retrievedAt: string;
}

export interface ProductIntake {
  name: string;
  description: string;
  features: string;
  constraints: string;
  customers: string; // existing customers / reference wins
  pricing: string; // pricing framework, ACV, monetization
  regionsExcluded: string;
  chat: { role: "user" | "assistant"; content: string }[];
}

export interface Field<T> {
  value: T;
  confidence: Confidence;
  rationale: string;
}

export interface Persona {
  title: string;
  function: string;
  seniority: "C-Level" | "VP" | "Director" | "Manager" | "IC";
  pains: string[];
  tone: string;
  maxWords: number;
  cta: string;
}

export interface ICP {
  summary: string;
  industries: Field<{ name: string; naics: string }[]>;
  companySize: Field<{ minEmployees: number; maxEmployees: number; revenueBand: string; headcountTiers?: string[]; revenueBands?: string[] }>;
  geographies: Field<string[]>;
  personas: Field<Persona[]>;
  triggers: Field<string[]>;
  negativeSignals: Field<string[]>;
  valueProps: Field<string[]>;
  version: number;
  approved: boolean;
  /** Mean of the field confidences, 0.00–1.00. */
  overallConfidence?: number;
  /** "claude" when the model produced schema-valid JSON, "heuristic" otherwise. */
  engine?: "claude" | "heuristic";
}

export type ExpansionStatus = "suggested" | "accepted" | "dismissed";
export interface ExpansionSegment {
  id: string;
  name: string;
  naics: string;
  reasoning: string;
  evidence: Citation[];
  confidence: Confidence;
  status: ExpansionStatus;
  /** Set when the founder edited the suggestion before accepting it. */
  adjusted?: boolean;
  original?: { name: string; naics: string };
}

export interface Signal {
  id: string;
  companyId: string;
  type: "funding" | "exec_hire" | "job_posting" | "tech_change" | "renewal" | "churn" | "expansion" | "negative";
  description: string;
  date: string;
  citation: Citation;
  strength: Confidence;
}

export interface Company {
  id: string;
  name: string;
  domain: string;
  industry: string;
  naics: string;
  employees: number;
  revenueBand: string;
  hq: string;
  description: string;
  citations: Citation[];
  fitScore: number; // 0-100
  intentScore: number; // 0-100
  score: number; // composite 0-100
  tier: "A" | "B" | "C";
  scoreBreakdown: string[];
  excluded: boolean;
  excludedReason?: string;
  usesCompetitor?: string;
  domainVerified?: boolean;
  source: "live" | "demo";
}

export type EmailStatus = "unverified" | "valid" | "risky" | "invalid";
export interface Person {
  id: string;
  name: string;
  title: string;
  companyId: string;
  seniority: Persona["seniority"];
  linkedin?: string;
  linkedinVerified?: boolean;
  email?: string;
  emailStatus: EmailStatus;
  mxValid?: boolean;
  emailConfidence?: Confidence;
  enrichedBy?: string;
  previousEmployers: string[];
  school?: string;
  citations: Citation[];
  source: "live" | "demo";
}

export interface Competitor {
  id: string;
  name: string;
  domain: string;
  category: "direct" | "indirect" | "alternative";
  positioning: string;
  valueProps: string[];
  pricing: string;
  ourAdvantage: string;
  citations: Citation[];
}

export type Channel = "email" | "linkedin";
export type DraftStatus = "pending_review" | "approved" | "rejected" | "sent";
export interface OutreachStep {
  id: string;
  leadId: string;
  personId: string;
  companyId: string;
  step: number;
  dayOffset: number;
  channel: Channel;
  variant: "A" | "B";
  valuePropAngle: string;
  subject?: string;
  body: string;
  signalsUsed: string[];
  status: DraftStatus;
  reviewerNotes: string[];
  editedByRep: boolean;
  /** Relationship-first: a warm-intro ask to a mutual connection goes before any cold touch. */
  kind?: "warm_intro" | "cold";
  introVia?: { personId: string; name: string; bridge: string; path: string[] };
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  sentAt?: string;
}

export type Stage = "Matched" | "Contacted" | "Replied" | "Meeting Booked" | "Closed Won" | "Closed Lost";
export const STAGES: Stage[] = ["Matched", "Contacted", "Replied", "Meeting Booked", "Closed Won", "Closed Lost"];

export type Actor = "ai" | "rep" | "system";
export interface Lead {
  id: string;
  personId: string;
  companyId: string;
  stage: Stage;
  owner: string;
  history: { stage: Stage; at: string; actor: Actor; actorName: string; note?: string }[];
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: Actor;
  actorName: string;
  action: string;
  target?: string;
  detail?: string;
}

export interface ThinkingStep {
  id: string;
  at: string;
  agent: AgentRole;
  kind: "reasoning" | "graph" | "validation" | "search" | "enrich" | "llm" | "billing" | "security";
  text: string;
}

export type AgentRole = "Planner" | "Builder" | "Reviewer" | "Security" | "Human" | "Organizer" | "Visual critic" | `${string} keeper`;
export interface AgentMessage {
  id: string;
  at: string;
  from: AgentRole;
  to: AgentRole[];
  text: string;
  tokens: number;
  costUsd: number;
  requiresHuman?: { decisionId: string; question: string; status: "pending" | "approved" | "rejected" };
}

export interface UsageEvent {
  id: string;
  at: string;
  event: "lead_enriched" | "outreach_sent" | "graph_query" | "llm_call" | "search_query";
  quantity: number;
  credits: number;
  leadId?: string;
  usd?: number;
  synced: "flexprice" | "local" | "queued";
}

export interface GraphNode {
  id: string;
  label: "Company" | "Person" | "Product" | "Competitor" | "Signal" | "School" | "ICP" | "Segment" | "Persona";
  name: string;
  props: Record<string, unknown>;
}
export type EdgeType =
  | "works_at"
  | "competes_with"
  | "matched_to"
  | "contacted_via"
  | "replied_to"
  | "previously_employed_at"
  | "has_signal"
  | "uses"
  | "studied_at"
  | "has_icp"
  | "targets"
  | "for_persona"
  | "watches_for";
export interface GraphEdge {
  id: string;
  type: EdgeType;
  from: string;
  to: string;
  props: Record<string, unknown>;
}

export interface Insight {
  id: string;
  kind: "warm_intro" | "job_to_cycle" | "displacement";
  title: string;
  path: string[]; // node names along the path
  pathIds: string[];
  cypher: string;
  targetCompanyId: string;
}

export interface AppState {
  mode: { llm: "live" | "mock"; search: "live" | "mock"; enrich: "live" | "mock"; billing: "flexprice" | "local" };
  intake: ProductIntake;
  icp: ICP | null;
  expansions: ExpansionSegment[];
  companies: Company[];
  people: Person[];
  competitors: Competitor[];
  signals: Signal[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  insights: Insight[];
  outreach: OutreachStep[];
  leads: Lead[];
  audit: AuditEntry[];
  thinking: ThinkingStep[];
  agentMessages: AgentMessage[];
  usage: UsageEvent[];
  credits: { balance: number; granted: number; gatedThreshold: number };
  telemetry: { tokens: number; costUsd: number; llmCalls: number };
  busy: string | null;
  /** Provenance of the real sourced dataset, when discovery used it. */
  provenance?: { facts: number; sourced: number; pctSourced: number; companies: number; investors: number; leaders: number; emails: number; hiringSignals: number; competitors: number; builtAt: string };
  lastSignalRefresh?: string;
}
