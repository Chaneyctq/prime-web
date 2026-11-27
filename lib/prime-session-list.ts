export type PrimeSessionCatalogItem = Record<string, unknown>;

const text = (value: unknown, fallback = "") => typeof value === "string" ? value : fallback;
const number = (value: unknown, fallback = 0) => typeof value === "number" ? value : fallback;

/** RLM child transcripts are stored inside their parent session's artifact directory. */
export function isRlmChildArtifact(item: PrimeSessionCatalogItem): boolean {
  const path = text(item.sessionFile, text(item.path));
  return /(?:^|[\\/])session-artifacts(?:[\\/]|$)/i.test(path)
    || number(item.rlmDepth) > 0
    || text(item.runtimeKind) === "rlm-child";
}

/**
 * Returns a child transcript's durable parent session id. Newer daemon entries
 * include parentSessionId; artifact paths retain the same relationship when an
 * old daemon only returns a path.
 */
export function getParentSessionId(item: PrimeSessionCatalogItem): string | undefined {
  const explicit = text(item.parentSessionId);
  if (explicit) return explicit;
  const path = text(item.sessionFile, text(item.path)).replaceAll("\\", "/");
  return /(?:^|\/)session-artifacts\/([^/]+)/i.exec(path)?.[1];
}

export function getForkParentSessionPath(item: PrimeSessionCatalogItem): string | undefined {
  return text(item.parentSessionPath, text(item.parentSession)) || undefined;
}

/**
 * Keep RLM child sessions only while their parent is also present in the
 * catalog. This retains the useful parent-child tree while hiding orphaned
 * artifacts whose deleted parent can no longer be opened or removed normally.
 */
export function keepSessionsWithExistingParents(
  sessions: ReadonlyMap<string, PrimeSessionCatalogItem>,
): Map<string, PrimeSessionCatalogItem> {
  const visible = new Map<string, PrimeSessionCatalogItem>();
  for (const [id, item] of sessions) {
    if (!isRlmChildArtifact(item)) visible.set(id, item);
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, item] of sessions) {
      if (visible.has(id) || !isRlmChildArtifact(item)) continue;
      const parentId = getParentSessionId(item);
      if (parentId && visible.has(parentId)) {
        visible.set(id, item);
        changed = true;
      }
    }
  }
  return visible;
}

export function resolveForkParentId(item: PrimeSessionCatalogItem, pathToId: ReadonlyMap<string, string>): string | undefined {
  const parent = getForkParentSessionPath(item);
  return parent ? pathToId.get(parent.replaceAll("\\", "/")) : undefined;
}
