import { createTerminal, getTerminal, listTerminals } from "@/lib/terminal-manager";

export const dynamic = "force-dynamic";

const MAX_COLS = 500;
const MAX_ROWS = 500;

// POST /api/terminal - create a new terminal session
// Body: { id?, cols?, rows?, cwd?, shell?, shellArgs?, env? }
//
// `id` is optional and client-supplied: the web UI keys each tab with a stable
// id so re-mounts (tab switches / page reloads in the same server process)
// reconnect to the *same* pty instead of spawning a fresh shell. If a session
// with that id already exists it is returned as-is (create-or-reuse), so the
// call is idempotent.
export async function POST(req: Request) {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    // treat empty/invalid body as defaults
  }

  const cols = clampCols(body.cols);
  const rows = clampRows(body.rows);

  // Idempotent create-or-reuse when the client supplied an id.
  const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : undefined;
  if (id) {
    const existing = getTerminal(id);
    if (existing) {
      // Honor any geometry the caller already knows about.
      if (cols !== undefined && rows !== undefined) {
        existing.resize(cols, rows);
      }
      return Response.json({
        id: existing.id,
        cols: existing.cols,
        rows: existing.rows,
        pid: existing.pid,
        reused: true,
      });
    }
  }

  const session = createTerminal({
    ...(id ? { id } : {}),
    cols,
    rows,
    ...(typeof body.cwd === "string" && body.cwd.trim() ? { cwd: body.cwd.trim() } : {}),
    ...(typeof body.shell === "string" && body.shell.trim() ? { shell: body.shell.trim() } : {}),
    ...(Array.isArray(body.shellArgs) && body.shellArgs.every((a) => typeof a === "string")
      ? { shellArgs: body.shellArgs as string[] }
      : {}),
    ...(isRecord(body.env) ? { env: body.env as NodeJS.ProcessEnv } : {}),
  });

  return Response.json({
    id: session.id,
    cols: session.cols,
    rows: session.rows,
    pid: session.pid,
    reused: false,
  });
}

// GET /api/terminal - list all active terminals
export async function GET() {
  return Response.json({ terminals: listTerminals() });
}

function clampCols(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(2, Math.min(MAX_COLS, Math.floor(value)));
  }
  return undefined;
}

function clampRows(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(1, Math.min(MAX_ROWS, Math.floor(value)));
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
