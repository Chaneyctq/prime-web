import type { SessionInfo } from "./types.ts";

export interface SessionForkNode {
  session: SessionInfo;
  children: SessionForkNode[];
}

/** Resolve runtime/persistent aliases before walking the fork family. */
export function buildSessionForkTree(sessions: SessionInfo[], currentId: string): SessionForkNode | null {
  const aliases = new Map<string, SessionInfo>();
  for (const session of sessions) {
    aliases.set(session.id, session);
    if (session.persistentSessionId) aliases.set(session.persistentSessionId, session);
  }
  let root = aliases.get(currentId);
  if (!root) return null;
  const visited = new Set<string>();
  while (root.forkParentSessionId && !visited.has(root.id)) {
    visited.add(root.id);
    const parent = aliases.get(root.forkParentSessionId);
    if (!parent || visited.has(parent.id)) break;
    root = parent;
  }
  const children = new Map<string, SessionInfo[]>();
  for (const session of sessions) {
    const parent = session.forkParentSessionId ? aliases.get(session.forkParentSessionId) : undefined;
    if (!parent || parent.id === session.id) continue;
    children.set(parent.id, [...(children.get(parent.id) ?? []), session]);
  }
  const seen = new Set<string>();
  function visit(session: SessionInfo): SessionForkNode {
    seen.add(session.id);
    return { session, children: (children.get(session.id) ?? [])
      .sort((a, b) => a.created.localeCompare(b.created))
      .filter((child) => !seen.has(child.id))
      .map(visit) };
  }
  return visit(root);
}
