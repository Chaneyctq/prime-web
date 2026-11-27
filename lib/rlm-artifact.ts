import { getAgentDir } from "prime-agent";
import { access, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";

type RlmSubagentRecord = { childId?: unknown; sessionFile?: unknown };

function isWithin(path: string, root: string): boolean {
  const rel = relative(root, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function artifactRoot(agentDir: string): string {
  return resolve(agentDir, "session-artifacts");
}

function parseArtifactPath(sessionFile: string, agentDir: string): {
  parentDir: string;
  childDir: string;
  sessionId: string;
} | undefined {
  const root = artifactRoot(agentDir);
  const absolute = resolve(sessionFile);
  if (!isWithin(absolute, root)) return undefined;

  const parts = relative(root, absolute).split(/[/\\]/);
  if (parts.length !== 3 || !parts[1].startsWith("sub-") || !parts[2].endsWith(".jsonl")) return undefined;
  return {
    parentDir: join(root, parts[0]),
    childDir: join(root, parts[0], parts[1]),
    sessionId: basename(parts[2], ".jsonl"),
  };
}

/** Delete a known RLM child transcript and its parent-owned sidecar files. */
export async function deleteRlmChildArtifactAtPath(sessionFile: string, agentDir = getAgentDir()): Promise<boolean> {
  const parsed = parseArtifactPath(sessionFile, agentDir);
  if (!parsed) return false;

  const registryPath = join(parsed.parentDir, "rlm-subagents.jsonl");
  const childId = basename(parsed.childDir);
  await rm(parsed.childDir, { recursive: true, force: true });
  await rm(join(parsed.parentDir, "session-artifacts", parsed.sessionId), { recursive: true, force: true });

  let lines: string[];
  try {
    lines = (await readFile(registryPath, "utf8")).split(/\r?\n/).filter(Boolean);
  } catch {
    return true;
  }
  const normalizedFile = resolve(sessionFile);
  const retained = lines.filter((line) => {
    try {
      const record = JSON.parse(line) as RlmSubagentRecord;
      return record.childId !== childId
        && (typeof record.sessionFile !== "string" || resolve(record.sessionFile) !== normalizedFile);
    } catch {
      return true;
    }
  });
  if (retained.length !== lines.length) {
    await writeFile(registryPath, retained.length > 0 ? `${retained.join("\n")}\n` : "", "utf8");
  }
  return true;
}

/** Locate a stale child transcript by its durable session id, then delete it. */
export async function deleteRlmChildArtifactBySessionId(sessionId: string, agentDir = getAgentDir()): Promise<boolean> {
  if (!/^[a-zA-Z0-9-]+$/.test(sessionId)) return false;
  const root = artifactRoot(agentDir);
  let parentEntries;
  try {
    parentEntries = await readdir(root, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const parent of parentEntries) {
    if (!parent.isDirectory()) continue;
    const parentDir = join(root, parent.name);
    let children;
    try {
      children = await readdir(parentDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) {
      if (!child.isDirectory() || !child.name.startsWith("sub-")) continue;
      const candidate = join(parentDir, child.name, `${sessionId}.jsonl`);
      try {
        await access(candidate);
      } catch {
        continue;
      }
      return deleteRlmChildArtifactAtPath(candidate, agentDir);
    }
  }
  return false;
}
