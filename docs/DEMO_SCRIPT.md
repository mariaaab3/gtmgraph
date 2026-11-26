# Demo video script (target 2:55, hard cap 3:00)

**Story:** Maria uses the engine at HackWithBay 4.0 itself to find who is worth meeting in this room. Then the same engine runs the full GTM loop for a product: intake → graph matching → message → human approval → dashboard.

**Recording setup:** 1080p screen capture, browser zoom 110%, dark mode, notifications off. Keep the cursor slow and point at what you're talking about. Record voice-over separately if you can, then cut to it. Run with no API keys (demo data) unless live keys are tested, so nothing breaks on camera.

**Pacing:** about 150 words per minute. The VO below is about 440 words, which lands around 2:55 to 3:00. Speak briskly, and if you run long, cut Beat 5 first.

---

## Beat 1: Hook (0:00 to 0:15)

**Screen:** Full-screen Bevy graph (`/stage?engine=bevy`) in the default cluster view, slowly rotating. Title card overlay: *AI GTM Engine: automates trust, not spam.*

**VO:**
> "Every GTM tool today helps you send more cold email, and almost nobody replies. The deals that actually close come from someone who trusts you. So we built a GTM engine that automates trust, not spam."

---

## Beat 2: Who's worth meeting at HackWithBay (0:15 to 0:45)

**Screen:** Open **Your crew** and ask *Who should I meet at the hackathon?* The Concierge hands it to the Event host (or open `/stage?engine=bevy&event=sample`). The view morphs into the event target: HackWithBay at the white core, attendees ranked by distance, the closest turning pastel. Hover the top person: score, why ("Head of Growth, matches your buyer roles, into GTM"), and two talking points. Click **Plan to meet**.

**VO:**
> "I'm at HackWithBay right now, so I asked my crew who I should meet here. It uses the public event page, my calendar, and a guest list I paste myself, which never leaves my browser. The Event host builds a view just for that question. The closer to the centre, the more worth meeting, the slice says why, and it gives me what to say. Only the people I choose get saved."

---

## Beat 3: Intake and ICP (0:45 to 1:05)

**Screen:** Intake tab, Ledgerline pre-filled. Click **Generate ICP**. ICP tab: point at a NAICS code, a confidence (e.g. 0.86), then **Accept** one expansion segment and **Dismiss** another. Click **Approve ICP**.

**VO:**
> "Now the core loop. A founder describes her product in plain English. The engine infers the ICP: industries with NAICS codes, company size, personas and triggers, each with a confidence score. It suggests adjacent segments I can accept or dismiss. Nothing runs until I approve."

---

## Beat 4: Graph matching and why now (1:05 to 1:40)

**Screen:** Accounts tab for 2 seconds (citations visible, one filtered account with its reason). Then ★ Why now in the cluster view: four clouds (Who you know, Who funds them, Companies to sell to, Your customers) with the beacon on the top lead. Select *Who you know* + *Who funds them* to spin off; the bridge lines between the two clusters light up. Then click the top lead to open its world: the why-now path lights hop by hop, *raised $X Series A 9 days ago → led by investor → who also backs two of your customers → partner on the board → buyer*, then **Your way in** with the warmth score.

**VO:**
> "Discovery finds real accounts, every one with a source link, and everything lands in one Neo4j knowledge graph. Pick who I know and who funds them, and the bridge appears: investors I can already reach. Here's today's best lead. They raised nine days ago from an investor who also backs two of our customers. Every hop has a confidence score, and it finds my warmest path to the buyer."

---

## Beat 5: Make it warmer, keep every view (1:40 to 1:50)

**Screen:** Inspect the bridge person who has "gone cold". Log a conversation: "great coffee", sentiment **Great**. The node moves toward you and the path warmth rises. Quick cut to *Saved graphs*: flip two cards, click **Compare** (shared vs only-in-one, new warm paths), then **Combine**.

**VO:**
> "I log a great coffee and the path gets warmer. Every view I ask for is saved, so I can compare two or combine them, and what they share comes to the centre."

