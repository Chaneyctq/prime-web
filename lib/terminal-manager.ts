import { randomUUID } from "crypto";
import { chmodSync, existsSync } from "fs";
import * as pty from "node-pty";
import type { IPty } from "node-pty";
import { delimiter, isAbsolute, sep, resolve } from "path";

// ============================================================================
// Terminal session manager
//
// Manages multiple node-pty sessions in-process. Each TerminalSession wraps
// a single pty process, maintains a rolling scrollback output buffer, and
// manages a set of SSE subscribers.
//
// Persistent output:
//   Every piece of output produced by the pty is stored in `outputBuffer`.
//   When a client attaches (initial open, tab switch back, page reload),
//   the full buffer is replayed immediately so terminal history is never lost.
//
// Sessions are keyed in `globalThis.__piTerminals` so the registry survives
// Next.js hot-reload, just like `globalThis.__piSessions`.
// ============================================================================

export interface TerminalEvent {
  type: "output" | "exit" | "started";
  [key: string]: unknown;
}

type EventListener = (event: TerminalEvent) => void;

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const DEFAULT_SHELL = process.platform === "win32" ? "powershell.exe" : process.env.SHELL || "/bin/bash";

export interface TerminalSessionOptions {
  cols?: number;
  rows?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  name?: string;
  shell?: string;
  shellArgs?: string[];
  /**
   * Optional client-supplied id. The web UI generates a stable id per tab so
   * re-mounts (tab switches, page reloads in the same server process) can
   * reconnect to the same pty instead of spawning a fresh shell every time.
   * Defaults to a server-side randomUUID() when omitted.
   */
  id?: string;
}

// Rolling output buffer size per terminal session (2MB ~ 40,000 lines).
const MAX_BUFFER_CHARS = 2 * 1024 * 1024;

export class TerminalSession {
  readonly id: string;
  ptyProcess: IPty;
  private listeners: EventListener[] = [];
  private _exited = false;
  private exitCode: number | null = null;
  readonly startedAt = Date.now();
  // Persistent scrollback output buffer. Retained for the entire lifetime of
  // the session so tab switches and reconnections restore the full history.
  private outputBuffer = "";

  constructor(options: TerminalSessionOptions = {}) {
    this.id = options.id?.trim() || randomUUID();

    // node-pty's spawn requires an absolute path for the shell. Resolve
    // relative shells against the target cwd.
    const cwd = resolve(options.cwd ?? process.cwd());
    let shell = options.shell ?? DEFAULT_SHELL;
    if (!isAbsolute(shell)) {
      shell = resolveShell(shell);
    }

    this.ptyProcess = pty.spawn(shell, options.shellArgs ?? [], {
      name: options.name || "xterm-256color",
      cols: options.cols ?? DEFAULT_COLS,
      rows: options.rows ?? DEFAULT_ROWS,
      cwd,
      env: { ...process.env, ...options.env },
    });

    this.ptyProcess.onData((data: string) => {
      this.outputBuffer += data;
      if (this.outputBuffer.length > MAX_BUFFER_CHARS) {
        this.outputBuffer = this.outputBuffer.slice(-MAX_BUFFER_CHARS);
      }
      this.emit({ type: "output", data });
    });

    this.ptyProcess.onExit(({ exitCode }) => {
      this._exited = true;
      this.exitCode = exitCode;
      this.emit({ type: "exit", code: exitCode });
    });

    // Emit a 'started' event asynchronously so the SSE subscriber attached
    // in the request handler can rely on ordering without missing onData.
    setImmediate(() => this.emit({ type: "started" }));
  }

  get exited(): boolean {
    return this._exited;
  }

  get cols(): number {
    return this.ptyProcess.cols;
  }

  get rows(): number {
    return this.ptyProcess.rows;
  }

  get pid(): number {
    return this.ptyProcess.pid;
  }

  get processName(): string {
    return this.ptyProcess.process;
  }

