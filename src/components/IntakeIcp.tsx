"use client";
import { useEffect, useState } from "react";
import type { AppState, ProductIntake } from "@/lib/types";
import { Conf, Section, Empty, Cites } from "./ui";

type Act = (t: string, p?: unknown) => Promise<unknown>;

export function IntakeView({ s, act, go }: { s: AppState; act: Act; go: (t: string) => void }) {
  const [form, setForm] = useState<ProductIntake>(s.intake);
  const [msg, setMsg] = useState("");
  useEffect(() => setForm(s.intake), [s.intake]);
  const fields: [keyof ProductIntake, string, boolean][] = [
    ["name", "Product name", false],
    ["description", "What it does & for whom", true],
    ["features", "Core features & capabilities", true],
    ["constraints", "Technical constraints / not-a-fit", true],
    ["customers", "Existing customers & reference wins", true],
    ["pricing", "Pricing, ACV, monetization", true],
    ["regionsExcluded", "Excluded regions / segments", false],
  ];
  const save = () => act("updateIntake", { ...form, chat: undefined });
  return (
    <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
      <div className="xl:col-span-3">
        <Section kicker="Module 1 · Intake" title="Tell the engine what you sell" right={
          <div className="flex gap-2">
            <button className="btn" onClick={save}>Save</button>
            <button className="btn btn-primary" disabled={!!s.busy} onClick={async () => { await save(); await act("runICP"); go("icp"); }}>Generate ICP →</button>
          </div>
        }>
          <div className="card p-4 grid gap-3">
            {fields.map(([k, label, multi]) => (
              <label key={k} className="grid gap-1">
                <span className="label">{label}</span>
                {multi ? (
                  <textarea value={String(form[k] ?? "")} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                ) : (
                  <input value={String(form[k] ?? "")} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                )}
              </label>
            ))}
          </div>
        </Section>
      </div>
      <div className="xl:col-span-2">
        <Section kicker="Or just talk" title="Intake chat">
          <div className="card p-3 flex flex-col h-[560px]">
            <div className="flex-1 overflow-auto space-y-2 text-sm pr-1">
              {s.intake.chat.length === 0 && (
                <div className="text-[var(--muted)] text-sm p-2">Describe your product in plain language. I&apos;ll ask follow-ups and fill in the form for you. (The form is pre-filled with a sample product so you can run the demo immediately.)</div>
              )}
              {s.intake.chat.map((m, i) => (
                <div key={i} className={m.role === "user" ? "text-right" : ""}>
                  <span className={`inline-block rounded-lg px-3 py-2 max-w-[90%] text-left whitespace-pre-wrap ${m.role === "user" ? "bg-[var(--accent)] text-white" : "bg-[#f1eee7]"}`}>{m.content}</span>
                </div>
              ))}
            </div>
            <form className="flex gap-2 mt-2" onSubmit={async (e) => { e.preventDefault(); if (!msg.trim()) return; const m = msg; setMsg(""); await act("chat", { message: m }); }}>
              <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="e.g. Acme is an AI tool that…" />
              <button className="btn btn-primary">Send</button>
            </form>
          </div>
        </Section>
      </div>
    </div>
  );
}

