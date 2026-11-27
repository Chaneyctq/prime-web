export type SplitDiffCellType = "context" | "removed" | "added" | "empty";

export interface SplitDiffCell {
  lineNo: number | null;
  text: string;
  type: SplitDiffCellType;
}

export type SplitDiffRow =
  | { type: "hunk"; text: string }
  | { type: "line"; left: SplitDiffCell; right: SplitDiffCell };

export interface SplitDiffFile {
  oldPath?: string;
  newPath?: string;
  rows: SplitDiffRow[];
}

interface PendingChangeLine {
  lineNo: number;
  text: string;
}

export function parseUnifiedPatch(text: string): SplitDiffFile[] | null {
  const files: SplitDiffFile[] = [];
  let current: SplitDiffFile | null = null;
  let pendingOldPath: string | undefined;
  let oldLineNo = 0;
  let newLineNo = 0;
  // Lines still expected in the current hunk body, from the @@ header counts.
  // While either is positive we are inside a hunk, where a line starting with
  // "--- "/"+++ " is a removed/added content line (e.g. "-- x"/"++ x"), not a
  // file header — checking for headers there splits one file into bogus extras.
  let hunkOldRemaining = 0;
  let hunkNewRemaining = 0;
  let removed: PendingChangeLine[] = [];
  let added: PendingChangeLine[] = [];

  const emptyCell = (): SplitDiffCell => ({ lineNo: null, text: "", type: "empty" });
  const flushChanges = () => {
    if (!current) {
      removed = [];
      added = [];
      return;
    }
    const count = Math.max(removed.length, added.length);
    for (let i = 0; i < count; i++) {
      const left = removed[i]
        ? { lineNo: removed[i].lineNo, text: removed[i].text, type: "removed" as const }
        : emptyCell();
      const right = added[i]
        ? { lineNo: added[i].lineNo, text: added[i].text, type: "added" as const }
        : emptyCell();
      current.rows.push({ type: "line", left, right });
    }
    removed = [];
    added = [];
  };

  for (const line of text.split(/\r?\n/)) {
    const insideHunk = hunkOldRemaining > 0 || hunkNewRemaining > 0;

    // File headers only appear between hunks, never inside a hunk body.
    if (!insideHunk) {
      if (line.startsWith("--- ")) {
        flushChanges();
        pendingOldPath = cleanPatchPath(line.slice(4));
        continue;
      }

      if (line.startsWith("+++ ")) {
        flushChanges();
        current = { oldPath: pendingOldPath, newPath: cleanPatchPath(line.slice(4)), rows: [] };
        files.push(current);
        continue;
      }
    }

    const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      if (!current) {
        current = { rows: [] };
        files.push(current);
      }
      flushChanges();
      oldLineNo = Number(hunk[1]);
      newLineNo = Number(hunk[3]);
      hunkOldRemaining = hunk[2] === undefined ? 1 : Number(hunk[2]);
      hunkNewRemaining = hunk[4] === undefined ? 1 : Number(hunk[4]);
      current.rows.push({ type: "hunk", text: line });
      continue;
    }

    if (!current) continue;

    if (line.startsWith("\\ ")) {
      flushChanges();
      current.rows.push({ type: "hunk", text: line });
      continue;
    }

    const prefix = line[0];
    const content = line.slice(1);

    if (prefix === " ") {
      flushChanges();
      current.rows.push({
        type: "line",
        left: { lineNo: oldLineNo++, text: content, type: "context" },
        right: { lineNo: newLineNo++, text: content, type: "context" },
      });
      if (hunkOldRemaining > 0) hunkOldRemaining--;
      if (hunkNewRemaining > 0) hunkNewRemaining--;
    } else if (prefix === "-") {
      removed.push({ lineNo: oldLineNo++, text: content });
      if (hunkOldRemaining > 0) hunkOldRemaining--;
    } else if (prefix === "+") {
      added.push({ lineNo: newLineNo++, text: content });
      if (hunkNewRemaining > 0) hunkNewRemaining--;
    } else if (line !== "") {
      flushChanges();
      current.rows.push({ type: "hunk", text: line });
    }
  }

  flushChanges();

  const parsed = files.filter((file) => file.rows.some((row) => row.type === "line"));
  return parsed.length > 0 ? parsed : null;
}

