import { listDaemonSessions } from "@/lib/prime-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = async () => {
        try {
          const sessions = await listDaemonSessions(true);
          const ids = sessions.filter((s) => s.isStreaming || s.isCompacting || s.isBashRunning || s.activity === "working")
            .map((s) => typeof s.activeSessionId === "string" ? s.activeSessionId : typeof s.id === "string" ? s.id : "").filter(Boolean);
          if (!closed) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "running", runningSessionIds: ids })}\n\n`));
        } catch { /* daemon reconnect is handled on the next tick */ }
      };
      void send(); timer = setInterval(() => void send(), 5_000);
      const cleanup = () => { closed = true; if (timer) clearInterval(timer); try { controller.close(); } catch {} };
      req.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() { if (timer) clearInterval(timer); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
}
