import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { GET, POST, DELETE } = await jiti.import("./[id]/route.ts");
const { createTerminal, destroyTerminal, getTerminal } = await jiti.import("@/lib/terminal-manager");

test("GET /api/terminal/[id] establishes SSE stream and returns 404 for missing session", async () => {
  const missingRes = await GET(new Request("http://localhost/api/terminal/missing"), {
    params: Promise.resolve({ id: "missing" }),
  });
  assert.equal(missingRes.status, 404);

  const session = createTerminal();
  const abortCtrl = new AbortController();
  try {
    const res = await GET(new Request("http://localhost/api/terminal/" + session.id, { signal: abortCtrl.signal }), {
      params: Promise.resolve({ id: session.id }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), "text/event-stream");
    assert.equal(res.headers.get("Cache-Control"), "no-cache, no-transform");
    assert.ok(res.body);
  } finally {
    abortCtrl.abort();
    destroyTerminal(session.id);
  }
});

test("POST /api/terminal/[id] handles input and resize commands", async () => {
  const session = createTerminal();
  try {
    const inputReq = new Request("http://localhost/api/terminal/" + session.id, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "input", data: "echo hi\r" }),
    });
    const inputRes = await POST(inputReq, { params: Promise.resolve({ id: session.id }) });
    assert.equal(inputRes.status, 200);
    assert.deepEqual(await inputRes.json(), { ok: true });

    const resizeReq = new Request("http://localhost/api/terminal/" + session.id, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "resize", cols: 110, rows: 35 }),
    });
    const resizeRes = await POST(resizeReq, { params: Promise.resolve({ id: session.id }) });
    assert.equal(resizeRes.status, 200);
    const resizeData = await resizeRes.json();
    assert.equal(resizeData.ok, true);
    assert.equal(resizeData.cols, 110);
    assert.equal(resizeData.rows, 35);
  } finally {
    destroyTerminal(session.id);
  }
});

test("DELETE /api/terminal/[id] closes terminal session", async () => {
  const session = createTerminal();
  const id = session.id;

  const res = await DELETE(new Request("http://localhost/api/terminal/" + id, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(getTerminal(id), undefined);

  const missingRes = await DELETE(new Request("http://localhost/api/terminal/" + id, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });
  assert.equal(missingRes.status, 404);
});