function cleanPatchPath(path: string): string {
  return path.split("\t")[0].trim();
}


/**
 * Parse pi's display-oriented edit diff. Unlike a unified patch, this format
 * starts every line with a change marker followed by a source line number:
 * `-12 old text`, `+12 new text`, or ` 12 unchanged text`.
 *
 * Keeping this parser next to the unified-patch parser lets the chat and file
 * viewers present both formats with the same split-pane renderer.
 */
export function parseDisplayDiff(text: string, filePath?: string): SplitDiffFile[] | null {
  const parsed: Array<
    | { type: "hunk"; text: string }
    | { type: "line"; marker: "context" | "removed" | "added"; lineNo: number | null; text: string }
  > = [];
  let sawDisplayLine = false;

  for (const rawLine of text.split(/\r?\n/)) {
    // The ellipsis emitted by generateDiffString represents omitted context.
    if (/^\s+\.\.\.$/.test(rawLine)) {
      // Keep leading omissions too; we decide whether this is a display diff
      // only after scanning the complete payload below.
      parsed.push({ type: "hunk", text: rawLine.trim() });
      continue;
    }

    const match = rawLine.match(/^([+\- ])\s*(\d+)\s(.*)$/);
    if (!match) continue;
    sawDisplayLine = true;
    const marker = match[1] === "+" ? "added" : match[1] === "-" ? "removed" : "context";
    parsed.push({ type: "line", marker, lineNo: Number(match[2]), text: match[3] });
  }

  if (!sawDisplayLine) return null;

  const rows: SplitDiffRow[] = [];
  let removed: PendingChangeLine[] = [];
  let added: PendingChangeLine[] = [];
  const flushChanges = () => {
    const count = Math.max(removed.length, added.length);
    for (let i = 0; i < count; i++) {
      rows.push({
        type: "line",
        left: removed[i]
          ? { lineNo: removed[i].lineNo, text: removed[i].text, type: "removed" }
          : { lineNo: null, text: "", type: "empty" },
        right: added[i]
          ? { lineNo: added[i].lineNo, text: added[i].text, type: "added" }
          : { lineNo: null, text: "", type: "empty" },
      });
    }
    removed = [];
    added = [];
  };

  for (const item of parsed) {
    if (item.type === "hunk") {
      flushChanges();
      rows.push(item);
    } else if (item.marker === "context") {
      flushChanges();
      rows.push({
        type: "line",
        left: { lineNo: item.lineNo, text: item.text, type: "context" },
        right: { lineNo: item.lineNo, text: item.text, type: "context" },
      });
    } else if (item.marker === "removed") {
      removed.push({ lineNo: item.lineNo!, text: item.text });
    } else {
      added.push({ lineNo: item.lineNo!, text: item.text });
    }
  }
  flushChanges();

  const rowsWithLines = rows.some((row) => row.type === "line");
  return rowsWithLines ? [{ oldPath: filePath, newPath: filePath, rows }] : null;
}


export interface StructuredDiff {
  path: string;
  oldStr: string;
  newStr: string;
  startLine?: number;
}

/**
 * Turn the structured diff payload emitted by IPython skills into the same
 * split rows used by unified patches. The payload contains only the replaced
 * snippets, so `startLine` anchors the snippets to the source file.
 */
const MAX_STRUCTURED_DIFF_CHARS = 200_000;
const MAX_STRUCTURED_DIFF_LINES = 2_000;

