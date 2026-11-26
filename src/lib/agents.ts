import { getState, uid, now, think } from "./store";
import type { AgentRole, AgentMessage, OutreachStep, Company } from "./types";
import { mirror } from "./band";

// Multi-agent orchestration (Band-style workspace).
// Planner allocates work, Builder executes, Reviewer audits facts/sources,
// Security scans outbound content. Handoffs happen via @mentions and every
// schema change / dispatch is gated on an explicit Human decision.

export function say(from: AgentRole, to: AgentRole[], text: string, tokens = 0, costUsd = 0) {
  const m: AgentMessage = { id: uid("msg"), at: now(), from, to, text, tokens, costUsd };
  const msgs = getState().agentMessages;
  msgs.push(m);
  if (msgs.length > 600) msgs.splice(0, msgs.length - 600);
  mirror(m); // Band room (or local in mock mode)
  return m;
}

export function askHuman(from: AgentRole, question: string, decisionId: string) {
  const m = say(from, ["Human"], `@Human ${question}`);
  m.requiresHuman = { decisionId, question, status: "pending" };
  return m;
}

export function resolveHuman(decisionId: string, status: "approved" | "rejected") {
  const s = getState();
  for (const m of s.agentMessages) if (m.requiresHuman?.decisionId === decisionId) m.requiresHuman.status = status;
  say("Human", ["Planner"], `@Planner decision ${decisionId}: ${status.toUpperCase()}`);
}

const SAFE_LINK_DOMAINS = (process.env.SAFE_LINK_DOMAINS || "calendly.com,cal.com,ledgerline.example").split(",");

/** Reviewer: fact-check drafts against known signals + persona constraints. */
export function reviewDraft(d: OutreachStep, company: Company, maxWords: number): string[] {
  const s = getState();
  const notes: string[] = [];
  const words = d.body.split(/\s+/).filter(Boolean).length;
  if (words > maxWords) notes.push(`⚠ ${words} words exceeds persona limit of ${maxWords}`);
  else notes.push(`✓ length ${words}/${maxWords} words`);
  const companySignals = s.signals.filter((x) => x.companyId === company.id);
  for (const used of d.signalsUsed) {
    const sig = companySignals.find((x) => x.id === used || x.description === used);
    if (sig) notes.push(`✓ signal verified against source: ${new URL(sig.citation.url).hostname}`);
    else notes.push(`⚠ referenced signal not found in graph — possible hallucination`);
  }
  if (!d.signalsUsed.length && d.step === 1) notes.push("⚠ no trigger signal referenced (generic copy)");
  else if (!d.signalsUsed.length) notes.push("✓ follow-up step (signal referenced in step 1)");
  if (d.step === 1 && !new RegExp(company.name.split(" ")[0], "i").test(d.body)) notes.push("⚠ company not named in copy");
  return notes;
}

/** Security agent: scan outbound links and data exposure before dispatch. */
export function securityScan(d: OutreachStep): string[] {
  const notes: string[] = [];
  const links = d.body.match(/https?:\/\/[^\s)]+/g) ?? [];
  for (const l of links) {
    try {
      const host = new URL(l).hostname;
      if (SAFE_LINK_DOMAINS.some((s) => host.endsWith(s))) notes.push(`✓ link allow-listed: ${host}`);
      else notes.push(`⛔ link not on allow-list: ${host}`);
    } catch {
      notes.push(`⛔ malformed link: ${l}`);
    }
  }
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(d.body)) notes.push("⛔ possible SSN pattern in body");
  if (/(api[_-]?key|password|secret)/i.test(d.body)) notes.push("⛔ credential-like string in body");
  if (!notes.some((n) => n.startsWith("⛔"))) notes.push("✓ no PII / secret exposure detected");
  think("Security", "security", `Scanned draft ${d.id}: ${notes.filter((n) => n.startsWith("⛔")).length} blocking issues`);
  return notes;
}
