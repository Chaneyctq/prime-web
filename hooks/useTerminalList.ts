"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface TerminalSession {
  /** Unique id for the terminal (used as the API path segment + React key). */
  id: string;
  /** Human-friendly label shown in the tab. */
  label: string;
  /** ISO timestamp of creation, for ordering in the panel. */
  createdAt: number;
}

const STORAGE_KEY = "prime-terminal-sessions";
const LEGACY_STORAGE_KEY = "pi-terminal-sessions";

function storageAvailable(): boolean {
  try {
    const key = "__prime_test__";
    globalThis.localStorage?.setItem(key, "1");
    globalThis.localStorage?.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function makeId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function defaultLabel(id: string): string {
  return `terminal-${id.slice(0, 8)}`;
}

function readStored(): TerminalSession[] {
  if (!storageAvailable()) return [];
  try {
    const raw = globalThis.localStorage.getItem(STORAGE_KEY) ?? globalThis.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e): e is TerminalSession =>
          typeof e === "object" &&
          e !== null &&
          typeof (e as TerminalSession).id === "string" &&
          typeof (e as TerminalSession).label === "string",
      )
      .slice(0, 20);
  } catch {
    return [];
  }
}

function writeStored(sessions: TerminalSession[]): void {
  if (!storageAvailable()) return;
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    // quota / private mode — persistence is best-effort
  }
}

/**
 * Manages the set of open interactive terminal sessions and persists their ids
 * across page reloads (localStorage) so reconnecting the UI can restore the
 * same backend pty handles instead of silently spawning fresh ones.
 *
 * Tabs are not made aware of backend exit — that's TerminalWindow's job (it
 * surfaces "exited (code)" in its header). The list here is purely UI-level
 * bookkeeping; closeTerminal() removes the id from the running set.
 */
export function useTerminalList() {
  const [terminals, setTerminals] = useState<TerminalSession[]>([]);
  const loadedRef = useRef(false);

  // Hydrate persisted ids once on mount.
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    const stored = readStored();
    if (stored.length > 0) setTerminals(stored);
  }, []);

  // Persist any change.
  useEffect(() => {
    if (!loadedRef.current) return;
    writeStored(terminals);
  }, [terminals]);

  const createTerminal = useCallback((label?: string): TerminalSession => {
    const session: TerminalSession = {
      id: makeId(),
      label: label?.trim() ? label.trim() : "",
      createdAt: Date.now(),
    };
    if (!session.label) session.label = defaultLabel(session.id);
    setTerminals((prev) => [...prev, session]);
    return session;
  }, []);

  const closeTerminal = useCallback((id: string) => {
    setTerminals((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearTerminals = useCallback(() => {
    setTerminals([]);
  }, []);

  return {
    terminals,
    /** Create a new terminal session and return it (so the caller can focus/select it). */
    createTerminal,
    /** Remove a terminal session id from the open set. */
    closeTerminal,
    /** Close all terminal sessions. */
    clearTerminals,
  };
}

export default useTerminalList;
