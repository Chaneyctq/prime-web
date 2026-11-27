import assert from "node:assert/strict";
import test from "node:test";

async function loadSubject() {
  return import("./patch.ts");
}

test("parses paired changes into split diff rows", async () => {
  const { parseUnifiedPatch } = await loadSubject();
  const files = parseUnifiedPatch(`--- a/demo.ts
+++ b/demo.ts
@@ -10,3 +10,3 @@
 const keep = true;
-const value = "old";
+const value = "new";
 done();
`);

  assert.equal(files?.length, 1);
  assert.equal(files?.[0].oldPath, "a/demo.ts");
  assert.equal(files?.[0].newPath, "b/demo.ts");
  assert.deepEqual(files?.[0].rows.filter((row) => row.type === "line"), [
    {
      type: "line",
      left: { lineNo: 10, text: "const keep = true;", type: "context" },
      right: { lineNo: 10, text: "const keep = true;", type: "context" },
    },
    {
      type: "line",
      left: { lineNo: 11, text: 'const value = "old";', type: "removed" },
      right: { lineNo: 11, text: 'const value = "new";', type: "added" },
    },
    {
      type: "line",
      left: { lineNo: 12, text: "done();", type: "context" },
      right: { lineNo: 12, text: "done();", type: "context" },
    },
  ]);
});

test("pads one-sided additions and removes timestamp suffixes from file paths", async () => {
  const { parseUnifiedPatch } = await loadSubject();
  const files = parseUnifiedPatch(`--- a/demo.ts\t2026-01-01
+++ b/demo.ts\t2026-01-02
@@ -1,1 +1,2 @@
 first
+second
`);

  assert.equal(files?.[0].oldPath, "a/demo.ts");
  assert.equal(files?.[0].newPath, "b/demo.ts");
  assert.deepEqual(files?.[0].rows.at(-1), {
    type: "line",
    left: { lineNo: null, text: "", type: "empty" },
    right: { lineNo: 2, text: "second", type: "added" },
  });
});

test("treats in-hunk lines that look like file headers as content", async () => {
  const { parseUnifiedPatch } = await loadSubject();
  // The added line's content starts with "++ " and the removed line's with
  // "-- ", so the raw diff lines are "+++ ..." and "--- ...". They must be
  // parsed as one file's added/removed content, not as new file headers.
  const files = parseUnifiedPatch(`--- a/notes.md
+++ b/notes.md
@@ -1,2 +1,2 @@
-- old bullet
++ new bullet
 tail
`);

  assert.equal(files?.length, 1);
  assert.equal(files?.[0].newPath, "b/notes.md");
  const lines = files?.[0].rows.filter((row) => row.type === "line");
  assert.deepEqual(lines?.[0], {
    type: "line",
    left: { lineNo: 1, text: "- old bullet", type: "removed" },
    right: { lineNo: 1, text: "+ new bullet", type: "added" },
  });
  assert.deepEqual(lines?.[1], {
    type: "line",
    left: { lineNo: 2, text: "tail", type: "context" },
    right: { lineNo: 2, text: "tail", type: "context" },
  });
});

test("parses multiple files, resuming header detection after each hunk", async () => {
  const { parseUnifiedPatch } = await loadSubject();
  const files = parseUnifiedPatch(`--- a/one.ts
+++ b/one.ts
@@ -1 +1 @@
-a
+b
--- a/two.ts
+++ b/two.ts
@@ -1 +1 @@
-c
+d
`);

  assert.equal(files?.length, 2);
  assert.equal(files?.[0].newPath, "b/one.ts");
  assert.equal(files?.[1].newPath, "b/two.ts");
});

test("returns null for text without diff lines", async () => {
  const { parseUnifiedPatch } = await loadSubject();

  assert.equal(parseUnifiedPatch("not a patch"), null);
});


