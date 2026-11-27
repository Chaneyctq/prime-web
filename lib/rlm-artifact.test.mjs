import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deleteRlmChildArtifactAtPath, deleteRlmChildArtifactBySessionId } from "./rlm-artifact.ts";

test("deletes only the selected RLM child artifact and its registry entries", async () => {
  const agentDir = await mkdtemp(join(tmpdir(), "prime-web-artifact-test-"));
  const parent = join(agentDir, "session-artifacts", "parent");
  const childId = "sub-target";
  const sessionId = "child-session";
  const childDir = join(parent, childId);
  const sessionFile = join(childDir, `${sessionId}.jsonl`);
  const kernelDir = join(parent, "session-artifacts", sessionId);
  const siblingDir = join(parent, "sub-sibling");
  await mkdir(kernelDir, { recursive: true });
  await mkdir(childDir, { recursive: true });
  await mkdir(siblingDir, { recursive: true });
  await writeFile(sessionFile, '{"type":"session"}\n');
  await writeFile(join(kernelDir, "kernel-state.json"), "{}");
  await writeFile(join(siblingDir, "sibling.jsonl"), '{"type":"session"}\n');
  await writeFile(join(parent, "rlm-subagents.jsonl"), [
    JSON.stringify({ childId, sessionFile }),
    JSON.stringify({ childId, status: "completed" }),
    JSON.stringify({ childId: "sub-sibling", sessionFile: join(siblingDir, "sibling.jsonl") }),
  ].join("\n") + "\n");

  assert.equal(await deleteRlmChildArtifactBySessionId(sessionId, agentDir), true);
  await assert.rejects(readFile(sessionFile));
  await assert.rejects(readFile(join(kernelDir, "kernel-state.json")));
  assert.equal((await readFile(join(parent, "rlm-subagents.jsonl"), "utf8")).includes(childId), false);
  assert.equal((await readFile(join(siblingDir, "sibling.jsonl"), "utf8")).includes("session"), true);
  assert.equal(await deleteRlmChildArtifactAtPath(join(agentDir, "outside.jsonl"), agentDir), false);
  await rm(agentDir, { recursive: true, force: true });
});
