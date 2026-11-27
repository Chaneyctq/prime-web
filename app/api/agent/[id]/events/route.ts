import { getPrimeSnapshot, subscribePrimeEvents } from "@/lib/prime-runtime";
import type { AgentConnectionEvent } from "prime-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const HEARTBEAT_MS = 25_000;

function clientEvents(event: AgentConnectionEvent): unknown[] {
  switch (event.type) {
    case "session_event": {
      const inner = event.event as Record<string, unknown>;
      if (inner.type === "message_update" && inner.assistantMessageEvent === undefined && inner.message !== undefined) {
        // Prime emits the complete partial message; pi-web consumes the
        // assistant-message delta envelope. Forward the complete message as a
        // partial event so its existing streaming reducer remains unchanged.
        return [{ type: "message_update", assistantMessageEvent: { type: "message_update", partial: inner.message } }];
      }
      return [inner];
    }
    case "session_replaced": return [{ type: "session_replaced", state: event.state, messages: event.messages }];
    case "session_resynced": return [{ type: "session_resynced", snapshot: event.snapshot }];
    case "session_status": return [{ type: "recap_update", recap: event.recap }];
    case "extension_ui_request": return [{ type: "extension_ui_request", id: event.request.id, method: event.request.method, ...event.request.payload }];
    case "extension_error": return [event];
    case "connection_status": return [event];
    case "heartbeats_changed": return [event];
    case "closed": return [{ type: "connection_closed", errorMessage: event.error }];
    default: return [];
  }
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (req.signal.aborted) return new Response(null, { status: 204 });
  const encoder = new TextEncoder();
  let close = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let stopped = false;
      let unsubscribe: (() => void) | undefined;
      const send = (event: unknown) => {
        if (stopped) return;
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`)); } catch { stop(false); }
      };
      const stop = (closeController: boolean) => {
        if (stopped) return;
        stopped = true;
        clearInterval(heartbeat);
        unsubscribe?.();
        req.signal.removeEventListener("abort", abort);
        if (closeController) try { controller.close(); } catch {}
      };
      close = () => stop(false);
      const abort = () => stop(true);
      req.signal.addEventListener("abort", abort, { once: true });
      const heartbeat = setInterval(() => {
        if (!stopped) try { controller.enqueue(encoder.encode(": prime-web\n\n")); } catch { stop(false); }
      }, HEARTBEAT_MS);
      controller.enqueue(encoder.encode(": connecting\n\n"));
      void (async () => {
        try {
          // Subscribe first, snapshot second: no event can fall into an attach gap.
          const buffered: AgentConnectionEvent[] = [];
          let ready = false;
          unsubscribe = await subscribePrimeEvents(id, (event) => {
            if (!ready) buffered.push(event);
            else for (const item of clientEvents(event)) send(item);
          });
          const snapshot = await getPrimeSnapshot(id);
          send({ type: "connected", sessionId: id, activeSessionId: snapshot.state.activeSessionId, isStreaming: snapshot.state.isStreaming });
          if (snapshot.streamingMessage) send({ type: "message_start", message: snapshot.streamingMessage });
          ready = true;
          for (const event of buffered) for (const item of clientEvents(event)) send(item);
        } catch (error) {
          send({ type: "startup_error", errorMessage: error instanceof Error ? error.message : String(error) });
          stop(true);
        }
      })();
    },
    cancel() { close(); },
  });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  }});
}
