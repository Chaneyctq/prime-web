import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./TerminalWindow.tsx", import.meta.url), "utf8");

test("TerminalWindow connects to backend terminal API and handles SSE events", () => {
  assert.match(source, /fetch\("\/api\/terminal",/);
  assert.match(source, /new EventSource\(baseUrl\(\)\)/);
  assert.match(source, /es\.addEventListener\("output",/);
  assert.match(source, /es\.addEventListener\("exit",/);
  assert.match(source, /type:\s*"resize"/);
  assert.match(source, /type:\s*"input"/);
});

test("TerminalWindow renders status dot, title, and action buttons", () => {
  assert.match(source, /aria-label="terminal status"/);
  assert.match(source, /aria-label="Copy selection"/);
  assert.match(source, /aria-label="Close terminal"/);
  assert.match(source, /aria-label="terminal"/);
});
