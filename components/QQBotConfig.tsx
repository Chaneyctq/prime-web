"use client";

import { useCallback, useEffect, useState } from "react";
import { sendAgentCommand } from "@/lib/agent-client";

type QQBotStatus = {
  configured: boolean;
  appId: string;
  hasAppSecret: boolean;
  autoConnect: boolean;
  allowedUsers: string[];
  allowedGroups: string[];
  settings: {
    forwardDesktopMessages: boolean;
    forwardToolCalls: boolean;
    lastMessageOnly: boolean;
  };
  bridge?: { status?: string; logPath?: string };
};

type FormState = {
  appId: string;
  appSecret: string;
  autoConnect: boolean;
  allowedUsers: string;
  allowedGroups: string;
  forwardDesktopMessages: boolean;
  forwardToolCalls: boolean;
  lastMessageOnly: boolean;
};

const EMPTY_FORM: FormState = {
  appId: "", appSecret: "", autoConnect: true, allowedUsers: "", allowedGroups: "",
  forwardDesktopMessages: false, forwardToolCalls: false, lastMessageOnly: true,
};

function statusToForm(status: QQBotStatus): FormState {
  return {
    appId: status.appId,
    appSecret: "",
    autoConnect: status.autoConnect,
    allowedUsers: status.allowedUsers.join(", "),
    allowedGroups: status.allowedGroups.join(", "),
    forwardDesktopMessages: status.settings.forwardDesktopMessages,
    forwardToolCalls: status.settings.forwardToolCalls,
    lastMessageOnly: status.settings.lastMessageOnly,
  };
}

function splitOpenIds(value: string): string[] {
  return [...new Set(value.split(/[\s,，]+/).map((id) => id.trim()).filter(Boolean))];
}

async function responseError(response: Response): Promise<string> {
  const body = await response.json().catch(() => ({})) as { error?: string };
  return body.error ?? `HTTP ${response.status}`;
}

const inputStyle = {
  width: "100%",
  boxSizing: "border-box" as const,
  padding: "8px 10px",
  border: "1px solid var(--border)",
  borderRadius: 6,
  background: "var(--bg-panel)",
  color: "var(--text)",
  fontSize: 12,
  outline: "none",
};

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
    <span style={{ color: "var(--text-muted)", fontSize: 12, fontWeight: 600 }}>{label}</span>
    {children}
    {hint && <span style={{ color: "var(--text-dim)", fontSize: 11, lineHeight: 1.4 }}>{hint}</span>}
  </label>;
}

function Checkbox({ checked, onChange, children, disabled }: {
  checked: boolean; onChange: (value: boolean) => void; children: React.ReactNode; disabled?: boolean;
}) {
  return <label style={{ display: "flex", alignItems: "flex-start", gap: 8, color: disabled ? "var(--text-dim)" : "var(--text-muted)", fontSize: 12, lineHeight: 1.35, cursor: disabled ? "not-allowed" : "pointer" }}>
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} style={{ marginTop: 1, accentColor: "var(--accent)" }} />
    <span>{children}</span>
  </label>;
}

