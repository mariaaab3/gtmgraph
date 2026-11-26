# AI GTM Engine: System Design & Architecture

> **Other GTM tools automate spam. Ours automates trust.**
> The engine finds the accounts worth selling to *right now*, then finds the warmest human path into each one, and never sends a word without your approval.

---

## 1. The problem and the loop

Early-stage B2B teams run go-to-market across five disconnected tools: an ICP slide deck, ad-hoc web searches, an enrichment tool, a mail client and a spreadsheet CRM. Context dies at every handoff, so targeting drifts, copy goes generic and reply rates collapse.

The engine replaces those five tools with one closed loop that writes everything it learns into a single knowledge graph and reads from that graph at every step:

```
 Intake ─▶ ICP engine ─▶ [HITL #1: approve ICP] ─▶ Discovery ─▶ Negative filter ─▶ Scoring
                                                                                     │
                                                                                     ▼
 Dashboard ◀─ Stage tracking ◀─ Dispatch ◀─ [HITL #2: approve copy] ◀─ Outreach ◀─ Enrichment
     │                                                                     ▲
     │                                                         warm paths, why-now signals
     ▼                                                                     │
  replies / stage changes / logged conversations ─────▶  KNOWLEDGE GRAPH (Neo4j)  ◀── fresh signals
```

What makes it different from a sequencer:

1. **Why now.** Funding rounds, exec hires, job requisitions and renewal windows are first-class graph nodes, so every lead arrives with a reason to talk *this week*, plus a source link.
2. **Way in.** The graph holds *your* relationships (people you know, how warm they are, what you last talked about), so it ranks accounts by how reachable they are through people who trust you, not just by fit.
3. **Human gate.** Agents only *propose*. ICP versions, new graph links and every outbound message wait for a person to approve.

---

## 2. System tiers