  onEvent(listener: EventListener): () => void {
    this.listeners.push(listener);
    // Replay full accumulated output history to this subscriber.
    if (this.outputBuffer.length > 0) {
      try {
        listener({ type: "output", data: this.outputBuffer });
      } catch {
        // ignore subscriber errors
      }
    }
    if (this._exited) {
      try {
        listener({ type: "exit", code: this.exitCode ?? 0 });
      } catch {
        // ignore subscriber errors
      }
    }
    return () => {
      const i = this.listeners.indexOf(listener);
      if (i !== -1) this.listeners.splice(i, 1);
    };
  }

  write(data: string): void {
    if (this._exited) return;
    try {
      this.ptyProcess.write(data);
    } catch {
      // pty already closed
    }
  }

  resize(cols: number, rows: number): void {
    if (this._exited) return;
    try {
      const c = Math.max(2, Math.floor(cols));
      const r = Math.max(1, Math.floor(rows));
      this.ptyProcess.resize(c, r);
    } catch {
      // ignore resize on closed pty
    }
  }

  destroy(): void {
    if (this._exited) return;
    try {
      this.ptyProcess.kill();
    } catch {
      // already dead
    }
    this._exited = true;
  }

  private emit(event: TerminalEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // ignore subscriber errors
      }
    }
  }
}

// Resolve a bare shell name (e.g. "bash") to an absolute path by searching
// PATH, falling back to common install locations. node-pty needs an absolute
// path for the executable on POSIX systems.
function resolveShell(name: string): string {
  const pathEntries = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  const candidates = [
    ...pathEntries.map((dir) => joinSafe(dir, name)),
    // Windows friendly: name may already include the .exe or a full path
    ...(process.platform === "win32" ? [name] : []),
  ];
  const existing = candidates.find((candidate) => existsSync(candidate));
  if (existing) return existing;
  // Fall back to letting node-pty attempt it (works mainly on Windows).
  return name;
}

function joinSafe(dirname: string, name: string): string {
  return isAbsolute(name) ? name : `${dirname}${sep}${name}`;
}

// ============================================================================
// Registry
// ============================================================================

declare global {
  var __piTerminals: Map<string, TerminalSession> | undefined;
}

// node-pty ships a `spawn-helper` binary (used to resolve the active process
// name of the pty child). Some prebuilt layouts install it without the
// executable bit set, which makes pty.spawn() fail with `posix_spawnp failed`
// on POSIX. Ensure those helpers are executable so the feature works out of
// the box regardless of the prebuild state.
function ensureHelperExecutable(): void {
  if (process.platform === "win32") return;
  try {
    const helper = resolve(
      process.cwd(),
      "node_modules/node-pty/prebuilds",
      `${process.platform}-${process.arch}`,
      "spawn-helper",
    );
    if (!existsSync(helper)) return;
    chmodSync(helper, 0o755);
  } catch {
    // never let a permission fix break terminal creation
  }
}

function getRegistry(): Map<string, TerminalSession> {
  if (!globalThis.__piTerminals) {
    ensureHelperExecutable();
    globalThis.__piTerminals = new Map();
    const cleanup = () => {
      globalThis.__piTerminals?.forEach((session) => {
        try {
          session.destroy();
        } catch {
          // ignore
        }
      });
    };
    process.once("exit", cleanup);
    process.once("SIGINT", cleanup);
    process.once("SIGTERM", cleanup);
  }
  return globalThis.__piTerminals;
}

export function createTerminal(options: TerminalSessionOptions = {}): TerminalSession {
  const session = new TerminalSession(options);
  getRegistry().set(session.id, session);
  return session;
}

export function getTerminal(id: string): TerminalSession | undefined {
  return getRegistry().get(id);
}

export function listTerminals(): Array<{
  id: string;
  pid: number;
  exited: boolean;
  cols: number;
  rows: number;
  processName: string;
  startedAt: number;
}> {
  return Array.from(getRegistry().values()).map((session) => ({
    id: session.id,
    pid: session.pid,
    exited: session.exited,
    cols: session.cols,
    rows: session.rows,
    processName: session.processName,
    startedAt: session.startedAt,
  }));
}

export function destroyTerminal(id: string): boolean {
  const session = getRegistry().get(id);
  if (!session) return false;
  session.destroy();
  getRegistry().delete(id);
  return true;
}
