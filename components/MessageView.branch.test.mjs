import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = await readFile(new URL("./MessageView.tsx", import.meta.url), "utf8");
const chat = await readFile(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
const runtime = await readFile(new URL("../lib/prime-runtime.ts", import.meta.url), "utf8");

test("all displayed message roles share a persistent branch action", () => {
  for (const component of ["UserMessageView", "AssistantMessageView", "CustomMessageView", "CompactionMessageView", "BashExecutionView"]) {
    assert.ok(source.includes(`return withBranch(<${component}`));
  }
  const footer = source.slice(source.indexOf("const withBranch"), source.indexOf('if (message.role === "user")', source.indexOf("const withBranch")));
  assert.match(footer, /entryId &&/);
  assert.match(footer, /onClick=\{\(\) => onFork\?\.\(entryId\)\}/);
  assert.doesNotMatch(footer, /hovered|pointerEvents|opacity/);
  assert.equal((source.match(/className="message-branch-button"/g) ?? []).length, 1);
});

test("first message can branch, busy sessions and in-flight forks cannot", () => {
  assert.match(chat, /onFork=\{sessionBusy \|\| forkingEntryId !== null \|\| !entryIds\[idx\] \? undefined : handleFork\}/);
  assert.match(source, /disabled=\{!onFork \|\| forking \|\| isStreaming\}/);
});

test("Prime branches include the selected entry", () => {
  assert.ok(runtime.includes('connection.fork(String(command.entryId), { position: "at" })'));
});
