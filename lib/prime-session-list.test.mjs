import assert from "node:assert/strict";
import test from "node:test";
import {
  getParentSessionId,
  isRlmChildArtifact,
  keepSessionsWithExistingParents,
} from "./prime-session-list.ts";

const artifactPath = "/Users/me/.prime/agent/session-artifacts/parent/sub-child/child.jsonl";

test("identifies RLM child artifacts across path formats", () => {
  assert.equal(isRlmChildArtifact({ path: artifactPath }), true);
  assert.equal(isRlmChildArtifact({
    sessionFile: "C:\\Users\\me\\.prime\\agent\\session-artifacts\\parent\\sub-child\\child.jsonl",
  }), true);
  assert.equal(isRlmChildArtifact({ rlmDepth: 1 }), true);
  assert.equal(isRlmChildArtifact({ runtimeKind: "rlm-child" }), true);
  assert.equal(isRlmChildArtifact({
    path: "/Users/me/.prime/agent/sessions/fork.jsonl",
    parentSessionId: "parent",
    rlmDepth: 0,
  }), false);
});

test("keeps child artifacts only when their parent session exists", () => {
  const sessions = new Map([
    ["parent", { path: "/Users/me/.prime/agent/sessions/parent.jsonl" }],
    ["child", { path: artifactPath, rlmDepth: 1 }],
    ["orphan", { path: "/Users/me/.prime/agent/session-artifacts/missing/sub-child/orphan.jsonl", rlmDepth: 1 }],
  ]);
  const visible = keepSessionsWithExistingParents(sessions);
  assert.deepEqual([...visible.keys()], ["parent", "child"]);
  assert.equal(getParentSessionId(visible.get("child")), "parent");
});
