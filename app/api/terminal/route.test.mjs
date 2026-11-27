import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { POST, GET } = await jiti.import("./route.ts");
const { destroyTerminal } = await jiti.import("@/lib/terminal-manager");

test("POST /api/terminal creates a new terminal session", async () => {
  const req = new Request("http://localhost/api/terminal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cols: 100, rows: 30 }),
  });

  const res = await POST(req);
  assert.equal(res.status, 200);
  const data = await res.json();

  assert.ok(data.id);
  assert.equal(data.cols, 100);
  assert.equal(data.rows, 30);
  assert.equal(typeof data.pid, "number");
  assert.equal(data.reused, false);

  destroyTerminal(data.id);
});

test("POST /api/terminal reuses existing session when client id is provided", async () => {
  const testId = `test-term-${Date.now()}`;
  const req1 = new Request("http://localhost/api/terminal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: testId, cols: 80, rows: 24 }),
  });

  const res1 = await POST(req1);
  const data1 = await res1.json();
  assert.equal(data1.id, testId);
  assert.equal(data1.reused, false);

  const req2 = new Request("http://localhost/api/terminal", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: testId, cols: 90, rows: 28 }),
  });

  const res2 = await POST(req2);
  const data2 = await res2.json();
  assert.equal(data2.id, testId);
  assert.equal(data2.reused, true);
  assert.equal(data2.cols, 90);
  assert.equal(data2.rows, 28);

  destroyTerminal(testId);
});

test("GET /api/terminal returns list of active terminals", async () => {
  const res = await GET();
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.terminals));
});