test("parses pi edit display diffs into split rows with source line numbers", async () => {
  const { parseDisplayDiff } = await loadSubject();
  const files = parseDisplayDiff(`     ...
 20 keep
-21 old value
+21 new value
 22 done
`, "/tmp/demo.py");

  assert.equal(files?.[0].oldPath, "/tmp/demo.py");
  assert.deepEqual(files?.[0].rows, [
    { type: "hunk", text: "..." },
    {
      type: "line",
      left: { lineNo: 20, text: "keep", type: "context" },
      right: { lineNo: 20, text: "keep", type: "context" },
    },
    {
      type: "line",
      left: { lineNo: 21, text: "old value", type: "removed" },
      right: { lineNo: 21, text: "new value", type: "added" },
    },
    {
      type: "line",
      left: { lineNo: 22, text: "done", type: "context" },
      right: { lineNo: 22, text: "done", type: "context" },
    },
  ]);
});

test("pairs uneven display diff changes with empty cells", async () => {
  const { parseDisplayDiff } = await loadSubject();
  const files = parseDisplayDiff(`- 1 removed
- 2 removed too
+ 1 added
`, "demo");
  assert.deepEqual(files?.[0].rows.map((row) => row.type === "line" ? [row.left.type, row.right.type] : row.type), [
    ["removed", "added"],
    ["removed", "empty"],
  ]);
});


test("builds anchored split rows from structured old/new snippets", async () => {
  const { structuredDiffsToFiles } = await loadSubject();
  const files = structuredDiffsToFiles([
    { path: "demo.py", oldStr: "before\nkeep", newStr: "after\nkeep\nadded", startLine: 12 },
  ]);
  assert.deepEqual(files?.[0].rows.filter((row) => row.type === "line"), [
    {
      type: "line",
      left: { lineNo: 12, text: "before", type: "removed" },
      right: { lineNo: 12, text: "after", type: "added" },
    },
    {
      type: "line",
      left: { lineNo: 13, text: "keep", type: "context" },
      right: { lineNo: 13, text: "keep", type: "context" },
    },
    {
      type: "line",
      left: { lineNo: null, text: "", type: "empty" },
      right: { lineNo: 14, text: "added", type: "added" },
    },
  ]);
});

test("groups structured edits by path and separates hunks", async () => {
  const { structuredDiffsToFiles } = await loadSubject();
  const files = structuredDiffsToFiles([
    { path: "a.txt", oldStr: "one", newStr: "two", startLine: 1 },
    { path: "b.txt", oldStr: "x", newStr: "y", startLine: 4 },
    { path: "a.txt", oldStr: "three", newStr: "four", startLine: 8 },
  ]);
  assert.equal(files?.length, 2);
  assert.equal(files?.[0].rows.filter((row) => row.type === "hunk").length, 1);
  assert.equal(files?.[0].rows.filter((row) => row.type === "line").length, 2);
});


test("keeps line alignment across unchanged lines in structured diffs", async () => {
  const { structuredDiffsToFiles } = await loadSubject();
  const rows = structuredDiffsToFiles([
    { path: "demo", oldStr: "a\nb\nc", newStr: "a\nB\nc", startLine: 7 },
  ])?.[0].rows.filter((row) => row.type === "line");
  assert.deepEqual(rows?.map((row) => row.type === "line" ? [row.left.lineNo, row.left.type, row.right.lineNo, row.right.type] : []), [
    [7, "context", 7, "context"],
    [8, "removed", 8, "added"],
    [9, "context", 9, "context"],
  ]);
});

test("bounds oversized structured snippets", async () => {
  const { structuredDiffsToFiles } = await loadSubject();
  const huge = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");
  const files = structuredDiffsToFiles([{ path: "huge", oldStr: huge, newStr: "", startLine: 1 }]);
  assert.ok(files);
  assert.ok(files[0].rows.length <= 2001);
  assert.ok(files[0].rows.some((row) => row.type === "hunk"));
});
