import type { UsageEvent } from "./types";

// Credit rate card (shared by server metering and the billing UI).
export const CREDIT_COST: Record<UsageEvent["event"], number> = {
  lead_enriched: 5,
  outreach_sent: 2,
  graph_query: 0.5,
  llm_call: 1,
  search_query: 1,
};

/** Human labels for each meter (these are also the Flexprice feature names). */
export const METER_LABEL: Record<UsageEvent["event"], string> = {
  lead_enriched: "Leads Enriched",
  outreach_sent: "Outreach Sent",
  graph_query: "Graph Queries Evaluated",
  llm_call: "LLM Calls",
  search_query: "Search Queries",
};

/** High-cost pipelines that are gated before they run. */
export const GATED_EVENTS: UsageEvent["event"][] = ["lead_enriched", "outreach_sent"];

/** Price of one credit in USD, used to map per-lead cost onto the ledger. */
export const CREDIT_USD = 0.02;
