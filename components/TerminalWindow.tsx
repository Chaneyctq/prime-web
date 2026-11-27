"use client";

// xterm.js works against a browser DOM (it needs a real element + ResizeObserver),
// so this component is intentionally client-only. The CSS import is required for
// xterm's built-in rendering (cursor, selection, scrollbar).
import "@xterm/xterm/css/xterm.css";

import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent as ReactClipboardEvent,
} from "react";

const RECONNECT_MAX_RETRIES = 5;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 8000;

interface Props {
  /** Stable UI id for this tab. Passed to POST /api/terminal as `id` so the
   *  backend session is keyed by it (create-or-reuse): tab switches and page
   *  reloads reconnect to the same pty instead of spawning a fresh shell. */
  terminalId: string;
  onClose?: () => void;
  /** Display label + default title for the tab/header, if known externally. */
  label?: string;
  /** Working directory for the shell, captured when the tab was opened. */
  cwd?: string;
}

interface SsePayload {
  type?: string;
  data?: string;
  code?: number;
}

/**
 * A single interactive terminal connected to a backend process.
 *
 * Lifecycle:
 *   1. On mount, POST /api/terminal { id, cols, rows, cwd } — creates the pty
 *      (or reuses an existing one with the same id) and returns the real
 *      backend id. All subsequent traffic uses that id.
 *   2. SSE:  GET  /api/terminal/[id] → `event: output|exit|started` frames
 *   3. POST: POST /api/terminal/[id] → {type:"input",data} | {type:"resize",...}
 *
 * xterm owns the keyboard; every data event is forwarded to the backend and the
 * returned output is written straight into the terminal buffer. Autofit (via
 * @xterm/addon-fit) keeps the client/server viewport in sync and reports the new
 * geometry so the backend can re-allocate pty dimensions.
 *
 * Reconnection: the backend signs a clean shutdown with an explicit "exit" event,
 * so any dropped/errored connection without an exit is treated as a network blip
 * and retried with capped exponential backoff.
 */
