# AI GTM Engine

A closed-loop go-to-market system: **plain-language product intake → inferred ICP → cited account & buyer discovery → knowledge graph reasoning → contact enrichment → signal-personalised outreach behind a human approval gate → Kanban pipeline with attribution and analytics.**

Built with Next.js 15, TypeScript and Tailwind. Every external service has a live adapter *and* a fallback, so the full pipeline runs end to end with zero API keys and switches to live data as keys are added.

## Quick start

```bash
npm install
cp .env.example .env.local   # optional: add keys (see below)
npm run dev                  # http://localhost:3000
```

Demo path (≈3 minutes, works with no keys):

1. **Intake**: the form is pre-filled with a sample product (*Ledgerline*, AI accounts-payable automation). Edit it or use the chat on the right. Click **Generate ICP**.
2. **ICP**: review industries (NAICS), size bands, personas, triggers and negative signals, each with a 0.00–1.00 confidence and rationale. Accept or dismiss **expansion segments**. Click **Approve ICP** (HITL gate #1). The same approval also appears as an `@Human` decision in **Agents**.
3. **Accounts**: discovery runs automatically after approval: accounts with inline citations, buyers, trigger signals, negative-signal filtering (hiring freeze, excluded region), composite Fit+Intent score with Tier A/B/C, enrichment status (email verification, MX, LinkedIn) and a competitor map.
4. **Knowledge graph**: Company / Person / Product / Competitor / Signal nodes. Click an insight to highlight its multi-hop path and see the Cypher: warm intro paths, job posting → active buying cycle, competitor displacement.
5. **Review queue**: 3-touch Email + LinkedIn sequences, A/B by value prop, with Reviewer (fact check) and Security (link/PII scan) notes. **Approve / Edit / Reject** (HITL gate #2), then **Dispatch**.
6. **Pipeline**: Kanban (Matched → Contacted → Replied → Meeting Booked → Closed). Click **Simulate inbound replies** to see AI-driven moves; drag a card to make a rep move. Every card shows whether the AI or a rep moved it.
7. **Analytics**: funnel conversion, segmentation by industry and tier, and variant × channel × value prop split tests.
8. **Usage & credits**: metered events, per-lead cost ledger. Click **Simulate low balance**, then **Enrich Tier B too** on Accounts to watch the credit gate block the enrichment pipeline.

The dark **Agent thinking** panel streams reasoning steps, graph traversals, search calls and validation logs live.

## API keys

| Variable | What it turns on | Without it |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude for ICP inference, intake chat, **live web discovery with citations** (server-side web search), competitor mapping, outreach copy | Deterministic heuristic engine + labelled DEMO dataset |
| `TAVILY_API_KEY` / `SERPER_API_KEY` | Search retrieval feeding Claude extraction; continuous signal refresh | Claude web search (if Anthropic key) or demo data |
| `HUNTER_API_KEY` / `APOLLO_API_KEY` | Verified email + LinkedIn resolution | Pattern-guessed email; **real DNS MX check** still runs for real domains |
| `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD` | Mirrors the graph to Neo4j (idempotent `MERGE`) so the shown Cypher can be run in Neo4j Browser | In-process property graph |
| `FLEXPRICE_API_KEY` | Sends every metered event to Flexprice | Local ledger (credit gating still enforced) |
| `SENDGRID_API_KEY` + `OUTREACH_LIVE_SEND=true` | Real email dispatch of approved messages | Dispatch is simulated and logged |

Demo-mode companies are fictional (`.example` domains) and marked **DEMO** in the UI, so no real people are invented. With live keys, the Reviewer drops any prospect whose citation URL was not actually retrieved.

## Project layout

```
src/lib/
  types.ts       domain model (ICP, Company, Person, Signal, Graph, Outreach, Lead, Usage…)
  store.ts       in-memory state + JSON persistence (data/state.json), audit + thinking log
  llm.ts         Claude adapter (JSON output, web search, token/cost telemetry, heuristic fallback)
  intake.ts      conversational intake → structured form
  pipeline.ts    ICP → discovery → scoring → graph → enrichment → outreach → HITL → dispatch → stages
  graph.ts       property graph, multi-hop reasoning queries, Neo4j mirror
  providers.ts   Tavily / Serper / Hunter / Apollo adapters, DNS MX validation
  agents.ts      Planner / Builder / Reviewer / Security roles, @mentions, HITL decisions
  billing.ts     metering, credit gate, Flexprice sync, per-lead ledger
src/app/api/     /api/state (GET) · /api/action (POST command bus)
src/components/  one view per module
docs/ARCHITECTURE.md   system design, ontology, query logic, reasoning loops
```

## Scripts

`npm run dev` · `npm run build` · `npm start` · `npm run lint`

CI (`.github/workflows/ci.yml`) runs lint, type check and build, plus Snyk Open Source (SCA) and Snyk Code (SAST) when a `SNYK_TOKEN` secret is set.

## Why-now graph (funding-triggered outbound)

Sidebar tab **★ Why now**. Click a lead and the 3D graph lights the path from a fresh funding round, through the investor, to the Ledgerline customers that investor also backs, ending in a warm intro. A before/after impact card follows.

- Seed (fictional companies): `src/lib/whynow/seed.ts`. Dates are "days ago" and are turned into real dates when the seed is loaded.
- Query and score: `WHY_NOW_CYPHER` in `src/lib/whynow/engine.ts`. The same logic also runs in-process, so cached mode ranks leads identically.
- Neo4j: set `NEO4J_URI`, `NEO4J_USER` and `NEO4J_PASSWORD` (Aura works). The demo graph is seeded automatically and idempotently, with every node tagged `ws:'whynow'`. If Neo4j fails or takes longer than the timeout, the view falls back to cached data and skips Neo4j for 60 s.
- Seed as a Cypher script for Neo4j Browser: `GET /api/whynow?format=cypher`.
- The reply rates on the impact card are labelled assumptions (`seed.ts › assumptions`).