export function QQBotConfig({ cwd, sessionId, sessionPath, onClose, onReloaded }: {
  cwd: string;
  sessionId: string | null;
  sessionPath: string | null;
  onClose: () => void;
  onReloaded?: () => void;
}) {
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [installed, setInstalled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [bridgeStatus, setBridgeStatus] = useState("disconnected");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [configResponse, pluginsResponse] = await Promise.all([
        fetch("/api/qqbot", { cache: "no-store" }),
        fetch(`/api/plugins?cwd=${encodeURIComponent(cwd)}`, { cache: "no-store" }),
      ]);
      if (!configResponse.ok) throw new Error(await responseError(configResponse));
      const config = await configResponse.json() as QQBotStatus;
      setForm(statusToForm(config));
      setBridgeStatus(config.bridge?.status ?? "disconnected");
      if (pluginsResponse.ok) {
        const plugins = await pluginsResponse.json() as { packages?: { source?: string; disabled?: boolean }[] };
        setInstalled(Boolean(plugins.packages?.some((pkg) => (
          (pkg.source === "npm:pi-qq-integration" || pkg.source === "pi-qq-integration") && !pkg.disabled
        ))));
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const refreshStatus = async () => {
      const response = await fetch("/api/qqbot", { cache: "no-store" });
      if (!response.ok) return;
      const status = await response.json() as QQBotStatus;
      setBridgeStatus(status.bridge?.status ?? "disconnected");
    };
    const timer = window.setInterval(() => { void refreshStatus(); }, 3000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setSuccess(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const configResponse = await fetch("/api/qqbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appId: form.appId,
          appSecret: form.appSecret,
          autoConnect: form.autoConnect,
          defaultSessionId: sessionId ?? undefined,
          defaultSessionPath: sessionPath ?? undefined,
          allowedUsers: splitOpenIds(form.allowedUsers),
          allowedGroups: splitOpenIds(form.allowedGroups),
          settings: {
            forwardDesktopMessages: form.forwardDesktopMessages,
            forwardToolCalls: form.forwardToolCalls,
            lastMessageOnly: form.lastMessageOnly,
          },
        }),
      });
      if (!configResponse.ok) throw new Error(await responseError(configResponse));
      const saved = await configResponse.json() as QQBotStatus;
      setForm(statusToForm(saved));
      setBridgeStatus(saved.bridge?.status ?? "connecting");

      // The upstream package assumes one extension per process and conflicts with
      // Prime Web's multi-session daemon. Remove it during migration to the bridge.
      if (installed) {
        const removeResponse = await fetch("/api/plugins", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "remove", source: "npm:pi-qq-integration", scope: "global", cwd }),
        });
        if (!removeResponse.ok) throw new Error(`Bridge configuration was saved, but the old extension could not be removed: ${await responseError(removeResponse)}`);
        setInstalled(false);
      }

      if (sessionId) {
        await sendAgentCommand(sessionId, { type: "reload" });
        onReloaded?.();
        setSuccess("QQ Bot 已启用，并已在当前会话中重新加载。连接状态会显示在 QQ 平台和扩展通知中。");
      } else {
        setSuccess("QQ Bot 配置已保存。打开或新建一个聊天会话后将自动连接。");
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setSaving(false);
    }
  };

  return <div
    role="presentation"
    onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}
    style={{ position: "fixed", inset: 0, zIndex: 80, display: "flex", alignItems: "center", justifyContent: "center", padding: 16, background: "rgba(0,0,0,0.48)" }}
  >
    <div role="dialog" aria-modal="true" aria-labelledby="qqbot-title" style={{ width: "min(560px, 100%)", maxHeight: "min(760px, calc(100vh - 32px))", display: "flex", flexDirection: "column", background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 9, boxShadow: "0 18px 50px rgba(0,0,0,.35)" }}>
      <header style={{ display: "flex", alignItems: "center", gap: 10, padding: "15px 18px", borderBottom: "1px solid var(--border)" }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--accent)", flexShrink: 0 }} aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-10.4 6.9L4 21l1.6-4.6A7.5 7.5 0 1 1 20 11.5Z" /><path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" /></svg>
        <div style={{ minWidth: 0, flex: 1 }}><div id="qqbot-title" style={{ color: "var(--text)", fontWeight: 700, fontSize: 14 }}>QQ Bot</div><div style={{ color: "var(--text-dim)", fontSize: 11, marginTop: 2 }}>服务端常驻 QQ Bridge，将 QQ 消息接入当前 Pi 会话</div></div>
        <button type="button" onClick={onClose} disabled={saving} aria-label="关闭 QQ Bot 设置" style={{ width: 28, height: 28, padding: 0, background: "none", color: "var(--text-muted)", border: "none", cursor: saving ? "wait" : "pointer", fontSize: 20 }}>×</button>
      </header>
      <main style={{ overflowY: "auto", padding: 18, display: "flex", flexDirection: "column", gap: 17 }}>
        <div style={{ padding: "9px 11px", border: "1px solid color-mix(in srgb, var(--accent) 35%, var(--border))", borderRadius: 6, background: "color-mix(in srgb, var(--accent) 7%, var(--bg-panel))", fontSize: 11, color: "var(--text-muted)", lineHeight: 1.45 }}>
          先在 <a href="https://q.qq.com/" target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>QQ 开放平台</a> 创建机器人并填写凭据。App Secret 只写入本机 <code>~/.pi/agent/qq-web-bridge-config.json</code>（权限 0600），不会再返回浏览器。
        </div>
        <div role="status" style={{ display: "flex", alignItems: "center", gap: 7, padding: "8px 10px", borderRadius: 6, background: "var(--bg-panel)", color: "var(--text-muted)", fontSize: 12 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: bridgeStatus === "connected" ? "#22c55e" : bridgeStatus === "connecting" ? "#f59e0b" : "#ef4444" }} />
          QQ Bridge：{bridgeStatus === "connected" ? "已连接" : bridgeStatus === "connecting" ? "连接中…" : bridgeStatus === "error" ? "连接失败（请查看日志）" : "未连接"}
        </div>
        <div style={{ color: "var(--text-dim)", fontSize: 11, lineHeight: 1.4 }}>保存并连接会绑定当前会话：<code>{cwd}</code></div>
        {loading ? <div style={{ color: "var(--text-dim)", fontSize: 12 }}>正在读取 QQ Bot 设置…</div> : <>
          <Field label="App ID"><input value={form.appId} onChange={(event) => update("appId", event.target.value)} autoComplete="off" spellCheck={false} style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} placeholder="QQ Bot AppID" /></Field>
          <Field label="App Secret" hint="已有 Secret 时留空即可保持不变。"><input type="password" value={form.appSecret} onChange={(event) => update("appSecret", event.target.value)} autoComplete="new-password" spellCheck={false} style={{ ...inputStyle, fontFamily: "var(--font-mono)" }} placeholder={form.appId ? "已保存；留空不修改" : "QQ Bot AppSecret"} /></Field>
          <Field label="允许的私聊用户 OpenID" hint="用逗号或换行分隔。至少填写用户或群组之一，避免陌生人远程操控 Agent。"><textarea value={form.allowedUsers} onChange={(event) => update("allowedUsers", event.target.value)} rows={2} style={{ ...inputStyle, resize: "vertical", fontFamily: "var(--font-mono)" }} placeholder="user_openid_1, user_openid_2" /></Field>
          <Field label="允许的群组 OpenID" hint="仅接收 @机器人的群消息。"><textarea value={form.allowedGroups} onChange={(event) => update("allowedGroups", event.target.value)} rows={2} style={{ ...inputStyle, resize: "vertical", fontFamily: "var(--font-mono)" }} placeholder="group_openid_1" /></Field>
          <div style={{ display: "flex", flexDirection: "column", gap: 9, paddingTop: 2 }}>
            <Checkbox checked={form.autoConnect} onChange={(value) => update("autoConnect", value)}>会话加载后自动连接 QQ Bot</Checkbox>
            <Checkbox checked={form.forwardDesktopMessages} onChange={(value) => update("forwardDesktopMessages", value)}>把网页端输入同步到最近的 QQ 会话</Checkbox>
            <Checkbox checked={form.forwardToolCalls} onChange={(value) => update("forwardToolCalls", value)}>转发工具调用和结果 <span style={{ color: "#d97706" }}>（可能包含本地路径或敏感输出）</span></Checkbox>
            <Checkbox checked={form.lastMessageOnly} disabled={form.forwardToolCalls} onChange={(value) => update("lastMessageOnly", value)}>仅转发每次运行的最终助手回复</Checkbox>
          </div>
          {!installed && <div style={{ fontSize: 11, color: "#d97706" }}>使用服务端 QQ Bridge；不会加载会与多会话冲突的 pi-qq-integration 扩展。</div>}
        </>}
        {error && <div role="alert" style={{ padding: "9px 11px", borderRadius: 6, background: "rgba(239,68,68,.1)", color: "#f87171", fontSize: 12, lineHeight: 1.4 }}>{error}</div>}
        {success && <div role="status" style={{ padding: "9px 11px", borderRadius: 6, background: "rgba(34,197,94,.1)", color: "#4ade80", fontSize: 12, lineHeight: 1.4 }}>{success}</div>}
      </main>
      <footer style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 18px", borderTop: "1px solid var(--border)" }}>
        <span style={{ color: installed ? "#4ade80" : "var(--text-dim)", fontSize: 11 }}>{installed ? "检测到旧扩展：保存时将移除" : "服务端 Bridge 模式"}</span>
        <div style={{ display: "flex", gap: 8 }}><button type="button" onClick={onClose} disabled={saving} style={{ padding: "7px 13px", borderRadius: 6, border: "1px solid var(--border)", background: "none", color: "var(--text-muted)", cursor: saving ? "wait" : "pointer", fontSize: 12 }}>取消</button><button type="button" onClick={() => void handleSave()} disabled={loading || saving} style={{ padding: "7px 14px", borderRadius: 6, border: "none", background: "var(--accent)", color: "white", fontWeight: 650, cursor: loading || saving ? "wait" : "pointer", opacity: loading || saving ? .65 : 1, fontSize: 12 }}>{saving ? "正在启用…" : "保存并连接"}</button></div>
      </footer>
    </div>
  </div>;
}
