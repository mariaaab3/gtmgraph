# gtmgraph: AI GTM Engine

**Other GTM tools automate spam. Ours automates trust.**

A closed-loop go-to-market engine built for HackWithBay 4.0. Describe your product in plain language and it infers your ICP, finds accounts with a reason to buy *this week* (fresh funding, a new job req, a renewal window), maps them in a 3D knowledge graph, finds the warmest human path from you to the buyer, drafts outreach that cites real signals, and sends nothing until a person approves it. A Kanban pipeline and analytics close the loop, and every reply flows back into the graph.

```
Intake → ICP (with confidence) → [approve] → cited discovery → knowledge graph (Neo4j)
      → warm paths + why-now → enrichment → outreach drafts → [approve] → dispatch → pipeline & analytics
```

| Knowledge graph (clusters) | Spin-off: who you know × who funds them | Compare two saved graphs |
|---|---|---|
| ![Cluster view](docs/screenshots/C3-bevy-clusters.png) | ![Spin-off](docs/screenshots/C4-bevy-spinoff.png) | ![Compare](docs/screenshots/G2-compare.png) |
| **Your crew** | **Crew pipeline** | **Dev bots** |
| ![Your crew](docs/screenshots/K0-crew-roster.png) | ![Crew pipeline](docs/screenshots/K2-pipeline.png) | ![Dev bots](docs/screenshots/B2-bots.png) |
| **Review queue** | **Pipeline** | **Combined graph** |
| ![Review queue](docs/screenshots/Review_queue.png) | ![Pipeline](docs/screenshots/Pipeline.png) | ![Combined](docs/screenshots/G3-combined.png) |

**Demo video:** _add link_ · **Live demo:** _add link_ · **Architecture:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · **Demo script:** [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) · **Pitch:** [docs/PITCH.md](docs/PITCH.md)

---

## What it does

