import { destroyTerminal, getTerminal } from "@/lib/terminal-manager";
import type { TerminalEvent } from "@/lib/terminal-manager";

export const dynamic = "force-dynamic";

// GET /api/terminal/[id] - SSE stream of terminal output/exit/started events.
// Each frame carries an explicit `event:` name (output | exit | started) plus
// `data: {json}`. Named events are what the client registers via
// `es.addEventListener("output", ...)`; EventSource only dispatches to the
// default "message" listener when no event: line is present.
// Keeps a :keepalive comment every 30s to prevent proxy timeouts.
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = getTerminal(id);
  if (!session) {
    return new Response("Terminal not found", { status: 404 });
  }

  const stream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      const encode = (event: TerminalEvent) => {
        try {
          // JSON.stringify escapes \n/\r, so the serialized payload is a
          // single line — safe to emit as one SSE data: field.
          controller.enqueue(enc.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
        } catch {
          // controller closed
        }
      };

      const unsubscribe = session.onEvent((event) => {
        encode(event);
      });

      // Heartbeat every 30s to prevent server/proxy timeout.
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(enc.encode(":\n\n"));
        } catch {
          // controller closed
        }
      }, 30_000);
      if (typeof heartbeat.unref === "function") heartbeat.unref();

      const cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      req.signal?.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

// POST /api/terminal/[id] - send input or resize to a terminal.
// Body (one of):
//   { type: "input", data: string }            - keyboard input
//   { type: "resize", cols: number, rows: number }
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = getTerminal(id);
  if (!session) {
    return new Response("Terminal not found", { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return new Response("Invalid JSON body", { status: 400 });
  }

  if (typeof body.type !== "string") {
    return new Response("Missing type field", { status: 400 });
  }

  switch (body.type) {
    case "input": {
      if (typeof body.data !== "string") {
        return new Response("input requires a string data field", { status: 400 });
      }
      session.write(body.data);
      return Response.json({ ok: true });
    }
    case "resize": {
      const cols = toPosInt(body.cols);
      const rows = toPosInt(body.rows);
      if (cols === null || rows === null) {
        return new Response("resize requires numeric cols and rows", { status: 400 });
      }
      session.resize(cols, rows);
      return Response.json({ ok: true, cols: session.cols, rows: session.rows });
    }
    default:
      return new Response(`Unsupported type: ${body.type}`, { status: 400 });
  }
}

// DELETE /api/terminal/[id] - close a terminal session.
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const removed = destroyTerminal(id);
  if (!removed) {
    return new Response("Terminal not found", { status: 404 });
  }
  return Response.json({ ok: true });
}

function toPosInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const n = Math.floor(value);
  if (n < 1) return null;
  return n;
}