| Tier | Implementation | Notes |
|---|---|---|
| Frontend | Next.js 15 App Router, React 19, Tailwind | Editorial headings over dense tables; Kanban; HITL review terminal; live "Agent thinking" panel |
| Graph renderer | **Bevy 0.16 (Rust → WebAssembly)**, with `react-force-graph-3d` + three.js as fallback | The page sends a declarative *scene* (positions, colours, labels, planes, rings, camera goal) to `set_scene`; Bevy morphs from the current form to the new one and reports clicks back via `window.gtmGraphPick(id)` |
| API | `/api/state` (read model), `/api/action` (command bus), `/api/whynow`, `/api/whynow/organizer`, `/api/events`, `/api/fireround` | Long steps run as background tasks; a `busy` flag prevents overlapping runs |
| Reasoning | Claude via `@anthropic-ai/sdk` (`src/lib/llm.ts`) | JSON-only responses validated with zod, per-task effort, refusal fallbacks, token and $ telemetry |
| Graph | **Neo4j** (Aura or local) as the canonical model; in-process mirror of the same queries as fallback | Every reasoning query's Cypher is shown in the UI; seed is idempotent `MERGE` tagged `ws:'whynow'` |
| Discovery | Tavily / Serper / Apify (Google Search + Website Content Crawler) → Claude extraction; Fireround (via Firecrawl) for funding rounds, or Claude server-side web search | Citations restricted to URLs actually retrieved |
| Enrichment | Hunter (finder + verifier), Apollo (people/match), DNS MX lookup | Deterministic fallback when no keys |
| Messaging | Unipile (sends from the founder's own LinkedIn / Gmail / Outlook, paced and capped), then SendGrid; both need `OUTREACH_LIVE_SEND=true`, simulated otherwise; LinkedIn drafted, exported as tasks | Link allow-list + PII scan before dispatch |
| Agents | Planner / Builder / Reviewer / Security (Band roles); **Your crew**: a Concierge routing to 9 user-facing agents, one per stage; 9 graph-internal dev bots in three tiers (proposers, readers, writers) | Shared channel, `@mention` handoffs, HITL decisions |
| Billing | Local credit ledger + Flexprice event ingest | Gate runs *before* the costly call |
| CI / security | GitHub Actions: lint, type check, build; Snyk Open Source (SCA) + Snyk Code (SAST) | Snyk steps run when `SNYK_TOKEN` is set |

---

## 3. Core architecture: one canonical model, many views

The design rule is **one source of truth, no fixed screens, no anarchy**:

- **One canonical graph (Neo4j).** Every fact lives in one schema-checked model: companies, people, signals, rounds, relationships, memories, conversations. Nothing else is a system of record.
- **Views are generated, not hard-coded.** When the user asks a question ("who here should I meet?", "show me fresh money", "open Harborline"), the *view agent* builds a view: a sub-graph plus a layout. Views can be saved, but they are projections of the canonical model, never copies of it.
- **Writes are proposals.** Agents never mutate the canonical model directly. The organizer agent proposes a link or a view, a schema check validates it (allowed labels, allowed edge types, evidence attached, no invented facts about real people) and it waits for the user's approval.

### The view agent

`viewAgent.ts › planView(request)` turns a request into a declarative **view spec**: which layout to use, why, which query feeds it, what each visual channel means (`encodings`) and a density strategy (label everything under 40 nodes; labels on anchors and focus up to 150; above that, bundle leaf nodes per segment and label on focus only). Because a view is a spec over the main model, it is reproducible, savable and editable. Rules run first (fast and explainable); an LLM can replace `planView` with the same output shape. `scene.ts` converts the spec into a scene for the Bevy renderer, which animates between forms instead of cutting.

### View layouts

| View | Layout and encodings | What the eye is guided to |
|---|---|---|
| **Clusters (default)** | Four floating 3D clouds around their own anchors: *Who you know*, *Who funds them*, *Companies to sell to*, *Your customers*. You sit in the middle | The whole market at a glance, and the beacon on today's best lead |
| **Spin-off** | Pick two or more clusters; the graph keeps only those groups and the links between them, side by side so the bridge reads left to right (e.g. *Who you know × Who funds them*) | The bridge: partners you already know are the way to the money |
| Lead "world" | The lead at the centre; height = layer, path = why-now path hop by hop, colour = confidence, size = importance in this deal | The why-now path, lit hop by hop with a confidence on each hop |
| Find / lens (target) | Near-white core = the query; distance = match strength; angle slice = *why* it matched; height = recency of the matching memory; colour paler near the core | The 3 to 5 people or accounts that matter for this question |
| Event (target) | Event at the core; distance = how worth meeting (0 to 100); slice = buyer fit, interests, already know them, organiser | Who to find in the room, with talking points |
| Timeline | x = days ago (today on the right), height = layer, size = why-now score | What changed recently |
| Stacked layers | Node types stacked horizontally (customers → capital → market → people) | Flow from proof to money to market |

### Saved graphs: compare and combine

Every request's view is frozen as a card under *Saved graphs*. The user can flip through cards, reopen one, **compare** two side by side (what's shared, what's only in one, and which warm paths are new), or **combine** several, where whatever shows up in every graph lands at the white core. Saved graphs are projections of the main model, never forks of it. Info cards on screen can be dragged away or shrunk to a tab so they never cover the graph.

Centre-link rules keep the 3D graph readable at hundreds of nodes: links are drawn only among the top ~15 nodes, at most 3 per node, ranked `replied_to > contacted_via > knows (warm path) > works_at > previously_employed_at > matched_to > competes_with > related`. The best warm path is always drawn. Signals render as badges on nodes, not edges. Hover reveals everything else.

---

## 4. Graph ontology

### 4.1 Node labels

Spec-required labels in **bold**.

| Label | Key properties | Source |
|---|---|---|
| **`Company`** | name, domain, industry, NAICS, employees, tier, score, hq, excluded, external | Discovery, enrichment |
| **`Person`** | name, title, role (`buyer` / `champion` / `partner` / `connector`), rank, email, emailStatus, linkedin | Discovery, enrichment, user exports |
| **`Product`** | name, pricing, category | Intake |
| **`Competitor`** | name, category (direct / indirect / alternative), positioning, pricing | Competitor mapping |
| **`Signal`** | type (`funding`, `exec_hire`, `job_posting`, `tech_change`, `renewal`, `churn`, `expansion`, `negative`), date, strength, source_url | Funding feed, job boards, news |
| `Customer` / `Prospect` | sub-roles of Company used by the why-now model (your CRM customers vs. matched accounts) | CRM export, discovery |
| `Investor` | name, type (VC, angel, CVC), portfolio_url | Funding feed, portfolio pages |
| `FundingRound` (`Round`) | stage, amountUsd, announced_on, source_url | Funding feed (press releases) |
| `Memory` | text, kind, tags, importance, at | Notes, logged conversations, organizer |
| `Conversation` | at, note, sentiment (`great` / `good` / `meh` / `bad`), delta, scoreAfter | User logs a conversation |
| `Event` | name, date, venue, url (e.g. HackWithBay 4.0) | Calendar export, public event page |
| `You` | the user (the seller), one per workspace | Login |
| `Outcome` | metric and value from a customer case study | Case studies |
| `School` | name (alumni intro paths) | Enrichment |

### 4.2 Relationship edges

Spec-required edges in **bold**. Every edge carries `confidence` (0 to 1) and `evidence` (where it came from), shown on hover and on every path hop.

| Edge | From → To | Default confidence · evidence |
|---|---|---|
| **`works_at`** | Person → Company | 0.88 · enrichment (verified email + title) |
| **`previously_employed_at`** | Person → Company | 0.85 · enrichment work history |
| **`competes_with`** | Product → Competitor | 0.90 · competitor research |
| **`matched_to`** | Product → Company | 0.80 · passes ICP + negative filter |
| **`contacted_via`** | Person → Product (props: channel, at, variant) | 1.00 · our own dispatch log |
| **`replied_to`** | Person → Product (props: at, classification) | 1.00 · inbound reply |
| `has_signal` | Company → Signal | 0.70 · job board / news extraction |
| `uses` | Company → Competitor | 0.60 · inferred from job posts and reviews |
| `customer_of` | Customer → Product | 1.00 · your CRM |
| `raised` | Company → FundingRound | 0.95 · press release |
| `led` / `participated_in` | Investor → FundingRound | 0.92 / 0.85 · press release |
| `invested_in` | Investor → Company | 0.85 · portfolio page / funding database |
| `partner_at` | Person → Investor | 0.90 · investor team page |
| `sits_on_board` | Person → Company | 0.80 · board page (can be stale) |
| `knows` | You → Person (props: aiScore, userScore, feeling, warmth, lastContact, brief) | 0.50 baseline, then *your* score |
| `had` / `with` | You → Conversation → Person | your log |
| `about` | Memory → any node | the memory's source |
| `attending` | Person / You → Event | event page or your calendar |
| `wants_to_meet` | You → Person | you marked them *plan to meet* |
| `studied_at` | Person → School | enrichment |
| `achieved` | Customer → Outcome | 0.95 · case study |
| `related` | Person ↔ Person (organizer proposal) | 0.60 · found by the organizer, approved by you |

### 4.3 Schema enforcement

```cypher
CREATE CONSTRAINT company_id IF NOT EXISTS FOR (c:Company) REQUIRE c.id IS UNIQUE;
CREATE CONSTRAINT person_id  IF NOT EXISTS FOR (p:Person)  REQUIRE p.id IS UNIQUE;
CREATE CONSTRAINT signal_id  IF NOT EXISTS FOR (s:Signal)  REQUIRE s.id IS UNIQUE;
CREATE FULLTEXT INDEX wn_memory IF NOT EXISTS FOR (m:Memory) ON EACH [m.text, m.tags];
```

All loads are idempotent `MERGE`s. The organizer's proposals are validated against an allow-list of labels and edge types before they can be shown to the user, and a `Signal` without a `source_url` is rejected.

---

## 5. Query logic (Cypher)

All queries run after discovery and after every signal refresh. Each run is metered as a `graph_query`. The same logic is mirrored in TypeScript so the UI keeps working (and ranks identically) if Neo4j is slow or down: after a timeout the app falls back to cached data and skips Neo4j for 60 s.

### 5.1 Warm introduction paths

**Through your own relationships** (≤3 hops, warmth = product of hop warmths, so one cold hop sinks the path):

```cypher
MATCH (y:You {id: $youId}), (c:Prospect)<-[:WORKS_AT]-(b:Person {role: 'buyer'})
MATCH p = (y)-[:KNOWS|RELATED*1..3]-(b)
WHERE ALL(r IN relationships(p) WHERE r.warmth > 0.05)
WITH c, b, p, reduce(w = 1.0, r IN relationships(p) | w * r.warmth) AS warmth
ORDER BY warmth DESC
WITH c, collect({ids: [n IN nodes(p) | n.id], warmth: warmth})[0] AS best
RETURN c.id AS prospect, best.ids AS path, round(best.warmth * 100) / 100 AS warmth
```

**Through shared employers or schools** (connector → bridge → target → account):

```cypher
MATCH (connector:Person)-[:WORKS_AT|PREVIOUSLY_EMPLOYED_AT|STUDIED_AT]->(bridge)
      <-[:PREVIOUSLY_EMPLOYED_AT|STUDIED_AT|WORKS_AT]-(target:Person)-[:WORKS_AT]->(c:Company)
WHERE connector <> target AND NOT (connector)-[:WORKS_AT]->(c)
RETURN connector, bridge, target, c
```

Matches where both people *currently* work at the account are discarded: that is a colleague, not an intro.

### 5.2 Why now: funding-triggered paths

A prospect that just raised, from an investor who also backs your existing customers, through a partner who sits on the prospect's board:

```cypher
MATCH (me:Product {id: $productId})
MATCH (p:Prospect)-[:RAISED]->(r:FundingRound)<-[inv_rel:LED|PARTICIPATED_IN]-(inv:Investor)
WHERE r.announced_on >= date() - duration({days: $windowDays})
MATCH (inv)-[:INVESTED_IN]->(c:Customer)-[:CUSTOMER_OF]->(me)
WITH me, p, r, inv, type(inv_rel) AS role, collect(DISTINCT c) AS shared
OPTIONAL MATCH (partner:Person)-[:PARTNER_AT]->(inv), (partner)-[:SITS_ON_BOARD]->(p)
WITH p, r, inv, role, shared, collect(partner)[0] AS partner
OPTIONAL MATCH (buyer:Person {role: 'buyer'})-[:WORKS_AT]->(p)
WITH p, r, inv, role, shared, partner, buyer ORDER BY buyer.rank
WITH p, r, inv, role, shared, partner, collect(buyer)[0] AS buyer,
     duration.inDays(r.announced_on, date()).days AS days_ago
RETURN p, r, inv, role, shared, partner, buyer, days_ago,
       round(40.0 * (1 - toFloat(days_ago) / $windowDays)) AS recency
```

Score = recency (40) + investor role (led > participated) + number of shared portfolio customers + whether a board partner or warm path exists. The lead's world view lights this path hop by hop with the confidence and evidence of each hop.

### 5.3 Job requisition → active buying cycle

```cypher
MATCH (c:Company)-[:HAS_SIGNAL]->(s:Signal {type: 'job_posting'}), (p:Product)-[:MATCHED_TO]->(c)
WHERE s.date > date() - duration('P30D')
RETURN c, s ORDER BY s.strength DESC
```

A fresh req for a role your product serves (e.g. "AP Manager" for an AP-automation tool) means the buyer is evaluating now. The account gets an intent boost and the req is quoted in the outreach.

### 5.4 Competitor displacement

```cypher
MATCH (c:Company)-[:USES]->(k:Competitor)<-[:COMPETES_WITH]-(p:Product),
      (c)-[:HAS_SIGNAL]->(s:Signal)
WHERE s.type IN ['renewal', 'churn']
RETURN c, k, s
```

### 5.5 Relationship memory

Logging a conversation updates warmth in one transaction:

```cypher
MATCH (y:You {id: $youId})-[k:KNOWS]->(p:Person {id: $personId})
CREATE (c:Conversation {id: $cid, at: datetime(), note: $note, sentiment: $sentiment, delta: $delta})
MERGE (y)-[:HAD]->(c) MERGE (c)-[:WITH]->(p)
// (abridged: the full query rounds and clamps the score to 0..1)
SET k.userScore = coalesce(k.userScore, k.aiScore) + $delta, k.lastContact = date()
SET k.warmth = CASE WHEN k.feeling = 'avoid' THEN 0.02
  ELSE (0.6 * k.userScore + 0.4 * k.aiScore)
       * CASE WHEN duration.inDays(k.lastContact, date()).days > 90 THEN 0.85 ELSE 1 END END
RETURN k.warmth
```

Warmth = 60% *your* read of the person + 40% the AI's read, cooled 15% after 90 days of silence. Marking someone "avoid" removes them from every path. Sentiment deltas: great +0.30, good +0.15, meh 0, bad −0.20.

### 5.6 Key memories (organizer's fast index) and the find lens

```cypher
// Top 3 memories per node, importance decayed over ~4 months
MATCH (m:Memory)-[:ABOUT]->(n) WHERE m.kind <> 'profile'
WITH n, m, m.importance * exp(-duration.inDays(date(m.at), date()).days / 120.0) AS key
ORDER BY key DESC
WITH n, collect({id: m.id, text: m.text, tags: m.tags, key: key})[0..3] AS top
RETURN n.id AS node, top

// "Find" lens: full-text over memories, then shortest path from You
CALL db.index.fulltext.queryNodes('wn_memory', $lucene) YIELD node AS m, score
MATCH (m)-[:ABOUT]->(n)
WITH n, collect(m.id)[0..3] AS mems, sum(score) AS s ORDER BY s DESC LIMIT 8
MATCH (y:You {id: $you})
OPTIONAL MATCH p = shortestPath((y)-[:KNOWS|RELATED|WORKS_AT|PREVIOUSLY_EMPLOYED_AT|SITS_ON_BOARD|PARTNER_AT|INVESTED_IN|CUSTOMER_OF|RAISED|LED|PARTICIPATED_IN*..5]-(n))
RETURN n.id AS id, mems, s AS score, [x IN nodes(p) | x.id] AS path
```

### 5.7 Event: who is worth meeting here

Attendee triage runs **in the browser** (`events.ts`): the pasted guest list never reaches the server and is never stored.

1. **Inputs:** the user's own calendar export (which events they're going to), public facts from the event page (HackWithBay 4.0: theme, host, presenters), and a guest list the user pastes themselves (one line per person: `Name · Title at Company`). Lines that don't parse to a person are dropped. Names with no headline can get a public headline lookup (Tavily / Serper) if the user asks.
2. **Score (0 to 100):** role match against the user's buyer roles (up to 45, more for founder / head / VP / director), company (25 if they run the event, 12 if any company is known), interest overlap with the product (up to 20) and already-known people (+15), weighted by parse confidence. Tier A ≥ 70, B ≥ 45.
3. **Why and what to say:** each person gets a reason ("Head of Growth, matches your buyer roles, into GTM, agents") and two talking points tied to the product.
4. **Only chosen people are stored:**