export function TerminalWindow({ terminalId, onClose, label, cwd }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const relistenersRef = useRef<Array<{ dispose(): void }>>([]);
  const disposedRef = useRef(false);
  const retryRef = useRef(0);
  const exitCodeRef = useRef<number | null>(null);
  const colsRef = useRef(80);
  const rowsRef = useRef(24);
  /** Real backend session id; set once POST /api/terminal succeeds. */
  const backendIdRef = useRef<string | null>(null);
  /** Read the cwd captured at tab-open time without re-running the mount effect. */
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;

  const [exitCode, setExitCode] = useState<number | null>(null);
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [focused, setFocused] = useState(false);
  const [title, setTitle] = useState<string>(label ?? terminalId.slice(0, 8));

  // URLs are derived from the *backend* id at call time; until the create POST
  // resolves we fall back to the UI id (which is also what we asked the server
  // to key the session by, so they normally match).
  const baseUrl = useCallback(() => {
    const id = backendIdRef.current ?? terminalId;
    return `/api/terminal/${encodeURIComponent(id)}`;
  }, [terminalId]);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  // Keep latest exit code reachable from async closures without stale capture.
  const getExited = useCallback(() => exitCodeRef.current != null, []);

  const postResize = useCallback(
    (cols: number, rows: number) => {
      if (!backendIdRef.current) return; // backend not created yet
      void fetch(baseUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "resize", cols, rows }),
      }).catch(() => {
        /* best-effort; the SSE stream is the source of truth for availability */
      });
    },
    [baseUrl],
  );

  const send = useCallback(
    (payload: Record<string, unknown>) => {
      if (!backendIdRef.current) return; // backend not created yet
      void fetch(baseUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => {
        /* best-effort */
      });
    },
    [baseUrl],
  );

  const dropStream = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
  }, []);

  // Shared frame handler: parse `{type, data, code}` and write to the buffer.
  // Used by both the named SSE listeners ("output"/"exit") and the fallback
  // default "message" listener (in case a proxy strips `event:` lines).
  const handleFrame = useCallback((raw: string) => {
    let payload: SsePayload;
    try {
      payload = JSON.parse(raw) as SsePayload;
    } catch {
      return; // ignore malformed frames, keep the stream alive
    }
    if (payload.type === "output" && typeof payload.data === "string") {
      termRef.current?.write(payload.data);
    } else if (payload.type === "exit") {
      exitCodeRef.current = typeof payload.code === "number" ? payload.code : 0;
      setExitCode(exitCodeRef.current);
      setConnected(false);
      setReconnecting(false);
      clearReconnectTimer();
      retryRef.current = RECONNECT_MAX_RETRIES;
      try {
        termRef.current?.writeln("");
        termRef.current?.writeln(`\x1b[90m[process exited with code ${exitCodeRef.current}]\x1b[0m`);
      } catch {
        /* buffer gone */
      }
      dropStream();
    }
  }, [clearReconnectTimer, dropStream]);

  // Open a fresh SSE stream, tearing down any previously-open one first. A
  // clean backend shutdown arrives as an "exit" event (which sets exitCodeRef
  // before the socket closes), so an "error" without an exit is treated as a
  // network blip and retried with capped exponential backoff.
  const connect = useCallback(() => {
    if (disposedRef.current) return;
    dropStream();

    const es = new EventSource(baseUrl());
    esRef.current = es;

    es.addEventListener("open", () => {
      if (disposedRef.current) return;
      setConnected(true);
      setReconnecting(false);
      retryRef.current = 0;
      // The backend may have resized while we were dropped; eager geometry
      // resync gives the shell the right dimensions immediately.
      fitAddonRef.current?.fit();
      // Give the terminal focus now that the stream is live (e.g. after a tab
      // switch or reconnect), so typing works without an extra click.
      termRef.current?.focus();
    });

    es.addEventListener("output", (event) => {
      handleFrame((event as MessageEvent<string>).data);
    });

    es.addEventListener("exit", (event) => {
      handleFrame((event as MessageEvent<string>).data);
    });

    // Fallback for unnamed frames (older/unchanged server or proxies that
    // strip `event:` lines): EventSource dispatches those as "message".
    es.addEventListener("message", (event) => {
      handleFrame((event as MessageEvent<string>).data);
    });

    const scheduleReconnect = () => {
      if (disposedRef.current || getExited()) return;
      retryRef.current += 1;
      if (retryRef.current > RECONNECT_MAX_RETRIES) {
        // Give up silently in the UI state, but tell the user what happened
        // instead of leaving a black box with no explanation.
        setConnected(false);
        setReconnecting(false);
        const hadSession = backendIdRef.current != null;
        try {
          termRef.current?.writeln(
            `\x1b[31m⚠ Terminal connection lost and could not be re-established.\x1b[0m`,
          );
          if (!hadSession) {
            termRef.current?.writeln(
              `\x1b[31mThe backend session could not be created — check that the dev server is running, then close and reopen this tab.\x1b[0m`,
            );
          }
        } catch {
          /* buffer gone */
        }
        return;
      }
      const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** (retryRef.current - 1));
      setReconnecting(true);
      clearReconnectTimer();
      reconnectTimerRef.current = setTimeout(() => {
        if (disposedRef.current || getExited()) return;
        connect();
      }, delay);
    };

    es.addEventListener("error", () => {
      // EventSource fires "error" on clean close (no payload) and network drop
      // alike. A clean shutdown arrives as an "exit" event which sets
      // exitCodeRef before closing the socket; any error without an exit means
      // the connection disappeared so we should retry.
      const alreadyExited = getExited();
      dropStream();
      if (disposedRef.current || alreadyExited) return;
      setConnected(false);
      scheduleReconnect();
    });
  }, [baseUrl, clearReconnectTimer, dropStream, getExited, handleFrame]);

  // Initial terminal creation + mount. Runs once per terminalId.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    disposedRef.current = false;
    exitCodeRef.current = null;
    backendIdRef.current = null;
    setExitCode(null);
    setConnected(false);
    setReconnecting(false);

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Monaco, "Cascadia Mono", "Segoe UI Mono", "Roboto Mono", monospace',
      macOptionIsMeta: true,
      scrollback: 5000,
      convertEol: false,
      theme: { background: "var(--bg)", foreground: "var(--text)" },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    fitAddon.fit();

    termRef.current = term;
    fitAddonRef.current = fitAddon;
    colsRef.current = term.cols;
    rowsRef.current = term.rows;

    // Tell the user we're starting, so a slow shell never looks like a hang.
    term.writeln("\x1b[90mstarting shell…\x1b[0m");

    // ---- Create (or reuse) the backend pty, then connect SSE ----
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/terminal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: terminalId,
            cols: term.cols,
            rows: term.rows,
            ...(cwdRef.current ? { cwd: cwdRef.current } : {}),
          }),
        });
        if (!res.ok) {
          throw new Error(`terminal create failed (HTTP ${res.status})`);
        }
        const created = (await res.json()) as { id: string; reused?: boolean };
        if (cancelled || disposedRef.current) return;
        backendIdRef.current = created.id;
        term.reset();
        // Resync geometry now that the pty exists (fit may have changed dims).
        postResize(term.cols, term.rows);
        connect();
      } catch (err) {
        if (cancelled || disposedRef.current) return;
        try {
          term.writeln("");
          term.writeln(
            `\x1b[31m⚠ Could not start terminal:\x1b[0m ${err instanceof Error ? err.message : String(err)}`,
          );
          term.writeln("\x1b[31mCheck that the dev server is running, then close and reopen this tab.\x1b[0m");
        } catch {
          /* buffer gone */
        }
      }
    })();

    // ---- xterm event wiring (forwarding to backend) ----
    if (relistenersRef.current) relistenersRef.current.forEach((d) => d.dispose());
    relistenersRef.current = [
      term.onData((data) => send({ type: "input", data })),
      term.onTitleChange((t) => setTitle(t || (label ?? terminalId.slice(0, 8)))),
      term.onResize(({ cols, rows }) => {
        colsRef.current = cols;
        rowsRef.current = rows;
        postResize(cols, rows);
      }),
    ];
    return () => {
      cancelled = true;
      disposedRef.current = true;
      clearReconnectTimer();
      if (relistenersRef.current) {
        relistenersRef.current.forEach((d) => d.dispose());
        relistenersRef.current = [];
      }
      dropStream();
      fitAddon.dispose();
      term.dispose();
      termRef.current = null;
      fitAddonRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalId]);

  // Autofit the terminal whenever the host element resizes or re-enters the
  // layout; report changed geometry so the backend can resize the pty.
  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    const doFit = () => {
      const term = termRef.current;
      const fitAddon = fitAddonRef.current;
      if (!term || !fitAddon) return;
      try {
        fitAddon.fit();
      } catch {
        return; // host not laid out yet
      }
      if (term.cols !== colsRef.current || term.rows !== rowsRef.current) {
        colsRef.current = term.cols;
        rowsRef.current = term.rows;
        postResize(term.cols, term.rows);
      }
    };

    requestAnimationFrame(doFit);
    const ro = new ResizeObserver(() => doFit());
    ro.observe(host);
    return () => ro.disconnect();
  }, [postResize]);

  // Copy the current selection to the clipboard (menu + Ctrl/Cmd+C).
  const handleCopy = useCallback(() => {
    const selection = termRef.current?.getSelection();
    if (selection) void navigator.clipboard.writeText(selection);
  }, []);

  // Paste support: forward clipboard text through the same input channel. xterm
  // does not reliably capture context-menu / middle-click paste, so handle the
  // DOM paste event directly. `preventDefault` stops the browser from also
  // leaking a raw control character into the buffer.
  const handlePaste = useCallback(
    (event: ReactClipboardEvent<HTMLDivElement>) => {
      const text = event.clipboardData?.getData("text");
      if (!text) return;
      event.preventDefault();
      send({ type: "input", data: text });
    },
    [send],
  );

  // Clicking anywhere in the terminal body must focus xterm's hidden textarea
  // so keystrokes go to the pty (xterm only focuses its own viewport DOM, and
  // the padding around it would otherwise swallow clicks).
  const handleMouseDown = useCallback(() => {
    setFocused(true);
    termRef.current?.focus();
  }, []);

  return (
    <div
      className="terminal-window"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        overflow: "hidden",
        background: "var(--bg)",
        color: "var(--text)",
      } as CSSProperties}
    >
      <div
        className="terminal-window-toolbar"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "5px 10px",
          borderBottom: "1px solid var(--border)",
          fontSize: 12,
          color: "var(--text-muted)",
          background: "var(--bg-panel)",
          flexShrink: 0,
          minHeight: 32,
        }}
      >
        <span
          aria-label="terminal status"
          title={exitCode != null ? "exited" : connected ? "connected" : reconnecting ? "reconnecting…" : "disconnected"}
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            background: exitCode != null ? "var(--border)" : connected ? "#4ade80" : reconnecting ? "#facc15" : "#f87171",
            boxShadow: connected ? "0 0 4px #4ade80" : "none",
            flexShrink: 0,
          }}
        />
        <span
          style={{ fontFamily: "var(--font-mono)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          onMouseDown={(e) => {
            termRef.current?.focus();
            e.preventDefault();
          }}
        >
          {title}
        </span>
        {exitCode != null && (
          <span style={{ color: "var(--text-dim)", fontSize: 11 }}>exited ({exitCode})</span>
        )}
        <span style={{ flex: 1 }} />
        <button type="button" onClick={handleCopy} title="Copy selection" aria-label="Copy selection" style={iconButtonStyle}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
        </button>
        {onClose && (          <button type="button" onClick={onClose} title="Close terminal" aria-label="Close terminal" style={iconButtonStyle}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </div>
      <div
        ref={containerRef}
        className="terminal-window-body"
        role="application"
        aria-label="terminal"
        onPaste={handlePaste}
        onMouseDown={handleMouseDown}
        onBlur={() => setFocused(false)}
        style={
          {
            flex: 1,
            minHeight: 0,
            padding: "6px 4px",
            background: "var(--bg)",
            outline: focused ? "1px solid var(--accent)" : "none",
          } as CSSProperties
        }
      >
        {/* xterm mounts its DOM rows into this container */}
      </div>
    </div>
  );
}

const iconButtonStyle = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 24,
  height: 24,
  padding: 0,
  border: "none",
  background: "transparent",
  color: "var(--text-muted)",
  cursor: "pointer",
  borderRadius: 5,
} as const;

export default TerminalWindow;
