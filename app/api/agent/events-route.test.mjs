import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const source = await readFile(new URL("./[id]/events/route.ts", import.meta.url), "utf8");
const running = await readFile(new URL("./running/events/route.ts", import.meta.url), "utf8");
test("Prime SSE subscribes before durable snapshot and disables buffering", () => {
 const body = source.slice(source.indexOf("const buffered"));
 assert.ok(body.indexOf("subscribePrimeEvents") < body.indexOf("getPrimeSnapshot"));
 assert.match(source, /if \(req\.signal\.aborted\) return new Response\(null, \{ status: 204 \}\)/);
 assert.match(source, /"Cache-Control": "no-cache, no-transform"/);
 assert.match(source, /"X-Accel-Buffering": "no"/);
});
test("SSE routes reuse one TextEncoder per stream", () => {
 for (const item of [source, running]) assert.equal((item.match(/new TextEncoder\(\)/g) ?? []).length, 1);
});
