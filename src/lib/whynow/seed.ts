// Why-now demo seed. Every company, investor and person here is FICTIONAL
// (".example" domains). Dates are stored as "days ago" and turned into real
// dates at load time, so "raised 9 days ago" stays true on demo day.
//
// This one file feeds both the Neo4j seed (MERGE) and the cached fallback.

export interface SeedProduct { id: string; name: string; founder: string; pricing: string; acvMinUsd: number; acvMaxUsd: number }
export interface SeedOutcome { id: string; metric: string; before: string; after: string; summary: string }
export interface SeedCustomer {
  id: string; name: string; domain: string; industry: string; employees: number; hq: string;
  customerSinceDaysAgo: number; acvUsd: number;
  champion: { id: string; name: string; title: string };
  outcome: SeedOutcome;
}
export interface SeedInvestor { id: string; name: string; kind: "vc" | "angel" | "cvc"; portfolio: { companyId: string; sinceDaysAgo: number }[] }
export interface SeedPartner { id: string; name: string; title: string; investorId: string; boards: string[] }
export interface SeedBuyer { id: string; name: string; title: string; rank: number }
export interface SeedSignal { id: string; type: string; description: string; daysAgo: number }
export interface SeedProspect {
  id: string; name: string; domain: string; industry: string; employees: number; hq: string;
  buyers: SeedBuyer[]; signals: SeedSignal[]; usesCompetitor?: string;
  /** ICP fit 0-100 (from the ICP engine). */
  fit?: number;
}
export interface SeedRound {
  id: string; companyId: string; stage: string; amountUsd: number; daysAgo: number;
  lead: string; participants: string[]; sourceUrl: string;
}
export type Feeling = "close" | "friendly" | "owe_them" | "cold" | "avoid";
export interface SeedKnows {
  personId: string; aiScore: number; aiWhy: string;
  userScore?: number; feeling?: Feeling; brief?: string; lastContactDaysAgo: number;
  conversations?: { daysAgo: number; note: string; sentiment: Sentiment }[];
}
export type Sentiment = "great" | "good" | "meh" | "bad";
/** Person-to-person ties found by enrichment (shared employer, board, school). */
export interface SeedTie { a: string; b: string; score: number; why: string }
export interface Seed {
  you: { id: string; name: string };
  knows: SeedKnows[];
  ties: SeedTie[];
  /** Work history (spec edge previously_employed_at). */
  pastJobs: { personId: string; companyId: string; why: string }[];
  /** Extra people who are not buyers or partners (your network). */
  network: { id: string; name: string; title: string; companyId?: string }[];
  product: SeedProduct; customers: SeedCustomer[]; investors: SeedInvestor[]; partners: SeedPartner[];
  prospects: SeedProspect[]; rounds: SeedRound[]; competitors: { id: string; name: string }[];
  windowDays: number;
  /** Shown on the impact card. Clearly labelled as assumptions in the UI. */
  assumptions: { coldReplyRate: number; warmIntroReplyRate: number; label: string };
}

