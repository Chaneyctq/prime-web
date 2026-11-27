import { NextResponse } from "next/server";
import { listDaemonSessions, listSavedSessions } from "@/lib/prime-runtime";
import { getParentSessionId, resolveForkParentId, keepSessionsWithExistingParents, type PrimeSessionCatalogItem } from "@/lib/prime-session-list";
import { resolveProject } from "@/lib/worktree";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Item = PrimeSessionCatalogItem;
const text = (value: unknown, fallback = "") => typeof value === "string" ? value : fallback;
const number = (value: unknown, fallback = 0) => typeof value === "number" ? value : fallback;

type RosterStatus = "running" | "idle" | "inactive";

// Keep the browser's cross-project quick-access section aligned with Prime
// Agent's Agents View. A saved JSONL file may be lifecycle=live while still
// being inactive because it has no resident daemon session.
function classifyRosterStatus(item: Item): RosterStatus {
  if (!text(item.activeSessionId)) return "inactive";
  if (
    item.hasActiveHeartbeat === true
    || item.activity === "working"
    || item.isSessionActive === true
    || item.hasRunningRlmChildren === true
  ) return "running";
  return "idle";
}

export async function GET() {
  try {
    const [daemon, saved] = await Promise.all([listDaemonSessions(true), listSavedSessions()]);
    const merged = new Map<string, Item>();
    for (const item of saved) merged.set(text(item.id), item);
    for (const item of daemon) {
      const sid = text(item.sessionId, text(item.id));
      merged.set(sid, { ...(merged.get(sid) ?? {}), ...item });
    }

    // RLM artifacts remain visible as children while their parent session is
    // present; only child files whose parent was removed are hidden.
    const visible = keepSessionsWithExistingParents(merged);
    const visibleDaemon = daemon.filter((item) => visible.has(text(item.sessionId, text(item.id))));
    const activeBySession = new Map<string, Item>();
    for (const summary of visibleDaemon) {
      if (typeof summary.sessionId === "string") activeBySession.set(summary.sessionId, summary);
    }
    const pathToPersistentId = new Map<string, string>();
    for (const [id, candidate] of visible) { const p = text(candidate.sessionFile, text(candidate.path)); if (p) pathToPersistentId.set(p.replaceAll("\\", "/"), id); }
    const projectCache = new Map<string, Awaited<ReturnType<typeof resolveProject>>>();
    await Promise.all([...new Set([...visible.values()].map((item) => text(item.cwd)).filter(Boolean))].map(async (cwd) => {
      projectCache.set(cwd, await resolveProject(cwd));
    }));
    const sessions = [...visible.entries()].map(([persistentId, item]) => {
      const active = activeBySession.get(persistentId) ?? (typeof item.activeSessionId === "string" ? item : undefined);
      const parentPersistentId = getParentSessionId(item);
      const forkParentPersistentId = resolveForkParentId(item, pathToPersistentId);
      const forkParentSessionId = forkParentPersistentId
        ? text(activeBySession.get(forkParentPersistentId)?.activeSessionId, forkParentPersistentId)
        : undefined;
      const parentSessionId = text(item.parentActiveSessionId)
        || (parentPersistentId ? text(activeBySession.get(parentPersistentId)?.activeSessionId, parentPersistentId) : undefined);
      const cwd = text(item.cwd);
      const project = projectCache.get(cwd);
      return {
        path: text(item.sessionFile, text(item.path)),
        id: text(active?.activeSessionId, persistentId),
        persistentSessionId: persistentId,
        cwd,
        name: text(item.sessionName, text(item.name)) || undefined,
        created: text(item.created, new Date(0).toISOString()),
        modified: text(item.modified, text(item.lastActivityAt, new Date(0).toISOString())),
        messageCount: number(item.messageCount),
        firstMessage: text(item.firstMessage, "(no messages)"),
        parentSessionId,
        forkParentSessionId,
        projectRoot: project?.projectRoot ?? cwd,
        ...(project?.isWorktree && project.branch ? { worktreeBranch: project.branch } : {}),
        transient: !text(item.sessionFile, text(item.path)),
        rlmDepth: number(item.rlmDepth),
        runtimeKind: text(item.runtimeKind) || undefined,
        activity: text(item.activity) || "idle",
        lifecycle: text(item.lifecycle) || undefined,
        workerState: text(item.workerState) || undefined,
        activeSessionId: text(item.activeSessionId) || undefined,
        rosterStatus: classifyRosterStatus(item),
        goal: item.goal,
      };
    }).sort((a, b) => b.modified.localeCompare(a.modified));
    const runningSessionIds = visibleDaemon.filter((item) => item.isStreaming || item.isCompacting || item.isBashRunning || item.activity === "working")
      .map((item) => text(item.activeSessionId, text(item.id))).filter(Boolean);
    return NextResponse.json({ sessions, runningSessionIds }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
