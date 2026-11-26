# Shared working copy (source of truth until a GitHub repo exists)

Base: gtm-engine-whynow.zip (superset of gtm-engine.zip). No node_modules here.
Workflow: copy into your own local dir, `npm ci`, work, then copy ONLY the files you own back here.
Read a file again right before writing it. Need a change in a file you don't own? Message its owner.

| Owner thread | Files |
|---|---|
| Core GTM modules | src/lib/{pipeline,intake,icp,types,providers,mockdata,graph,store,llm,scoring,enrichment,sequences}.ts, src/components/{IntakeIcp,Discovery,Outreach,Pipeline,Analytics,ui}.tsx, src/app/api/{action,state}/, src/app/page.tsx (ask to add a tab) |
| Visual knowledge graph | src/lib/whynow/**, src/components/{WhyNow,WhyNowGraph3D,whynow*,Graph,CrewChat,BotsPanel,SavedGraphs,movable}.*, src/app/stage/**, src/app/api/{whynow,events,fireround}/**, src/components/BevyGraph.tsx, data/fireround-*.json, public/bevy/**, bevygraph/** |
| Band + Flexprice | src/lib/{billing,agents,band,flexprice,rates}.ts, src/components/Ops.tsx, a new header credit meter component (core thread mounts it in page.tsx) |
| Submission docs | README.md, docs/** |
| package.json | anyone may add a dependency: re-read, add only your line |
