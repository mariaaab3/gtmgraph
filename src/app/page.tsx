"use client";
import { useEffect, useState } from "react";
import { useAppState, fmtTime } from "@/components/ui";
import { IntakeView, IcpView } from "@/components/IntakeIcp";
import { DiscoveryView } from "@/components/Discovery";
import { GraphView } from "@/components/Graph";
import { WhyNowView } from "@/components/WhyNow";
import { OutreachView } from "@/components/Outreach";
import { PipelineView } from "@/components/Pipeline";
import { AnalyticsView } from "@/components/Analytics";
import { AgentsView, BillingView, AuditView } from "@/components/Ops";
import { CreditMeter } from "@/components/CreditMeter";

const TABS = [
  { id: "intake", label: "Intake", n: "01" },
  { id: "icp", label: "ICP", n: "02" },
  { id: "discovery", label: "Accounts", n: "03" },
  { id: "whynow", label: "Why now", n: "★" },
  { id: "graph", label: "Knowledge graph", n: "04" },
  { id: "outreach", label: "Review queue", n: "05" },
  { id: "pipeline", label: "Pipeline", n: "06" },
  { id: "analytics", label: "Analytics", n: "07" },
  { id: "agents", label: "Agents", n: "··" },
  { id: "billing", label: "Usage & credits", n: "··" },
  { id: "audit", label: "Audit log", n: "··" },
];

const KIND_ICON: Record<string, string> = { reasoning: "◆", graph: "⬡", validation: "✓", search: "⌕", enrich: "✉", llm: "✦", billing: "¢", security: "⛨" };

export default function Home() {
  const { state: s, act, error, setError } = useAppState();
  const [tab, setTab] = useState("intake");
  const [panel, setPanel] = useState(true);
  useEffect(() => { try { const t = localStorage.getItem("gtm_tab"); if (t) setTab(t); } catch { /* ignore */ } }, []);
  const go = (t: string) => { setTab(t); try { localStorage.setItem("gtm_tab", t); } catch { /* ignore */ } };
  if (!s) return <div className="p-10 serif text-xl">Loading engine…</div>;

  const badge = (id: string) => {
    if (id === "outreach") return s.outreach.filter((o) => o.status === "pending_review").length || null;
    if (id === "agents") return s.agentMessages.filter((m) => m.requiresHuman?.status === "pending").length || null;
    if (id === "discovery") return s.companies.filter((c) => !c.excluded).length || null;
    return null;
  };
  const Mode = ({ k, v }: { k: string; v: string }) => (
    <span className={`chip ${v === "live" || v === "flexprice" ? "text-[var(--accent)] border-[var(--accent)]" : ""}`} title={v === "mock" || v === "local" ? "Fallback mode — add an API key to go live" : "Live provider"}>
      {k}: {v}
    </span>
  );

  return (
    <div className="min-h-screen flex">
      <aside className="w-56 shrink-0 border-r border-[var(--line)] bg-[#f2efe8] flex flex-col">
        <div className="p-4 border-b border-[var(--line)]">
          <div className="serif text-xl leading-tight">GTM Engine</div>
          <div className="text-[11px] text-[var(--muted)]">closed-loop go-to-market</div>
        </div>
        <nav className="p-2 grid gap-0.5">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => go(t.id)} className={`flex items-center gap-2 text-left px-2.5 py-1.5 rounded-md text-sm ${tab === t.id ? "bg-white shadow-sm font-semibold" : "hover:bg-white/60"}`}>
              <span className="mono text-[10px] text-[var(--muted)] w-4">{t.n}</span>
              <span className="flex-1">{t.label}</span>
              {badge(t.id) && <span className="mono text-[10px] rounded-full px-1.5 bg-[var(--accent)] text-white">{badge(t.id)}</span>}
            </button>
          ))}
        </nav>
        <div className="mt-auto p-3 text-[11px] grid gap-1 border-t border-[var(--line)]">
          <div className="label">Providers</div>
          <div className="flex flex-wrap gap-1">
            <Mode k="LLM" v={s.mode.llm} /><Mode k="search" v={s.mode.search} /><Mode k="enrich" v={s.mode.enrich} /><Mode k="billing" v={s.mode.billing} />
          </div>
          <button className="btn mt-2 text-[11px]" onClick={() => { if (confirmReset()) act("reset"); }}>Reset workspace</button>
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        <header className="flex items-center gap-3 px-6 py-3 border-b border-[var(--line)] bg-[var(--paper)] sticky top-0 z-10">
          <div className="serif text-lg truncate">{s.intake.name}</div>
          {s.icp && <span className="chip">ICP v{s.icp.version} {s.icp.approved ? "✓" : "· pending"}</span>}
          {s.busy && <span className="chip text-[var(--warn)] animate-pulse">● {s.busy}</span>}
          <CreditMeter s={s} go={go} />
          <span className="chip mono" title="LLM spend">${s.telemetry.costUsd.toFixed(3)}</span>
          <button className="btn" onClick={() => setPanel(!panel)}>{panel ? "Hide" : "Show"} agent thinking</button>
        </header>
        {error && (
          <div className="mx-6 mt-3 card p-3 text-sm text-[var(--bad)] flex justify-between"><span>{error}</span><button onClick={() => setError(null)}>✕</button></div>
        )}
        <div className="p-6">
          {tab === "intake" && <IntakeView s={s} act={act} go={go} />}
          {tab === "icp" && <IcpView s={s} act={act} go={go} />}
          {tab === "discovery" && <DiscoveryView s={s} act={act} />}
          {tab === "graph" && <GraphView s={s} />}
          {tab === "whynow" && <WhyNowView />}
          {tab === "outreach" && <OutreachView s={s} act={act} />}
          {tab === "pipeline" && <PipelineView s={s} act={act} />}
          {tab === "analytics" && <AnalyticsView s={s} />}
          {tab === "agents" && <AgentsView s={s} act={act} />}
          {tab === "billing" && <BillingView s={s} act={act} />}
          {tab === "audit" && <AuditView s={s} />}
        </div>
      </main>

      {panel && (
        <aside className="w-80 shrink-0 border-l border-[var(--line)] bg-[#1b1a17] text-[#e8e4da] h-screen sticky top-0 flex flex-col">
          <div className="p-3 border-b border-white/10 flex items-center">
            <span className="serif text-base">Agent thinking</span>
            {s.busy && <span className="ml-2 w-2 h-2 rounded-full bg-[#f2c14e] animate-pulse" />}
            <span className="ml-auto mono text-[10px] text-white/50">{s.thinking.length} steps</span>
          </div>
          <div className="flex-1 overflow-auto p-2 grid gap-1 content-start">
            {s.thinking.length === 0 && <div className="text-xs text-white/50 p-2">Reasoning steps, graph traversals and validation logs stream here.</div>}
            {s.thinking.slice(0, 150).map((t) => (
              <div key={t.id} className="text-[11px] leading-snug px-2 py-1 rounded hover:bg-white/5">
                <div className="flex gap-1.5 text-white/50 mono text-[10px]"><span>{fmtTime(t.at)}</span><span>{t.agent}</span><span className="ml-auto">{KIND_ICON[t.kind]} {t.kind}</span></div>
                <div className="mono">{t.text}</div>
              </div>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}

function confirmReset() {
  return typeof window !== "undefined" && window.confirm("Reset the workspace? All runs will be cleared.");
}
