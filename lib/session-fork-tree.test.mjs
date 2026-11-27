import assert from "node:assert/strict";
import test from "node:test";
import { buildSessionForkTree } from "./session-fork-tree.ts";
const session = (id, extras = {}) => ({ id, created: id, ...extras });
test("shows root, siblings and grandchildren from any branch", () => {
  const sessions = [session("root"), session("a", {forkParentSessionId:"root"}), session("b", {forkParentSessionId:"root"}), session("c", {forkParentSessionId:"a"}), session("unrelated")];
  for (const id of ["root", "a", "b", "c"]) {
    const tree = buildSessionForkTree(sessions, id);
    assert.equal(tree.session.id, "root");
    assert.deepEqual(tree.children.map(n=>n.session.id), ["a","b"]);
    assert.equal(tree.children[0].children[0].session.id, "c");
  }
});
test("resolves persisted IDs to active IDs without including RLM children", () => {
  const tree = buildSessionForkTree([session("live", {persistentSessionId:"saved"}),session("fork",{forkParentSessionId:"saved"}),session("worker",{parentSessionId:"live"})],"saved");
  assert.equal(tree.session.id,"live");
  assert.deepEqual(tree.children.map(n=>n.session.id),["fork"]);
});
test("handles missing ancestors, missing current session and cyclic metadata", () => {
  assert.equal(buildSessionForkTree([],"missing"),null);
  assert.equal(buildSessionForkTree([session("a",{forkParentSessionId:"gone"})],"a").session.id,"a");
  const tree = buildSessionForkTree([session("a",{forkParentSessionId:"b"}), session("b",{forkParentSessionId:"a"})],"a");
  assert.equal(tree.children.length,1);
  assert.equal(tree.children[0].children.length,0);
});
