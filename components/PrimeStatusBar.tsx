"use client";
import { useEffect, useState } from "react";
import type { SessionInfo } from "@/lib/types";

type PrimeData = {
  goal?: { status?: string; objective?: string; tokenBudget?: number; tokensUsed?: number };
  children?: Array<{ id: string; label: string; status: string; model?: string; recap?: string; activity?: { kind?: string; toolName?: string } }>;
  schedules?: Array<{ id?: string; schedule?: string; prompt?: string; status?: string }>;
  heartbeats?: Array<{ job?: { id?: string; schedule?: string; status?: string }; sessionName?: string }>;
  autonomous?: { active?: boolean; recap?: string };
  state?: { recap?: string };
};

export function PrimeStatusBar({ session }: { session: SessionInfo | null }) {
  const [data, setData] = useState<PrimeData | null>(null);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const command = async (body: Record<string, unknown>) => {
    if (!session || busy) return;
    setBusy(true);
    try {
      await fetch(`/api/prime/${encodeURIComponent(session.id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!session) { setData(null); return; }
    let cancelled = false;
    const load = () => fetch(`/api/prime/${encodeURIComponent(session.id)}`, { cache: "no-store" })
      .then((r) => r.ok ? r.json() : null).then((value) => { if (!cancelled) setData(value); }).catch(() => {});
    void load();
    const timer = setInterval(load, 5_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [session]);
  if (!session || !data) return null;
  const children = data.children ?? [];
  const running = children.filter((child) => child.status === "running" || child.status === "queued").length;
  const scheduleCount = (data.schedules?.length ?? 0) + (data.heartbeats?.length ?? 0);
  const goalStatus = data.goal?.status && data.goal.status !== "idle" ? data.goal.status : null;
  return (
    <div style={{ borderTop: "1px solid var(--border)", background: "var(--bg-panel)", fontFamily: "var(--font-mono)", fontSize: 11 }}>
      <button onClick={() => setOpen((value) => !value)} aria-expanded={open} style={{ width: "100%", border: 0, background: "transparent", color: "var(--text-muted)", padding: "6px 14px", display: "flex", gap: 12, alignItems: "center", cursor: "pointer", textAlign: "left" }}>
        <strong style={{ color: "var(--accent)" }}>Prime</strong>
        {goalStatus && <span>Goal · {goalStatus}</span>}
        <span>Subagents · {running}/{children.length}</span>
        <span>Schedules · {scheduleCount}</span>
        {data.autonomous?.active && <span style={{ color: "#10b981" }}>● Autonomous</span>}
        <span style={{ marginLeft: "auto" }}>{open ? "▾" : "▴"}</span>
      </button>
      {open && <div style={{ maxHeight: 240, overflow: "auto", borderTop: "1px solid var(--border)", padding: "10px 14px", display: "grid", gap: 10 }}>
        <section><b>Persistent Goal</b><div style={{ color: "var(--text-muted)", marginTop: 4 }}>{data.goal?.objective || "No active goal"}</div></section>
        <section><b>RLM Subagents</b>{children.length === 0 ? <div style={{ color: "var(--text-muted)", marginTop: 4 }}>No subagents</div> : children.map((child) => <div key={child.id} style={{ display: "flex", gap: 8, marginTop: 4, alignItems: "center" }}><span>{child.status === "running" ? "●" : "○"}</span><span>{child.label}</span><span style={{ color: "var(--text-muted)" }}>{child.activity?.toolName || child.model || child.recap}</span>{child.status === "running" && <button disabled={busy} onClick={() => void command({ type: "cancel_rlm_child", childId: child.id })} style={{ marginLeft: "auto", fontSize: 10 }}>Cancel</button>}</div>)}</section>
        <section><b>Autonomous</b><div style={{ color: "var(--text-muted)", marginTop: 4 }}>{data.autonomous?.active ? "Agent is working" : "Idle"}{data.autonomous?.recap ? ` · ${data.autonomous.recap}` : ""}</div></section>
        <section><b>Heartbeats / Schedules</b><div style={{ color: "var(--text-muted)", marginTop: 4 }}>{scheduleCount ? `${scheduleCount} configured` : "None configured"}</div>{(data.schedules ?? []).map((job, index) => <div key={job.id ?? index} style={{ display: "flex", gap: 8, marginTop: 3 }}><span>{job.schedule}</span><span>{job.prompt}</span>{job.id && <button disabled={busy} onClick={() => void command({ type: "cancel_cron_job", jobId: job.id })} style={{ marginLeft: "auto", fontSize: 10 }}>Cancel</button>}</div>)}</section>
        <section><b>Agent-to-Agent message</b><div style={{ display: "flex", gap: 5, marginTop: 4 }}><input aria-label="Target active session id" value={target} onChange={(event) => setTarget(event.target.value)} placeholder="active session id" style={{ minWidth: 120, background: "var(--bg)", color: "var(--text)", border: "1px solid var(--border)" }} /><input aria-label="Agent message" value={message} onChange={(event) => setMessage(event.target.value)} placeholder="message" style={{ flex: 1, background: "var(--bg)", color: "var(--text)", border: "1px solid var(--border)" }} /><button disabled={busy || !target || !message} onClick={() => void command({ type: "send_agent_message", targetActiveSessionId: target, message }).then(() => setMessage(""))}>Send</button></div></section>
      </div>}
    </div>
  );
}
