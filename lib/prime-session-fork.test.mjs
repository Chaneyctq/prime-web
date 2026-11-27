import assert from "node:assert/strict";
import test from "node:test";
import { resolveForkParentId, getParentSessionId } from "./prime-session-list.ts";

test("maps SDK fork metadata to the original persistent session", () => {
  const paths = new Map([["/sessions/original.jsonl", "original"]]);
  for (const field of ["parentSessionPath", "parentSession"]) {
    const child = {[field]: "/sessions/original.jsonl"};
    assert.equal(resolveForkParentId(child, paths), "original");
    assert.equal(getParentSessionId(child), undefined);
  }
});
test("normalizes Windows paths and tolerates deleted parents", () => {
  const paths = new Map([["C:/sessions/original.jsonl", "original"]]);
  assert.equal(resolveForkParentId({parentSessionPath: String.raw`C:\sessions\original.jsonl`}, paths), "original");
  assert.equal(resolveForkParentId({parentSessionPath:"/missing.jsonl"}, paths), undefined);
});
test("does not treat RLM workers as session forks", () => {
  const child = {parentSessionId:"original", rlmDepth:1};
  assert.equal(resolveForkParentId(child, new Map()), undefined);
  assert.equal(getParentSessionId(child), "original");
});
