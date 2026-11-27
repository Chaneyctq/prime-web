import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const runtime = await readFile(new URL("./prime-runtime.ts", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/agent/[id]/route.ts", import.meta.url), "utf8");
const fresh = await readFile(new URL("../app/api/agent/new/route.ts", import.meta.url), "utf8");
test("Prime runtime owns daemon clients and attachments across hot reload", () => {
 assert.match(runtime, /__primeWebDaemonClient/); assert.match(runtime, /__primeWebAttachments/);
 assert.match(runtime, /DaemonAgentConnection\.attach/); assert.match(runtime, /closeClientOnDispose: false/);
});
test("daemon startup uses the public CLI daemon mode", () => {
 assert.match(runtime, /\["--mode", "daemon"\]/); assert.match(runtime, /defaultDaemonSocketPath/);
 assert.doesNotMatch(runtime, /dist\/modes/);
});
test("new sessions apply model and thinking preferences during daemon creation", () => {
 assert.match(fresh, /createDaemonSession/); assert.match(fresh, /provider:/); assert.match(fresh, /thinkingLevel:/);
 assert.doesNotMatch(fresh, /set_model/); assert.doesNotMatch(fresh, /set_thinking_level/);
});
test("agent routes use the Prime command adapter", () => {
 assert.match(route, /sendPrimeCommand/); assert.match(runtime, /case "prompt"/); assert.match(runtime, /case "abort"/);
 assert.match(runtime, /case "steer"/); assert.match(runtime, /case "follow_up"/);
});