---

## Beat 5: Relationships the AI can learn from (1:40 to 1:50)

**Screen:** Inspect the bridge person who has "gone cold". Log a conversation: "great coffee", sentiment **Great**. The node moves toward you and the path warmth rises. Then flash the organizer proposal card and click **Approve**; a new path into another account appears.

**VO:**
> "I can tell it how I feel about anyone and log every conversation. Watch: a great coffee, and the path gets warmer. An organizer agent reads everyone's memories and proposes new connections, but nothing changes until I approve."

---

## Beat 6: Message and human approval (1:50 to 2:10)

**Screen:** Review queue. Show a draft with the funding signal and source quoted, and the warm-intro ask. Point at the Reviewer ✓ fact check and the Security scan. Edit one line, click **Approve**, then **Dispatch**.

**VO:**
> "It drafts the outreach, citing the real signal, and the first ask is the intro, not a pitch. A Reviewer fact-checks every claim against the graph, Security scans every link, and I can edit, approve or reject. Nothing goes out without a human."

---

## Beat 7: Agents in Band (2:10 to 2:25)

**Screen:** Agents tab with the live Band room. Show the Planner handing off to `@Builder`, `@Reviewer` and `@Security`. Show an organizer proposal arriving as an `@Human` card (a new link between two people) and approve it. Point at the per-agent tokens and cost.

**VO:**
> "Behind this is a team of agents in Band: a Planner, Builder, Reviewer and Security, handing off with mentions in one live room. An organizer agent proposes new connections, but anything that changes the graph or sends a message waits for me, and I can see what each agent costs."

---

## Beat 8: Dashboard and Flexprice billing (2:25 to 2:45)

**Screen:** Pipeline: click **Simulate inbound replies**, cards move with an "AI" tag; drag one card yourself, it shows "rep". 2 seconds on Analytics. Then Usage & credits: per-lead ledger and Flexprice sync. Click **Simulate low (12)**, then **Enrich** on Accounts. The header meter turns red and Security posts the ⛔ gate. Click **+200 credits** and it reopens.

**VO:**
> "Replies flow back into the graph and the pipeline, and every move shows whether the AI or a rep made it. Flexprice meters every enrichment, message and graph query per lead. When credits run low, the costly step is blocked before it runs."

---

## Beat 9: Close (2:45 to 2:55)

**Screen:** Back to the Bevy graph, the lit warm path. End card: *AI GTM Engine · automates trust, not spam · github.com/mariaaab3/gtmgraph · Maria, HackWithBay 4.0*

**VO:**
> "Find who to talk to, why now, and who can introduce you. Other GTM tools automate spam. Ours automates trust."

---

## Shot list (record in this order to save time)

1. `/stage?engine=bevy` cluster view, idle rotation (10 s for the hook and the close)
2. Event view: query, hover, Plan to meet
3. Intake → Generate ICP → accept/dismiss → Approve
4. Accounts scroll
5. Why now: clusters → spin-off → lead world → way in
6. Log conversation → saved graphs compare and combine
7. Review queue edit → approve → dispatch
8. Agents tab: Band room handoffs, `@Human` approve
9. Pipeline simulate + drag; Analytics; Usage: Simulate low (12) → Enrich → +200 credits

Ready-made footage to cut from: `gtmgraph/gtmgraph-walkthrough.mp4` (2:06 of the Bevy graph: tour, clusters, spin-off, lead world, warm path, search, saved graphs, compare, combine). It covers most of Beats 1, 4 and 5, so you may only need to record the app tabs and the event view. Stills: `gtmgraph/C3`, `C4`, `G1` to `G3`.

## Before you hit record

- [ ] Reset state (Why now → reset) so the tour starts at step 1
- [ ] Shrink or drag info cards out of the way before recording a beat
- [ ] Click Connect Band room first if Band keys are set (otherwise the mock channel is labelled)
- [ ] Reset credits so the gate beat starts from a healthy balance
- [ ] Create the repo at github.com/mariaaab3/gtmgraph so the end card URL works