```cypher
// "Plan to meet" (simplified from /api/events)
MERGE (e:Event {id: $eventId})
MERGE (p:Person {id: $id}) SET p.name = $name, p.title = $title, p.company = $company
MERGE (p)-[:ATTENDING]->(e)
MERGE (y:You {id: $you})-[w:WANTS_TO_MEET]->(p) SET w.score = $score, w.why = $why

// After meeting: the conversation becomes a warm edge
MATCH (y:You {id: $you}), (p:Person {id: $id})
MERGE (y)-[k:KNOWS]->(p)
SET k.userScore = $score, k.warmth = $warmth, k.lastContact = date()
```

From then on, that person is part of every warm-path query (5.1).

---

## 6. Scoring

`score = 0.6 × fit + 0.4 × intent` (0 to 100). Tier A ≥ 72, B ≥ 55, else C.

- **Fit:** industry / NAICS match (35, adjacent 10), employee band (25), target geography (20), uses a known competitor (20).
- **Intent:** sum of signal weights × recency. Job posting / renewal 30; churn / tech change / exec hire 25; funding / expansion 20. ×1.0 under 14 days, ×0.7 under 45, ×0.4 older.
- **Reachability (why-now and event views):** the warm-path warmth is blended into the view's radius, so a slightly weaker fit you can reach through a trusted friend sits closer to the centre than a perfect fit nobody can introduce you to.
- **Negative filters** run before scoring: hiring freeze or layoffs, HQ in an excluded region, incompatible stack. Filtered accounts stay visible with the reason and get no `matched_to` edge.

