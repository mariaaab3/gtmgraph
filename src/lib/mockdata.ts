// Demo dataset used when no search/enrichment keys are configured.
// Companies and people here are FICTIONAL and labelled "demo" in the UI.
// With TAVILY/SERPER or ANTHROPIC keys set, discovery runs against the live web.

import type { Signal } from "./types";

export interface DemoCompany {
  name: string;
  domain: string;
  industry: string;
  naics: string;
  employees: number;
  revenueBand: string;
  hq: string;
  description: string;
  usesCompetitor?: string;
  signals: { type: Signal["type"]; description: string; daysAgo: number }[];
  people: { name: string; title: string; seniority: "C-Level" | "VP" | "Director" | "Manager" | "IC"; prev: string[]; school: string }[];
}

export const DEMO_COMPANIES: DemoCompany[] = [
  {
    name: "Harborline Foods", domain: "harborlinefoods.example", industry: "Food Distribution", naics: "424410",
    employees: 620, revenueBand: "$100M–$250M", hq: "Sacramento, CA",
    description: "Regional broadline food distributor serving 3,000 restaurants across Northern California.",
    usesCompetitor: "Bill.com",
    signals: [
      { type: "funding", description: "Raised $40M growth round to expand cold-chain fleet", daysAgo: 21 },
      { type: "job_posting", description: "Hiring 'AP Automation Lead' — mentions NetSuite and 3-way match", daysAgo: 6 },
      { type: "renewal", description: "Bill.com contract renewal window opens next quarter (per job post: 'evaluate AP tooling')", daysAgo: 6 },
    ],
    people: [
      { name: "Dana Whitfield", title: "Chief Financial Officer", seniority: "C-Level", prev: ["Sysco"], school: "UC Davis" },
      { name: "Marco Ruiz", title: "Controller", seniority: "Director", prev: ["Kinetic Freight Logistics"], school: "San José State" },
    ],
  },
  {
    name: "Brightsmile Dental Partners", domain: "brightsmiledp.example", industry: "Dental Service Organization", naics: "621210",
    employees: 1400, revenueBand: "$250M–$500M", hq: "Austin, TX",
    description: "DSO operating 85 dental practices across Texas and Oklahoma.",
    signals: [
      { type: "exec_hire", description: "Appointed new VP Finance (ex-Aspen Dental) in October", daysAgo: 34 },
      { type: "expansion", description: "Acquired 12 practices in Q3 — invoice volume up ~40%", daysAgo: 50 },
    ],
    people: [
      { name: "Priya Natarajan", title: "VP Finance", seniority: "VP", prev: ["Aspen Dental", "Sysco"], school: "UT Austin" },
      { name: "Tom Becker", title: "AP Manager", seniority: "Manager", prev: [], school: "Texas State" },
    ],
  },
  {
    name: "Kinetic Freight Logistics", domain: "kineticfreight.example", industry: "Third-Party Logistics", naics: "488510",
    employees: 900, revenueBand: "$100M–$250M", hq: "Columbus, OH",
    description: "Asset-light 3PL with 14 warehouses, heavy carrier-invoice volume.",
    usesCompetitor: "Tipalti",
    signals: [
      { type: "tech_change", description: "Migrating from QuickBooks Enterprise to NetSuite (job post: 'NetSuite implementation')", daysAgo: 12 },
      { type: "churn", description: "G2 review from finance staff complains about Tipalti carrier-invoice matching", daysAgo: 40 },
    ],
    people: [
      { name: "Alicia Monroe", title: "CFO", seniority: "C-Level", prev: ["XPO Logistics"], school: "Ohio State" },
      { name: "Ben Okafor", title: "Director of Accounting", seniority: "Director", prev: ["Harborline Foods"], school: "UC Davis" },
    ],
  },
  {
    name: "Summit Ridge Builders Supply", domain: "summitridgesupply.example", industry: "Building Materials Wholesale", naics: "423310",
    employees: 480, revenueBand: "$100M–$250M", hq: "Denver, CO",
    description: "Lumber and building-materials wholesaler with 9 yards in the Mountain West.",
    signals: [
      { type: "job_posting", description: "Posting for 3 AP Specialists — 'high-volume vendor invoices, manual entry'", daysAgo: 9 },
    ],
    people: [
      { name: "Greg Halvorsen", title: "VP Finance", seniority: "VP", prev: ["Home Depot Pro"], school: "Colorado State" },
    ],
  },
  {
    name: "Coastal Care Clinics", domain: "coastalcareclinics.example", industry: "Outpatient Healthcare", naics: "621498",
    employees: 750, revenueBand: "$50M–$100M", hq: "Tampa, FL",
    description: "Network of 40 urgent-care clinics along the Gulf Coast.",
    usesCompetitor: "Stampli",
    signals: [
      { type: "exec_hire", description: "Hired first Corporate Controller from a PE-backed rollup", daysAgo: 18 },
      { type: "renewal", description: "Stampli annual renewal due in ~60 days (vendor list in RFP)", daysAgo: 15 },
    ],
    people: [
      { name: "Renee Castillo", title: "Corporate Controller", seniority: "Director", prev: ["Aspen Dental"], school: "University of Florida" },
      { name: "Jordan Pike", title: "CFO", seniority: "C-Level", prev: ["HCA Healthcare"], school: "Vanderbilt" },
    ],
  },
  {
    name: "Pacific Coldstore", domain: "pacificcoldstore.example", industry: "Refrigerated Warehousing", naics: "493120",
    employees: 340, revenueBand: "$50M–$100M", hq: "Tacoma, WA",
    description: "Temperature-controlled warehousing for seafood and produce exporters.",
    signals: [
      { type: "funding", description: "PE recapitalisation led by Northgate Capital", daysAgo: 70 },
      { type: "tech_change", description: "Announced Sage Intacct go-live", daysAgo: 28 },
    ],
    people: [
      { name: "Hannah Lee", title: "Head of Finance", seniority: "Director", prev: ["Kinetic Freight Logistics"], school: "University of Washington" },
    ],
  },
  {
    name: "Ironclad Manufacturing Co.", domain: "ironcladmfg.example", industry: "Industrial Machinery", naics: "333249",
    employees: 2200, revenueBand: "$500M–$1B", hq: "Milwaukee, WI",
    description: "Maker of packaging machinery; SAP shop with on-prem ERP.",
    signals: [{ type: "negative", description: "Announced company-wide hiring freeze through Q2", daysAgo: 10 }],
    people: [{ name: "Walter Grimes", title: "CFO", seniority: "C-Level", prev: [], school: "Marquette" }],
  },
  {
    name: "Nordhavn Retail GmbH", domain: "nordhavn.example", industry: "Specialty Retail", naics: "448140",
    employees: 800, revenueBand: "$100M–$250M", hq: "Hamburg, Germany",
    description: "Apparel retailer with 60 stores in DACH.",
    signals: [{ type: "expansion", description: "Opening 10 new stores", daysAgo: 30 }],
    people: [{ name: "Lena Vogt", title: "Finanzleiterin (Head of Finance)", seniority: "Director", prev: [], school: "Uni Hamburg" }],
  },
  {
    name: "Greenfield Ag Co-op", domain: "greenfieldag.example", industry: "Farm Supplies Wholesale", naics: "424910",
    employees: 260, revenueBand: "$50M–$100M", hq: "Fresno, CA",
    description: "Agricultural cooperative supplying seed, fertiliser and equipment to 1,800 growers.",
    usesCompetitor: "Bill.com",
    signals: [
      { type: "job_posting", description: "Hiring 'Finance Systems Analyst — NetSuite, AP workflow'", daysAgo: 4 },
    ],
    people: [
      { name: "Carlos Mendez", title: "Controller", seniority: "Director", prev: ["Harborline Foods"], school: "Fresno State" },
    ],
  },
];