export const WHYNOW_SEED: Seed = {
  windowDays: 30,
  you: { id: "you", name: "Maya" },
  // Maya's own relationships. aiScore comes from shared history + recency;
  // userScore / feeling / brief are what Maya tells the AI herself.
  knows: [
    { personId: "per_sam_ortiz", aiScore: 0.8, aiWhy: "Customer champion, monthly check-ins", userScore: 0.9, feeling: "close", brief: "Sam was our first big customer and gives references happily.", lastContactDaysAgo: 12,
      conversations: [{ daysAgo: 80, note: "QBR went well, asked for a case study", sentiment: "good" }, { daysAgo: 12, note: "Agreed to be a reference", sentiment: "great" }] },
    { personId: "per_nia_brooks", aiScore: 0.7, aiWhy: "Customer controller, shared Slack channel", userScore: 0.7, feeling: "friendly", lastContactDaysAgo: 20,
      conversations: [{ daysAgo: 20, note: "Duplicate-invoice win, she was thrilled", sentiment: "good" }] },
    { personId: "per_elena_park", aiScore: 0.4, aiWhy: "Met once at a Quillstone portfolio event", userScore: 0.35, feeling: "cold", brief: "Only met briefly at the portfolio dinner in March.", lastContactDaysAgo: 240,
      conversations: [{ daysAgo: 240, note: "Quick chat at portfolio dinner", sentiment: "meh" }] },
    { personId: "per_priya_natarajan", aiScore: 0.35, aiWhy: "Same founder-finance meetup group", userScore: 0.3, feeling: "cold", lastContactDaysAgo: 150,
      conversations: [{ daysAgo: 150, note: "Said hi at the finance meetup", sentiment: "meh" }] },
    { personId: "per_lucas_hale", aiScore: 0.6, aiWhy: "Customer champion, quarterly business reviews", userScore: 0.65, feeling: "friendly", lastContactDaysAgo: 30,
      conversations: [{ daysAgo: 30, note: "QBR: books closing 6 days faster", sentiment: "good" }] },
    { personId: "per_raj_iyer", aiScore: 0.3, aiWhy: "Intro email from a mutual, no reply", lastContactDaysAgo: 300 },
  ],
  ties: [
    { a: "per_priya_natarajan", b: "per_dana_whitfield", score: 0.8, why: "Worked together at Sysco for 4 years" },
    { a: "per_elena_park", b: "per_dana_whitfield", score: 0.85, why: "Elena sits on Harborline's board with Dana" },
    { a: "per_sam_ortiz", b: "per_elena_park", score: 0.85, why: "Elena sits on Cascade's board" },
    { a: "per_nia_brooks", b: "per_ben_okafor", score: 0.6, why: "Both previously at Harborline Foods" },
    { a: "per_raj_iyer", b: "per_alicia_monroe", score: 0.55, why: "Ember Row joined Kinetic's Series A" },
  ],
  network: [],
  pastJobs: [
    { personId: "per_nia_brooks", companyId: "pro_harborline", why: "Senior accountant at Harborline Foods, 2017-2020" },
    { personId: "per_ben_okafor", companyId: "pro_harborline", why: "AP manager at Harborline Foods, 2016-2021" },
  ],
  product: {
    id: "prod_ledgerline", name: "Ledgerline", founder: "Maya",
    pricing: "Platform fee $1,500/mo + $0.60 per invoice", acvMinUsd: 30000, acvMaxUsd: 90000,
  },
  customers: [
    {
      id: "cus_cascade", name: "Cascade Provisions", domain: "cascadeprovisions.example", industry: "Food Distribution",
      employees: 450, hq: "Portland, OR", customerSinceDaysAgo: 420, acvUsd: 54000,
      champion: { id: "per_sam_ortiz", name: "Sam Ortiz", title: "CFO" },
      outcome: { id: "out_cascade", metric: "AP cost per invoice", before: "$12", after: "$3", summary: "cut AP cost per invoice from $12 to $3" },
    },
    {
      id: "cus_relay", name: "Relay Freight Co.", domain: "relayfreight.example", industry: "Third-Party Logistics",
      employees: 700, hq: "Reno, NV", customerSinceDaysAgo: 380, acvUsd: 72000,
      champion: { id: "per_nia_brooks", name: "Nia Brooks", title: "Controller" },
      outcome: { id: "out_relay", metric: "Duplicate invoices caught", before: "$0", after: "$240k", summary: "caught $240k in duplicate invoices in year one" },
    },
    {
      id: "cus_bayview", name: "Bayview Dental Group", domain: "bayviewdental.example", industry: "Dental Service Organization",
      employees: 900, hq: "San Diego, CA", customerSinceDaysAgo: 300, acvUsd: 48000,
      champion: { id: "per_lucas_hale", name: "Lucas Hale", title: "VP Finance" },
      outcome: { id: "out_bayview", metric: "Days to close the books", before: "11", after: "5", summary: "closed the books 6 days faster" },
    },
  ],
  investors: [
    { id: "inv_quillstone", name: "Quillstone Ventures", kind: "vc", portfolio: [{ companyId: "cus_cascade", sinceDaysAgo: 700 }, { companyId: "cus_relay", sinceDaysAgo: 520 }] },
    { id: "inv_emberrow", name: "Ember Row Partners", kind: "vc", portfolio: [{ companyId: "cus_bayview", sinceDaysAgo: 610 }] },
    { id: "inv_tidewell", name: "Tidewell Capital", kind: "vc", portfolio: [] },
    { id: "inv_ridgeway", name: "Ridgeway Angels", kind: "angel", portfolio: [] },
  ],
  partners: [
    { id: "per_elena_park", name: "Elena Park", title: "Partner", investorId: "inv_quillstone", boards: ["pro_harborline", "cus_cascade"] },
    { id: "per_raj_iyer", name: "Raj Iyer", title: "Principal", investorId: "inv_emberrow", boards: ["cus_bayview"] },
  ],
  prospects: [
    {
      id: "pro_harborline", fit: 92, name: "Harborline Foods", domain: "harborlinefoods.example", industry: "Food Distribution",
      employees: 620, hq: "Sacramento, CA", usesCompetitor: "cmp_billcom",
      buyers: [
        { id: "per_dana_whitfield", name: "Dana Whitfield", title: "CFO", rank: 1 },
        { id: "per_marco_ruiz", name: "Marco Ruiz", title: "Controller", rank: 2 },
      ],
      signals: [{ id: "sig_harborline_job", type: "job_posting", description: "Hiring an AP Automation Lead (NetSuite, 3-way match)", daysAgo: 6 }],
    },
    {
      id: "pro_kinetic", fit: 84, name: "Kinetic Freight Logistics", domain: "kineticfreight.example", industry: "Third-Party Logistics",
      employees: 900, hq: "Columbus, OH", usesCompetitor: "cmp_tipalti",
      buyers: [
        { id: "per_alicia_monroe", name: "Alicia Monroe", title: "CFO", rank: 1 },
        { id: "per_ben_okafor", name: "Ben Okafor", title: "Director of Accounting", rank: 2 },
      ],
      signals: [{ id: "sig_kinetic_tech", type: "tech_change", description: "Migrating from QuickBooks Enterprise to NetSuite", daysAgo: 12 }],
    },
    {
      id: "pro_coastal", fit: 71, name: "Coastal Care Clinics", domain: "coastalcareclinics.example", industry: "Outpatient Healthcare",
      employees: 750, hq: "Tampa, FL", usesCompetitor: "cmp_stampli",
      buyers: [{ id: "per_jordan_pike", name: "Jordan Pike", title: "CFO", rank: 1 }],
      signals: [{ id: "sig_coastal_renewal", type: "renewal", description: "Stampli renewal due in about 60 days", daysAgo: 15 }],
    },
    {
      id: "pro_summit", fit: 66, name: "Summit Ridge Builders Supply", domain: "summitridgesupply.example", industry: "Building Materials Wholesale",
      employees: 480, hq: "Denver, CO",
      buyers: [{ id: "per_greg_halvorsen", name: "Greg Halvorsen", title: "VP Finance", rank: 1 }],
      signals: [{ id: "sig_summit_job", type: "job_posting", description: "Hiring 3 AP Specialists for manual invoice entry", daysAgo: 9 }],
    },
    {
      id: "pro_brightsmile", fit: 74, name: "Brightsmile Dental Partners", domain: "brightsmiledp.example", industry: "Dental Service Organization",
      employees: 1400, hq: "Austin, TX",
      buyers: [{ id: "per_priya_natarajan", name: "Priya Natarajan", title: "VP Finance", rank: 1 }],
      signals: [{ id: "sig_brightsmile_exec", type: "exec_hire", description: "Appointed a new VP Finance", daysAgo: 34 }],
    },
    {
      id: "pro_greenfield", fit: 58, name: "Greenfield Ag Co-op", domain: "greenfieldag.example", industry: "Farm Supplies Wholesale",
      employees: 260, hq: "Fresno, CA", usesCompetitor: "cmp_billcom",
      buyers: [{ id: "per_carlos_mendez", name: "Carlos Mendez", title: "Controller", rank: 1 }],
      signals: [{ id: "sig_greenfield_job", type: "job_posting", description: "Hiring a Finance Systems Analyst (NetSuite, AP workflow)", daysAgo: 4 }],
    },
  ],
  rounds: [
    { id: "rnd_harborline_b", companyId: "pro_harborline", stage: "Series B", amountUsd: 12_000_000, daysAgo: 9, lead: "inv_quillstone", participants: [], sourceUrl: "https://harborlinefoods.example/news/series-b" },
    { id: "rnd_kinetic_a", companyId: "pro_kinetic", stage: "Series A", amountUsd: 8_000_000, daysAgo: 16, lead: "inv_tidewell", participants: ["inv_emberrow"], sourceUrl: "https://kineticfreight.example/press/series-a" },
    { id: "rnd_coastal_seed", companyId: "pro_coastal", stage: "Seed", amountUsd: 5_000_000, daysAgo: 6, lead: "inv_ridgeway", participants: [], sourceUrl: "https://coastalcareclinics.example/news/seed" },
    { id: "rnd_summit_growth", companyId: "pro_summit", stage: "Growth", amountUsd: 20_000_000, daysAgo: 45, lead: "inv_quillstone", participants: [], sourceUrl: "https://summitridgesupply.example/news/growth-round" },
  ],
  competitors: [
    { id: "cmp_billcom", name: "Bill.com" },
    { id: "cmp_tipalti", name: "Tipalti" },
    { id: "cmp_stampli", name: "Stampli" },
  ],
  assumptions: { coldReplyRate: 0.02, warmIntroReplyRate: 0.25, label: "Assumed rates for the demo. Replace with a cited benchmark." },
};