Every account carries its score breakdown, shown when the row is expanded.

---

## 7. Reasoning loops

### 7.1 ICP inference (Module 1)
1. Intake chat or form collects features, constraints, reference customers, pricing and ACV.
2. Claude returns a zod-validated ICP: industries with NAICS codes, headcount and revenue bands, personas (title, seniority), trigger events, negative signals. **Every field carries a 0.00 to 1.00 confidence and a one-line rationale.**
3. Reviewer agent audits confidences (anything below 0.5 is flagged for the human).
4. Expansion: Claude proposes adjacent segments with evidence. The user **accepts, adjusts or dismisses** each one; accepting bumps the ICP version.
5. **HITL #1:** discovery only uses an approved ICP version.

### 7.2 Discovery with anti-hallucination (Module 2)
1. Build queries from ICP industries × geography × triggers.
2. Retrieve via Tavily / Serper / Firecrawl, or let Claude call `web_search`.
3. Claude extracts companies, signals and named buyers, **each with a source URL**.
4. Reviewer normalises URLs and **drops anything whose URL is not in the retrieved set**.
5. Negative filter → scoring → graph `MERGE` → reasoning queries (section 5).
6. Competitor mapping: direct / indirect / alternative, positioning, public pricing tiers, differentiators.

### 7.3 Continuous signal ingestion (Module 3)
"Ingest fresh signals" (callable on a schedule) re-queries each matched account and the funding feed, adds new `Signal` and `FundingRound` nodes, recomputes intent and tier and re-runs reasoning. New why-now paths appear in the graph with a pulse.