export function IcpView({ s, act, go }: { s: AppState; act: Act; go: (t: string) => void }) {
  const icp = s.icp;
  if (!icp) return <Empty>{s.busy ? "Inferring ICP… watch the Agent Thinking panel →" : "No ICP yet. Fill in the intake and click Generate ICP."}</Empty>;
  const Row = ({ name, conf, rationale, children }: { name: string; conf: number; rationale: string; children: React.ReactNode }) => (
    <tr>
      <td className="w-44 font-medium">{name}</td>
      <td>{children}<div className="text-[11px] text-[var(--muted)] mt-1">{rationale}</div></td>
      <td className="w-28"><Conf v={conf} /></td>
    </tr>
  );
  return (
    <div>
      <Section kicker={`Module 1 · ICP v${icp.version} · ${icp.approved ? "approved" : "awaiting founder approval"}`} title="Inferred Ideal Customer Profile" right={
        <div className="flex gap-2">
          <button className="btn" disabled={!!s.busy} onClick={() => act("runICP")}>Regenerate</button>
          {!icp.approved ? (
            <button className="btn btn-primary" disabled={!!s.busy} onClick={async () => { await act("approveICP"); go("discovery"); }}>✓ Approve ICP &amp; run discovery</button>
          ) : (
            <button className="btn" disabled={!!s.busy} onClick={() => act("rerunDiscovery")}>Re-run discovery</button>
          )}
        </div>
      }>
        <div className="flex flex-wrap items-center gap-3 mb-3">
          <p className="serif text-lg max-w-3xl">{icp.summary}</p>
          {icp.overallConfidence != null && <span className="chip">Overall <Conf v={icp.overallConfidence} /></span>}
          <span className="chip mono text-[11px]">{icp.engine === "claude" ? "Claude · schema-validated JSON" : "Heuristic engine (no API key)"}</span>
          {icp.approved && <span className="chip mono text-[11px]">Saved to graph: (:Product)-[:has_icp]-&gt;(:ICP v{icp.version})</span>}
        </div>
        <div className="card overflow-hidden">
          <table className="grid-table">
            <thead><tr><th>Dimension</th><th>Value</th><th>Confidence</th></tr></thead>
            <tbody>
              <Row name="Industries (NAICS)" conf={icp.industries.confidence} rationale={icp.industries.rationale}>
                <div className="flex flex-wrap gap-1">{icp.industries.value.map((i) => <span key={i.name} className="chip">{i.name} <span className="mono text-[var(--muted)]">{i.naics}</span></span>)}</div>
              </Row>
              <Row name="Company size" conf={icp.companySize.confidence} rationale={icp.companySize.rationale}>
                <span className="mono">{icp.companySize.value.minEmployees}–{icp.companySize.value.maxEmployees} employees · {icp.companySize.value.revenueBand}</span>
                <div className="flex flex-wrap gap-1 mt-1">
                  {(icp.companySize.value.headcountTiers ?? []).map((t) => <span key={t} className="chip mono">👥 {t}</span>)}
                  {(icp.companySize.value.revenueBands ?? []).map((t) => <span key={t} className="chip mono">$ {t}</span>)}
                </div>
              </Row>
              <Row name="Geographies" conf={icp.geographies.confidence} rationale={icp.geographies.rationale}>{icp.geographies.value.join(", ")}</Row>
              <Row name="Buyer personas" conf={icp.personas.confidence} rationale={icp.personas.rationale}>
                <div className="grid gap-1">
                  {icp.personas.value.map((p) => (
                    <div key={p.title}><b>{p.title}</b> <span className="chip">{p.seniority}</span> <span className="text-[var(--muted)]">pains: {p.pains.join(", ")} · tone: {p.tone} · ≤{p.maxWords}w · CTA: {p.cta}</span></div>
                  ))}
                </div>
              </Row>
              <Row name="Trigger events" conf={icp.triggers.confidence} rationale={icp.triggers.rationale}>
                <div className="flex flex-wrap gap-1">{icp.triggers.value.map((t) => <span key={t} className="chip">⚡ {t}</span>)}</div>
              </Row>
              <Row name="Negative signals" conf={icp.negativeSignals.confidence} rationale={icp.negativeSignals.rationale}>
                <div className="flex flex-wrap gap-1">{icp.negativeSignals.value.map((t) => <span key={t} className="chip text-[var(--bad)]">⊘ {t}</span>)}</div>
              </Row>
              <Row name="Value props" conf={icp.valueProps.confidence} rationale={icp.valueProps.rationale}>
                <ul className="list-disc ml-4">{icp.valueProps.value.map((v) => <li key={v}>{v}</li>)}</ul>
              </Row>
            </tbody>
          </table>
        </div>
      </Section>
      <Section kicker="Intelligent ICP expansion" title="Adjacent & non-obvious segments">
        {s.expansions.length === 0 ? <Empty>No expansion segments suggested.</Empty> : (
          <div className="grid md:grid-cols-3 gap-3">
            {s.expansions.map((e) => <ExpansionCard key={e.id} e={e} act={act} />)}
          </div>
        )}
      </Section>
    </div>
  );
}

function ExpansionCard({ e, act }: { e: AppState["expansions"][number]; act: Act }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(e.name);
  const [naics, setNaics] = useState(e.naics);
  const [reasoning, setReasoning] = useState(e.reasoning);
  return (
    <div className="card p-4 flex flex-col gap-2">
      <div className="flex justify-between items-start gap-2">
        {editing ? <input value={name} onChange={(x) => setName(x.target.value)} /> : <div className="serif text-lg leading-snug">{e.name}</div>}
        <Conf v={e.confidence} />
      </div>
      {editing ? (
        <label className="grid gap-1"><span className="label">NAICS</span><input className="mono" value={naics} onChange={(x) => setNaics(x.target.value)} /></label>
      ) : <div className="mono text-[11px] text-[var(--muted)]">NAICS {e.naics}</div>}
      {editing ? <textarea value={reasoning} onChange={(x) => setReasoning(x.target.value)} /> : <p className="text-sm">{e.reasoning}</p>}
      <div className="text-xs">Evidence: <Cites c={e.evidence} /> <span className="text-[var(--muted)] italic">“{e.evidence[0]?.snippet}”</span></div>
      {e.adjusted && e.original && <div className="text-[11px] text-[var(--muted)]">Adjusted from “{e.original.name}” ({e.original.naics})</div>}
      <div className="flex gap-2 mt-auto pt-2">
        {e.status !== "suggested" ? (
          <span className={`chip ${e.status === "accepted" ? "text-[var(--accent)]" : ""}`}>{e.adjusted && e.status === "accepted" ? "adjusted & accepted" : e.status}</span>
        ) : editing ? (
          <>
            <button className="btn btn-primary" onClick={() => act("adjustExpansion", { id: e.id, edits: { name, naics, reasoning } })}>Save &amp; accept</button>
            <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
          </>
        ) : (
          <>
            <button className="btn btn-primary" onClick={() => act("setExpansion", { id: e.id, status: "accepted" })}>Accept</button>
            <button className="btn" onClick={() => setEditing(true)}>Adjust</button>
            <button className="btn" onClick={() => act("setExpansion", { id: e.id, status: "dismissed" })}>Dismiss</button>
          </>
        )}
      </div>
    </div>
  );
}