export const DEMO_COMPETITORS = [
  {
    name: "Bill.com", domain: "bill.com", category: "direct" as const,
    positioning: "AP/AR automation for small and mid-sized businesses with a large payments network.",
    valueProps: ["Payments network", "Ease of setup", "Accounting integrations"],
    pricing: "Public per-user tiers (Essentials → Enterprise), roughly $45–$79+/user/mo; custom for Enterprise.",
    ourAdvantage: "Ledgerline does true 3-way PO matching and fraud detection for PO-heavy distributors; Bill.com is optimised for SMB non-PO spend.",
    url: "https://www.bill.com/pricing",
  },
  {
    name: "Tipalti", domain: "tipalti.com", category: "direct" as const,
    positioning: "Global payables automation focused on mass payouts and supplier onboarding.",
    valueProps: ["Global payments", "Tax compliance", "Supplier portal"],
    pricing: "Quote-based; platform fee starting in the low thousands per month.",
    ourAdvantage: "Better line-level matching for carrier and freight invoices; faster deployment for US-only mid-market.",
    url: "https://tipalti.com/pricing/",
  },
  {
    name: "Stampli", domain: "stampli.com", category: "direct" as const,
    positioning: "Invoice-centric AP collaboration with an AI assistant ('Billy').",
    valueProps: ["Collaboration on invoices", "ERP-agnostic", "AI coding"],
    pricing: "Quote-based, per-invoice volume.",
    ourAdvantage: "Duplicate/fraud detection and Slack/Teams approvals out of the box; transparent per-invoice pricing.",
    url: "https://www.stampli.com/",
  },
  {
    name: "ERP-native AP modules (NetSuite, Sage Intacct)", domain: "netsuite.com", category: "indirect" as const,
    positioning: "Built-in AP functionality inside the ERP.",
    valueProps: ["Single vendor", "No extra integration"],
    pricing: "Bundled into ERP licence / add-on SKUs.",
    ourAdvantage: "Native modules still require manual capture & matching; Ledgerline layers AI capture on top without replacing the ERP.",
    url: "https://www.netsuite.com/portal/products/erp/financial-management/finance-accounting/accounts-payable.shtml",
  },
  {
    name: "Offshore AP outsourcing / BPO", domain: "", category: "alternative" as const,
    positioning: "Human data-entry teams processing invoices at low labour cost.",
    valueProps: ["Low unit cost", "No software change"],
    pricing: "Typically $2–$6 per invoice plus setup.",
    ourAdvantage: "Faster cycle time, auditability and fraud detection that manual BPO can't match at the same unit cost.",
    url: "",
  },
];