### 7.4 Outreach synthesis and HITL (Module 4)
1. Enrichment resolves email (Hunter finder + verifier, MX check), LinkedIn URL, domain and HQ. Credit gate runs first.
2. Claude drafts a 3-touch Email + LinkedIn sequence per buyer. The prompt includes the why-now signal *with its source*, the warm path ("Dana, who sits on your board, suggested…") and the persona's tone, length and CTA limits. Two variants split by value proposition.
3. Reviewer fact-checks: the cited signal exists in the graph, its source host matches, the company is named, the persona word limit holds.
4. Security scans links against an allow-list and checks for PII or secrets.
5. **HITL #2:** drafts are `pending_review`. A rep approves, edits or rejects. Drafts with a Security ⛔ cannot be approved until edited and re-scanned clean. Rep edits are flagged and feed analytics.
6. When a warm path exists, the default action is **"ask for the intro"**: a short note to the connector, not a cold email to the buyer.

### 7.5 Pipeline and attribution (Module 5)
Kanban: Matched → Contacted → Replied → Meeting Booked → Closed / Lost. Every move is logged in `lead.history` with `actor = ai | rep`, the agent or rep name, timestamp and note. Dispatch, reply classification and scheduling are AI moves; drag-and-drop is a rep move. `audit[]` records every outbound interaction, approval, expansion decision and credit event. Analytics: stage-to-stage conversion segmented by industry and tier, and split tests across template × channel × value prop.