| Module | What you see |
|---|---|
| **1. Intake & ICP** | Chat or form. Output: industries with NAICS codes, headcount and revenue bands, buyer personas, trigger events, negative signals, each with a **0.00 to 1.00 confidence** and rationale. Expansion segments you can **accept, adjust or dismiss**. ICP approval is HITL gate #1. |
| **2. Discovery** | Accounts and named buyers with **inline source citations** (anything not actually retrieved is dropped), negative-signal filtering, Fit + Intent score and Tier A/B/C. Competitor map: direct / indirect / alternative, positioning, pricing. |
| **3. Knowledge graph** | Neo4j model of Company, Person, Product, Competitor, Signal plus Investor, FundingRound, Memory, Conversation, Event and You. Rendered in 3D by a Bevy (Rust → WebAssembly) engine that morphs between views. Default view: four floating clusters (Who you know, Who funds them, Companies to sell to, Your customers) with You in the middle; pick two or more to **spin off** a graph of just those groups and the links between them. Each lead opens into its own world with the why-now path. Ask anything and the view agent builds a view for it (search target, timeline, event, stacked layers). Every view is saved as a card you can reopen, **compare** side by side, or **combine**. Nine dev bots (◉ bots) keep it current behind the scenes: proposers (Organizer + 4 layer keepers) that wait for your approval, readers (View agent, Visual critic) that never write, and writers (Funding feed, Event triage) that only add sourced records. Multi-hop Cypher for warm intros, job req → buying cycle and competitor displacement, shown in the UI. |
| **4. Enrichment & outreach** | Verified email (Hunter + MX), LinkedIn, HQ. 3-touch Email + LinkedIn sequences that cite the why-now signal and the warm path, A/B by value prop. Reviewer fact check + Security scan. **Approve / Edit / Reject** is HITL gate #2. |
| **5. Pipeline & dashboard** | Kanban: Matched → Contacted → Replied → Meeting Booked → Closed/Lost. Every move tagged AI or rep, full audit log, conversion by industry and tier, split-test analytics. |
| **Your crew** | One chat for everything. A Concierge routes each request to the agent for that stage: Strategist (ICP and scoring), Scout (leads), Grapher (build, compare, combine graphs), Researcher (briefs), Connector (warm intros), Outreach (drafts and a 3-step sequence, never sends), Pipeline (stages, what's due), Event host and Data keeper (sources). |
| **Events** | "Who should I meet at HackWithBay?" ranks attendees by buyer fit, interests, people you already know and organiser role. Inputs: your calendar export, the public event page, and a guest list you paste yourself, parsed in the browser and never saved. Only people you mark *plan to meet* are stored, and after you meet them, the conversation becomes a warm `KNOWS` edge. |
| **Band (bonus)** | Planner, Builder, Reviewer and Security post into a live Band room with their own keys and hand off with `@mentions`, joined by the Organizer, layer keepers and Visual critic. Schema changes and dispatch wait for `@Human` ("Needs @Human" filter). Telemetry: messages, tokens and cost per agent, delivery status per message, top handoffs. |
| **Flexprice (bonus)** | Metered events (Leads Enriched, Outreach Sent, Graph Queries Evaluated, LLM Calls, Search Queries) sent to Flexprice; a prepaid wallet; `requireCredits()` gates enrichment and dispatch *before* they run; header meter turns red when gated; per-lead cost ledger at $0.02 per credit. |
| **Snyk** | SCA + SAST in CI on the dispatch and enrichment services. |

The relationship layer is the edge: you can brief the engine on anyone you know, log a conversation ("great coffee with Elena"), and the warmth of every path through that person updates. An organizer agent reads each node's key memories and *proposes* new connections; nothing touches the main model until you approve.

---

## Quick start

Requires Node 20+ (CI uses 22). `.env.example` lists every variable.

```bash
git clone https://github.com/mariaaab3/gtmgraph.git && cd gtmgraph
npm install
cp .env.example .env.local   # optional: every key is optional
npm run dev                  # http://localhost:3000
```

- `http://localhost:3000` is the full app (sidebar: Intake, ICP, Accounts, Knowledge graph, ★ Why now, Review queue, Pipeline, Analytics, Agents, Usage & credits, Audit log).
- `http://localhost:3000/stage` is the full-screen 3D why-now graph with the guided tour.

**It runs end to end with zero API keys.** Every external service has a live adapter and a deterministic fallback, and the demo dataset uses fictional companies on `.example` domains, labelled DEMO. Add keys to switch each stage to live data.

### Environment variables

| Variable | Turns on | Without it |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude for ICP inference, intake chat, cited web discovery, competitor mapping, outreach copy, agents | Heuristic engine + demo dataset |
| `TAVILY_API_KEY` / `SERPER_API_KEY` | Search retrieval for discovery, signal refresh and public headlines for event attendees | Claude web search (if Anthropic key) or demo data |
| `FIRECRAWL_API_KEY` | Live **Fireround** funding feed (via Firecrawl's Alexandria API, 5 Firecrawl credits per call). `POST /api/fireround {action:"pull"}` pulls rounds, caches them and upserts to Neo4j | Labelled sample rounds (`data/fireround-sample.json`) |
| `APIFY_TOKEN` (with `ANTHROPIC_API_KEY`) | ICP matching: Google Search actor finds matching companies, Website Content Crawler reads their about, team, careers and news pages; Claude extracts industry, size, hiring and tech signals and named leaders, each with its source page. People come only from company team pages and press, never LinkedIn scrapers. Runs are metered and cached | Demo data |
| `HUNTER_API_KEY` / `APOLLO_API_KEY` | Verified email, LinkedIn, work history | Pattern-guessed email; real DNS MX check still runs |
| `NEO4J_URI` / `NEO4J_USER` (or `NEO4J_USERNAME`) / `NEO4J_PASSWORD` | Neo4j as the canonical graph (Aura works); seeded idempotently | In-process graph running the same queries |
| `FLEXPRICE_API_KEY`, `FLEXPRICE_REGION` (`us` / `india` / `eu` / `canada`), `FLEXPRICE_CUSTOMER_ID` (optional) | Sends every metered event to Flexprice and creates the customer, metered features and prepaid wallet | Local ledger, labelled mock; credit gate still enforced |
| `FLEXPRICE_WALLET_AUTHORITATIVE=true` (optional) | Flexprice's wallet balance drives the gate (only once prices are attached to features) | Local balance drives the gate |
| `BAND_KEY_PLANNER`, `BAND_KEY_BUILDER`, `BAND_KEY_REVIEWER`, `BAND_KEY_SECURITY` (or one `BAND_AGENT_KEYS` JSON); optional `BAND_API_URL`, `BAND_CHAT_ID` | Each agent posts to a live Band room with its own key and @mentions | Built-in agent channel, labelled mock |
| `UNIPILE_API_KEY`, `UNIPILE_DSN`, `UNIPILE_LINKEDIN_ACCOUNT_ID` / `UNIPILE_EMAIL_ACCOUNT_ID` + `OUTREACH_LIVE_SEND=true` | Approved messages go out from *your own* LinkedIn / Gmail / Outlook account, paced and capped per run | Falls back to SendGrid, then simulation |
| `SENDGRID_API_KEY`, `SENDGRID_FROM` + `OUTREACH_LIVE_SEND=true` | Real email for approved messages | Dispatch simulated and logged |
| `SAFE_LINK_DOMAINS`, `CREDIT_GRANT`, `ANTHROPIC_MODEL` (optional) | Link allow-list for the Security scan, starting credits (default 500), model override | Defaults |

Keys stay on the server; the UI shows them masked (`••••1234`). Put real values only in `.env.local`, which is git-ignored.

**Cloud sandboxes or proxied networks:** start Node with `NODE_USE_ENV_PROXY=1` so server-side `fetch` uses the proxy (`NODE_USE_ENV_PROXY=1 npm run dev`). On a laptop, plain `npm run dev` is fine.

### Live integrations (tested 2026-11-24)

| Integration | State on the demo account |
|---|---|
| **Band** | Planner, Builder, Reviewer and Security registered as Band agents, each with its own key, posting into one shared room (`BAND_CHAT_ID`) |
| **Flexprice** (US region) | Customer `gtm-demo-org`, 5 metered features, prepaid wallet with 500 credits; events ingested live. The wallet only decreases once prices are attached to the features, so the local balance drives the gate |
| **Neo4j Aura** | Connected; the main model seeds itself idempotently |
| **Apify** | Token verified |

Everything else runs in labelled demo mode until its key is added.

### Turning on the bonuses

**Flexprice:** set the Flexprice variables, open **Usage & credits** and click **Set up account**. It creates or finds the customer, adds one metered feature per meter (Leads Enriched, Outreach Sent, Graph Queries Evaluated, LLM Calls, Search Queries) and a prepaid wallet seeded with the credit grant. Events go to `POST /v1/events/bulk` with retries that reuse the same `event_id`, so Flexprice de-duplicates. The wallet balance is read back every 15 s.

**Band:** create four agents in Band (app.band.ai or Band Desktop) named Planner, Builder, Reviewer and Security, add their keys, open **Agents** and click **Connect Band room**. The Planner creates a room and adds the other agents and you. Every channel message is then posted with the sending agent's own key, so Band Desktop shows the same live conversation.

| Band agents | Flexprice billing |
|---|---|
| ![Band agent room](docs/screenshots/agents-band.png) | ![Flexprice usage and credits](docs/screenshots/billing-flexprice.png) |

### Using Neo4j

1. Create a free Aura instance (or `docker run -p7474:7474 -p7687:7687 -e NEO4J_AUTH=neo4j/password neo4j:5`).
2. Set the three `NEO4J_*` variables and restart.
3. Open ★ Why now: the graph seeds itself (`MERGE`, nodes tagged `ws:'whynow'`).
4. To inspect it in Neo4j Browser, `GET /api/whynow?format=cypher` returns the seed as a Cypher script. Every reasoning query is shown in the UI so you can paste and run it.

If Neo4j is slow or unreachable, the view falls back to cached data and retries after 60 s.

Why-now internals:
- Seed (fictional companies): `src/lib/whynow/seed.ts`. Dates are stored as "days ago" and turned into real dates when the seed loads.
- Query and score: `WHY_NOW_CYPHER` in `src/lib/whynow/engine.ts`. The same logic runs in-process, so cached mode ranks leads identically.
- The reply rates on the before/after impact card are labelled assumptions (`seed.ts › assumptions`), not benchmarks.

### Graph views

- `http://localhost:3000/stage` is the full-screen graph with the guided tour. Add `?engine=bevy` for the Bevy renderer.
- Useful parameters: `?event=sample` (HackWithBay attendee triage with a fictional rehearsal guest list), `?groups=people,capital` (spin-off), `?lead=pro_harborline` (open a lead's world), `?q=who+can+intro+me+to+a+healthcare+CFO` (search view), `?stacked=1` (old stacked layers).
- Info cards can be dragged out of the way or shrunk to a tab.

The Bevy renderer is prebuilt in `public/bevy/` (`gtm_graph.js`, `gtm_graph_bg.wasm`). Its source is in `bevygraph/` (Bevy 0.16, `wasm-bindgen` 0.2.100). To rebuild:

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.100
cd bevygraph && cargo build --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir ../public/bevy target/wasm32-unknown-unknown/release/gtm_graph.wasm
```

A static build (`NEXT_PUBLIC_STATIC=1`) serves the graph with no server, answering API calls in the browser; that is what the hosted demo runs.

---

## Demo path (about 3 minutes, no keys needed)

1. **Intake:** the form is pre-filled with *Ledgerline* (AI accounts-payable automation). Click **Generate ICP**.
2. **ICP:** review fields and confidences, accept or dismiss an expansion segment, **Approve ICP**.
3. **Accounts:** cited accounts, buyers, signals, filtered accounts with reasons, scores, competitor map.
4. **★ Why now:** follow the tour. Start in the cluster view, spin off *Who you know × Who funds them*, open the top lead's world (fresh round → investor who also backs your customers → your warm path to the buyer), log a conversation and watch warmth change, ask a question, then compare and combine saved graphs. Approve an organizer proposal.
5. **Review queue:** Approve / Edit / Reject, then **Dispatch**.
6. **Pipeline:** **Simulate inbound replies**, drag a card (rep move vs AI move).
7. **Analytics**, then **Agents** (Band room, approve the ICP from the `@Human` card).
8. **Usage & credits:** click **Simulate low (12)**, then **Enrich** on Accounts. The header meter turns red, Security posts a ⛔ gate and the gate log shows the blocked call. Click **+200 credits** to reopen it.

---

## Data and privacy

- No scraping of private data and no logins on your behalf (no Luma login). A guest list is only used if you paste it yourself; it is parsed in your browser and never saved.
- Sources: public company sites, press releases, funding announcements, public job boards (Greenhouse / Lever JSON), enrichment APIs, and what you upload yourself (LinkedIn connections CSV, CRM export, calendar export, a "people I want to meet" list).
- Every `Signal` and `FundingRound` keeps its `source_url` and date. Relationships about real people are never invented.
- Keys stay server-side. Live email is double opt-in.

---

## Project layout

```
src/lib/
  types.ts         domain model
  store.ts         state, audit log, thinking log
  llm.ts           Claude adapter (JSON + zod, web search, token/cost telemetry, fallback)
  intake.ts        conversational intake → structured form
  pipeline.ts      ICP → discovery → scoring → graph → enrichment → outreach → HITL → dispatch → stages
  graph.ts         property graph, multi-hop reasoning, Neo4j mirror
  providers.ts     Tavily / Serper / Hunter / Apollo adapters, DNS MX validation
  agents.ts        Planner / Builder / Reviewer / Security, @mentions, HITL decisions
  billing.ts       metering, credit gate, Flexprice sync, per-lead ledger
  whynow/          canonical graph model, seed, Neo4j driver, memories, lens, organizer agent,
                   viewAgent.ts (request → view spec), scene.ts (scene for Bevy), events.ts, fireround.ts
src/app/api/       /api/state · /api/action · /api/whynow · /api/whynow/organizer · /api/events · /api/fireround
src/components/    one view per module; BevyGraph.tsx (Bevy renderer), WhyNowGraph3D.tsx (three.js renderer),
                   whynowClusters.ts (cluster view + spin-off), SavedGraphs.tsx (cards, compare, combine)
bevygraph/         Rust source of the Bevy WebAssembly renderer
public/bevy/       prebuilt renderer
data/              sample Fireround rounds
docs/              ARCHITECTURE.md, DEMO_SCRIPT.md, PITCH.md, APP_NOTES.md (original app README), screenshots
```

## Scripts

`npm run dev` · `npm run build` · `npm start` · `npm run lint` · `npx tsc --noEmit`

CI (`.github/workflows/ci.yml`) runs lint, type check and build, plus Snyk Open Source (SCA) and Snyk Code (SAST) when the `SNYK_TOKEN` secret is set.

## Tech

Next.js 15, React 19, TypeScript, Tailwind, Bevy (Rust → WebAssembly), three.js / react-force-graph-3d, Neo4j, Claude (Anthropic SDK), zod, Tavily / Serper, Apify, Fireround via Firecrawl, Hunter / Apollo, Unipile, SendGrid, Flexprice, Band, Snyk.

## Built by

Maria, solo, for HackWithBay 4.0.
