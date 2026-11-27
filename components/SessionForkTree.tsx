"use client";

import { useEffect, useState } from "react";
import "./SessionForkTree.css";
import type { SessionInfo } from "@/lib/types";
import { buildSessionForkTree, type SessionForkNode } from "@/lib/session-fork-tree";
import { useI18n } from "@/hooks/useI18n";

export function SessionForkTree({ currentSessionId, refreshKey, onSelect }: {
  currentSessionId: string;
  refreshKey?: number;
  onSelect: (session: SessionInfo) => void;
}) {
  const { t } = useI18n();
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    fetch("/api/sessions", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (!Array.isArray(data.sessions)) throw new Error("Invalid session catalog");
        setSessions(data.sessions);
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [currentSessionId, refreshKey, retry]);
  const root = buildSessionForkTree(sessions, currentSessionId);
  function renderNode(node: SessionForkNode, isRoot = false): React.ReactNode {
    const { session } = node;
    const current = session.id === currentSessionId || session.persistentSessionId === currentSessionId;
    return (
      <li key={session.id} className="session-fork-node">
        <button type="button" className="session-fork-card" aria-current={current ? "page" : undefined}
          title={session.name || session.firstMessage} onClick={() => onSelect(session)}>
          <span className="session-fork-dot" aria-hidden="true" />
          <span className="session-fork-label">
            <strong>{session.name || session.firstMessage || session.id}</strong>
            <small>{isRoot ? t("forkTree.original") : t("forkTree.branch")} · {session.messageCount} {t("forkTree.messages")} · {session.id.slice(0, 8)}</small>
          </span>
          {current && <span className="session-fork-current">{t("forkTree.current")}</span>}
        </button>
        {node.children.length > 0 && <ul>{node.children.map((child) => renderNode(child))}</ul>}
      </li>
    );
  }
  return (
    <section className="session-fork-panel" aria-label={t("forkTree.title")}>
      <header><strong>{t("forkTree.title")}</strong><span>{t("forkTree.hint")}</span></header>
      {loading ? <p>{t("forkTree.loading")}</p> : error ?
        <p role="alert">{t("forkTree.error")} <button type="button" onClick={() => setRetry((n) => n + 1)}>{t("forkTree.retry")}</button></p> :
        root ? <><ul className="session-fork-root">{renderNode(root, true)}</ul>{root.children.length === 0 && <p>{t("forkTree.empty")}</p>}</> : <p>{t("forkTree.missing")}</p>}
    </section>
  );
}