---

## 8. Agents

### 8.1 Band roles (multi-agent orchestration)

Four roles share one channel and hand off with `@mentions`. The human appears as `@Human` for every gated decision.

| Role | Does | Hands off to |
|---|---|---|
| **Planner / Architect** | Parses the request, sets GTM milestones, allocates tasks, raises `@Human` for schema changes and dispatch | `@Builder` |
| **Builder** | ICP inference, search and extraction, graph `MERGE`s, enrichment, drafting | `@Reviewer` |
| **Reviewer** | ICP confidence audit, citation validation, draft fact check, source-link validation | `@Security` or back to `@Builder` |
| **Security** | Outbound link allow-list, PII and secret scan, endpoint exposure check, credit-gate messages | `@Human` (approve) |

Telemetry panel: the shared message stream, active session tokens, and cumulative cost per agent and per run, computed from Claude usage and the rate table.

**Band integration.** Each role is a Band agent with its own key (`BAND_AGENT_KEYS` or `BAND_KEY_<ROLE>`). **Connect Band room** has the Planner create a room (or reuse `BAND_CHAT_ID`) and add the other agents and the user. Every channel message is posted with the sending agent's key and @mentions the agents it hands off to, so Band Desktop shows the same live conversation. Agents without a key post through the Planner, labelled with their name. The graph agents (Organizer, one keeper per layer, Visual critic) post in the same room, and the Organizer's proposals arrive as `@Human` approvals. Governance: ICP versions, expansion segments, organizer links and outreach dispatch all wait for `@Human`; the channel has a "Needs @Human" filter. Telemetry adds delivery status per message (`✓ Band`, `local`, `failed`) and the top @mention handoffs. With no keys it runs as a labelled mock channel.

