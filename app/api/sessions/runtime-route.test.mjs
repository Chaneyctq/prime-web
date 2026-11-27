import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const list = await readFile(new URL("./route.ts", import.meta.url), "utf8");
const detail = await readFile(new URL("./[id]/route.ts", import.meta.url), "utf8");
const context = await readFile(new URL("./[id]/context/route.ts", import.meta.url), "utf8");
const state = await readFile(new URL("./[id]/state/route.ts", import.meta.url), "utf8");
const runtime = await readFile(new URL("../../../lib/prime-runtime.ts", import.meta.url), "utf8");
test("session routes use Prime daemon and AgentConnection snapshots", () => {
 assert.match(list, /listDaemonSessions/); assert.match(list, /listSavedSessions/);
 assert.match(detail, /getInitialSnapshot/); assert.match(context, /getSessionContext/);
 assert.match(state, /getPrimeState/); assert.doesNotMatch(detail + context + state, /rpc-manager/);
});
test("session list is never cached", () => assert.match(list, /"Cache-Control": "no-store"/));
test("session list exposes the Prime Agent roster bucket", () => {
 assert.match(list, /function classifyRosterStatus/);
 assert.match(list, /rosterStatus: classifyRosterStatus\(item\)/);
 assert.match(list, /if \(!text\(item\.activeSessionId\)\) return "inactive"/);
});

test("stale RLM child rows use artifact deletion fallback", () => {
 assert.match(runtime, /deleteRlmChildArtifactBySessionId/);
 assert.match(runtime, /deleteRlmChildArtifactAtPath/);
});
