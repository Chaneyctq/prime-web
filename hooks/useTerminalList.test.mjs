import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });

// Mock globalThis.localStorage
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, val) => storage.set(key, String(val)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear(),
};

test("useTerminalList module exports useTerminalList hook", async () => {
  const { useTerminalList } = await jiti.import("./useTerminalList.ts");
  assert.equal(typeof useTerminalList, "function");
});