### 8.2 Your crew (user-facing agents)

The user talks to one chat, **Your crew** (`src/lib/whynow/crew.ts`, `src/components/CrewChat.tsx`). A **Concierge** reads each request and hands it to the one agent that owns that stage of the pipeline. Agents answer from the main model and offer one-tap actions (open a lead, open a graph, copy a draft, move a stage).

| Agent | Stage | Handles | Example request |
|---|---|---|---|
| Concierge | Any | Routes every request to the right agent | "What can you all do?" |
| Strategist | 1 · ICP | Who you sell to, how leads are scored, why one ranks above another | "Who is my ideal customer?" |
| Scout | 2 · Discovery | Best leads right now, who just raised, who fits | "Who should I sell to this week?" |
| Grapher | 3 · Graph | Builds a graph for any question, spins off layers, compares and combines saved graphs | "Show investors and people I know" |
| Researcher | 4 · Enrichment | Everything known about a company or person, with sources and dates | "Tell me about Coastal Care Clinics" |
| Connector | 5 · Intros | Who can introduce you, and the warmest path in | "Who can introduce me to Harborline?" |
| Outreach | 6 · Outreach | Intro asks, first emails and a 3-step sequence. Queues for approval and **never sends** | "Write outreach for Harborline" |
| Pipeline | 7 · Pipeline | Where every lead stands (to contact → intro asked → emailed → replied → meeting → won / parked), what's due, what has gone quiet | "Where's my pipeline at?" |
| Event host | Events | Ranks a guest list you paste and plans your conversations | "Who should I meet at the hackathon?" |
| Data keeper | Data | What's in the graph, where it came from, how to add more | "What data do we have?" |

Routing is rule-based so it works offline; an LLM can replace `route()` with the same output shape. Outreach and Pipeline call the core command bus (`src/lib/whynow/crewCore.ts` → `GET /api/state`, `POST /api/action` with `decide`, `send`, `moveLead`), so approvals and stage moves land in the same HITL queue and Kanban with AI / rep attribution. Graph prospects map to core leads by company domain, then name; a prospect not yet in the pipeline gets a copy-only draft with no send. Only the hosted static demo (no `/api`) keeps stages in the browser.

![Your crew](screenshots/K0-crew-roster.png)

### 8.3 Dev bots (graph-internal)

Behind the crew, the graph runs its own roster of 9 **dev bots** (`src/lib/whynow/bots.ts`, in-app panel **◉ bots**), in three tiers set by what each one is allowed to do to the main model:

| Tier | Rule | Bots |
|---|---|---|
| **Proposers** | Suggest links and views. Nothing lands until you approve | **Organizer** (runs the team), and four **layer keepers** reporting to it: *Who you know*, *Who funds them*, *Companies to sell to*, *Your customers* |
| **Readers** | Build views and reports. Never write | **View agent**, **Visual critic** |
| **Writers** | Write only from a source you gave them, with a link on every record | **Funding feed** (Fireround, reports to the *Who funds them* keeper), **Event triage** (reports to the *Who you know* keeper) |

| Bot | Does |
|---|---|
| Organizer | Reads the key-memory index (top 3 memories per node, decayed), finds non-obvious links between people or accounts and proposes new links and views. Runs continuously while the app is open, one step every ~3 s. Every proposal is schema-checked and arrives as an `@Human` approval |
| Layer keepers | One per cluster. Keep that layer's key memories current, decay stale ones, summarise the layer for other bots and propose changes up to the Organizer |
| View agent | Turns a request into a view spec: picks the white core, selects the sub-graph, chooses a layout (clusters, spin-off, world, target, event, timeline, layers) and its encodings |
| Visual critic | Reviews each view for intuitiveness: is the eye guided to the answer, too many lines, does the legend match, does it still read at hundreds of nodes. Returns notes the view agent applies |
| Funding feed | Pulls rounds from Fireround and upserts `FundingRound`, `Investor` and funding `Signal` records, each with its source URL and date |
| Event triage | Ranks attendees from the event page, your calendar and the guest list you paste, and stores only people you mark *plan to meet* |

![Dev bots panel](screenshots/B2-bots.png)

Example organizer loop from the demo: it reads Jordan's and Lucas's key memories, notices they both mention the same former employer and the same conference, proposes `Jordan —RELATED→ Lucas` with that evidence, and when Maya approves, a new warm path into Coastal appears.