export function structuredDiffsToFiles(diffs: readonly StructuredDiff[]): SplitDiffFile[] | null {
  if (diffs.length === 0) return null;
  const grouped = new Map<string, SplitDiffFile>();
  const editNumbers = new Map<string, number>();

  for (const diff of diffs) {
    const oldLines = splitDiffLines(diff.oldStr.slice(0, MAX_STRUCTURED_DIFF_CHARS));
    const newLines = splitDiffLines(diff.newStr.slice(0, MAX_STRUCTURED_DIFF_CHARS));
    const file = grouped.get(diff.path) ?? { oldPath: diff.path, newPath: diff.path, rows: [] };
    const editNumber = (editNumbers.get(diff.path) ?? 0) + 1;
    editNumbers.set(diff.path, editNumber);
    if (file.rows.length > 0) file.rows.push({ type: "hunk", text: `@@ ${diff.path} (edit ${editNumber}) @@` });
    file.rows.push(...diffSnippetRows(oldLines, newLines, Math.max(1, diff.startLine ?? 1)));
    grouped.set(diff.path, file);
  }

  const files = [...grouped.values()].filter((file) => file.rows.some((row) => row.type === "line"));
  return files.length > 0 ? files : null;
}

function splitDiffLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  // A trailing newline terminates the final line; it is not an extra blank
  // source line for purposes of line-numbered display.
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  return text.length === 0 ? [] : lines;
}

type DiffOp = { type: "equal" | "remove" | "add"; text: string };

function diffSnippetRows(oldLines: string[], newLines: string[], startLine: number): SplitDiffRow[] {
  const truncated = oldLines.length > MAX_STRUCTURED_DIFF_LINES || newLines.length > MAX_STRUCTURED_DIFF_LINES;
  const boundedOldLines = oldLines.slice(0, MAX_STRUCTURED_DIFF_LINES);
  const boundedNewLines = newLines.slice(0, MAX_STRUCTURED_DIFF_LINES);
  const ops = lineDiff(boundedOldLines, boundedNewLines);
  const rows: SplitDiffRow[] = [];
  if (truncated) rows.push({ type: "hunk", text: "… diff truncated …" });
  let oldLineNo = startLine;
  let newLineNo = startLine;
  let removed: PendingChangeLine[] = [];
  let added: PendingChangeLine[] = [];
  const flush = () => {
    for (let i = 0, count = Math.max(removed.length, added.length); i < count; i++) {
      rows.push({
        type: "line",
        left: removed[i] ? { lineNo: removed[i].lineNo, text: removed[i].text, type: "removed" } : { lineNo: null, text: "", type: "empty" },
        right: added[i] ? { lineNo: added[i].lineNo, text: added[i].text, type: "added" } : { lineNo: null, text: "", type: "empty" },
      });
    }
    removed = [];
    added = [];
  };

  for (const op of ops) {
    for (const text of op.text.split("\n")) {
      if (op.type === "equal") {
        flush();
        rows.push({ type: "line", left: { lineNo: oldLineNo++, text, type: "context" }, right: { lineNo: newLineNo++, text, type: "context" } });
      } else if (op.type === "remove") {
        removed.push({ lineNo: oldLineNo++, text });
      } else {
        added.push({ lineNo: newLineNo++, text });
      }
    }
  }
  flush();
  return rows;
}

/** A bounded LCS keeps malformed/oversized session payloads from freezing UI. */
function lineDiff(oldLines: string[], newLines: string[]): DiffOp[] {
  const maxCells = 250_000;
  if (oldLines.length * newLines.length > maxCells) {
    return [
      ...oldLines.map((text) => ({ type: "remove" as const, text })),
      ...newLines.map((text) => ({ type: "add" as const, text })),
    ];
  }

  const width = newLines.length + 1;
  const table = new Array((oldLines.length + 1) * width).fill(0);
  for (let i = oldLines.length - 1; i >= 0; i--) {
    for (let j = newLines.length - 1; j >= 0; j--) {
      table[i * width + j] = oldLines[i] === newLines[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  const ops: DiffOp[] = [];
  const push = (type: DiffOp["type"], text: string) => {
    const previous = ops.at(-1);
    if (previous?.type === type) previous.text += `\n${text}`;
    else ops.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      const text = oldLines[i];
      i++;
      j++;
      push("equal", text);
    } else if (j < newLines.length && (i === oldLines.length || table[i * width + j + 1] >= table[(i + 1) * width + j])) {
      push("add", newLines[j++]);
    } else {
      push("remove", oldLines[i++]);
    }
  }
  return ops;
}