---

## 9. Data sources

**Rule: no scraping of private data, no logins on behalf of the user.** Public information plus what the user brings.

| Source | Feeds | How |
|---|---|---|
| Funding feed | `FundingRound`, `Investor`, `led`, `participated_in`, `invested_in`, funding `Signal` | **Fireround** (by Firecrawl), called through Firecrawl's Alexandria API (`POST https://api.firecrawl.dev/v2/scrape` with `provider: fireround`, `capability: rounds/search`; 5 Firecrawl credits per call). `/api/fireround` pulls, caches and upserts to Neo4j. Records are reused with attribution, so every node and edge keeps the round's primary source URL and announcement date. Without a key, labelled sample rounds load. SEC Form D later |
| Job posts | `job_posting` Signal, `uses` (inferred stack) | Public Greenhouse / Lever / Ashby job-board JSON |
| Company sites, press, filings | `Company`, buyers, `Competitor`, pricing | Tavily / Serper → Claude extraction with citations |
| Enrichment | email, LinkedIn URL, domain, HQ, work history | Hunter, Apollo (Clearbit / Prospeo pluggable) |
| User-provided exports | `knows`, `Customer`, `customer_of`, `Event`, `attending` | LinkedIn connections CSV, CRM export, calendar export (.ics), manual "people I want to meet" form |
| Events | `Event`, `attending`, `wants_to_meet` | Public event page, your calendar export, and a guest list you paste yourself (parsed in the browser, never saved). No Luma login. Only people you mark *plan to meet* are stored |
| The user | `Conversation`, `Memory`, feelings and scores on `knows` | Logged in the app |

Relationship data about real people is never invented. In demo mode all companies and people are fictional (`.example` domains) and labelled DEMO.

---

## 10. Usage-based billing (Flexprice)

| Meter (`event_name`) | Credits |
|---|---|
| `lead_enriched` | 5 |
| `outreach_sent` | 2 |
| `llm_call` | 1 |
| `search_query` | 1 |
| `graph_query` | 0.5 |

- `requireCredits()` runs **before** each enrichment and dispatch. On a shortfall the pipeline stops, Security posts a gate message in the agent channel and the audit log records it.
- `meter()` debits the balance, records the event with `leadId` for per-lead cost allocation, and queues it for Flexprice. Events are sent to `POST /v1/events/bulk`; retries reuse the same `event_id` and timestamp so Flexprice de-duplicates. The event stream shows each one as `queued`, `flexprice` or `local`.
- **Set up account** creates or finds the customer (`FLEXPRICE_CUSTOMER_ID`), one metered feature per meter, and a prepaid wallet seeded with the credit grant. The wallet balance is read back every 15 s beside the local balance; `FLEXPRICE_WALLET_AUTHORITATIVE=true` makes Flexprice's balance drive the gate.
- Cost allocation: a per-lead ledger at $0.02 per credit. A header meter turns red with "⛔ enrichment gated".
- Demo: **Simulate low (12)** then **Enrich** shows the gate; **+200 credits** reopens it. With no key it runs as a labelled local ledger.

---

## 11. Security and compliance

- Outbound content scan (links, SSN-like patterns, credential strings) on every draft and again on approval.
- API keys only in server env; nothing secret reaches the client.
- Live sending is double opt-in: Unipile or SendGrid keys **and** `OUTREACH_LIVE_SEND=true`. Unipile sends from the founder's own accounts, paced and capped.
- CI runs Snyk Open Source (SCA) and Snyk Code (SAST) on the outbound dispatch and enrichment services when `SNYK_TOKEN` is set.

---

## 12. Known limits and next steps

- App state for the pipeline is a single JSON document; move to Postgres beside Neo4j for multi-user use.
- Reply ingestion is simulated; wire SendGrid Inbound Parse or a Gmail API webhook into `moveLead`.
- LinkedIn messages are drafted and approved but not sent (no public send API); export to a task queue instead.
- Reply-rate figures on the impact card are labelled assumptions (2% cold, 25% warm intro) until replaced with a cited benchmark.
- Real-data mode: make the "product being sold" pluggable, and load the user's own LinkedIn CSV, funding news and job JSON on the same day they sign up.
