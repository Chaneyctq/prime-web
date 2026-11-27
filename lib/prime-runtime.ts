import {
  DaemonAgentConnection,
  DaemonClient,
  defaultDaemonSocketPath,
  type AgentConnection,
  type AgentConnectionEvent,
  type AgentConnectionState,
  type DaemonResponse,
} from "prime-agent";
import { spawn } from "node:child_process";
import { deleteRlmChildArtifactAtPath, deleteRlmChildArtifactBySessionId } from "@/lib/rlm-artifact";

/**
 * Server-only Prime Agent daemon adapter. The browser never receives the daemon
 * socket path, environment, credentials, or an AgentConnection instance.
 *
 * Next's development hot reload re-evaluates modules, so all process-wide
 * daemon and attachment ownership lives on globalThis.
 */
type Attachment = {
  activeSessionId: string;
  connection: AgentConnection;
  listeners: Set<(event: AgentConnectionEvent) => void>;
  unsubscribe: () => void;
  lastUsedAt: number;
};

type PrimeRuntimeGlobal = typeof globalThis & {
  __primeWebDaemonClient?: DaemonClient;
  __primeWebDaemonConnecting?: Promise<DaemonClient>;
  __primeWebAttachments?: Map<string, Attachment>;
};

const runtimeGlobal = globalThis as PrimeRuntimeGlobal;
const ATTACHMENT_IDLE_MS = 30 * 60_000;

function daemonError(response: DaemonResponse): Error {
  return new Error(response.success ? "Prime Agent daemon returned no data" : response.error);
}

async function spawnDaemon(): Promise<void> {
  const executable = process.env.PRIME_AGENT_BIN || "prime-agent";
  const child = spawn(executable, ["--mode", "daemon"], {
    cwd: process.cwd(),
    detached: true,
    stdio: "ignore",
    env: process.env,
  });
  child.unref();
  await new Promise((resolve) => setTimeout(resolve, 500));
}

export async function getDaemonClient(): Promise<DaemonClient> {
  const current = runtimeGlobal.__primeWebDaemonClient;
  if (current?.isConnected) return current;
  if (runtimeGlobal.__primeWebDaemonConnecting) return runtimeGlobal.__primeWebDaemonConnecting;

  const connecting = (async () => {
    const socketPath = process.env.PRIME_AGENT_DAEMON_SOCKET || defaultDaemonSocketPath();
    let client = new DaemonClient(socketPath);
    try {
      await client.connect(3_000);
    } catch {
      // A normal Prime Agent invocation owns daemon startup/recovery. We spawn
      // that public CLI instead of importing private supervisor internals.
      client.close();
      await spawnDaemon();
      client = new DaemonClient(socketPath);
      await client.connect(30_000);
    }
    await client.waitForHello(5_000);
    client.enableRequestRecovery();
    runtimeGlobal.__primeWebDaemonClient = client;
    return client;
  })().finally(() => {
    runtimeGlobal.__primeWebDaemonConnecting = undefined;
  });

  runtimeGlobal.__primeWebDaemonConnecting = connecting;
  return connecting;
}

async function rawRequest(command: Record<string, unknown>, timeoutMs = 30_000): Promise<unknown> {
  const client = await getDaemonClient();
  const response = await client.request(command as never, timeoutMs);
  if (!response.success) throw daemonError(response);
  return response.data;
}

export async function listDaemonSessions(all = true): Promise<Record<string, unknown>[]> {
  const data = await rawRequest({ type: "list", all }) as { sessions?: Record<string, unknown>[] } | undefined;
  return data?.sessions ?? [];
}

export async function listSavedSessions(cwd?: string): Promise<Record<string, unknown>[]> {
  // list_saved_sessions needs either an attached id or a cwd. The daemon owns
  // scanning/normalizing Prime Agent's session files.
  const data = await rawRequest({
    type: "list_saved_sessions",
    cwd: cwd || process.cwd(),
    scope: "all",
  }, 60_000) as { sessions?: Record<string, unknown>[] } | undefined;
  return data?.sessions ?? [];
}

export async function createDaemonSession(options: {
  cwd: string;
  name?: string;
  provider?: string;
  modelId?: string;
  thinkingLevel?: string;
  initialGoal?: { objective: string; tokenBudget?: number };
  autonomous?: Record<string, unknown>;
  toolNames?: string[];
}): Promise<Record<string, unknown>> {
  const config: Record<string, unknown> = { cwd: options.cwd };
  if (options.provider && options.modelId) {
    config.provider = options.provider;
    config.model = options.modelId;
  }
  if (options.thinkingLevel) config.thinkingLevel = options.thinkingLevel;
  if (options.initialGoal) config.initialGoal = options.initialGoal;
  if (options.autonomous) config.autonomous = options.autonomous;
  if (options.toolNames) {
    // Prime's executable surface is consolidated behind IPython. An empty
    // selection is an explicit no-tools session; every enabled pi-web preset
    // maps to Prime's default IPython tool.
    config.tools = options.toolNames.length === 0 ? [] : ["ipython"];
    config.noTools = options.toolNames.length === 0;
  }
  return (await rawRequest({
    type: "create",
    name: options.name,
    config,
    lifecycle: "resident",
  }, 60_000) ?? {}) as Record<string, unknown>;
}

function attachmentStore(): Map<string, Attachment> {
  runtimeGlobal.__primeWebAttachments ??= new Map();
  return runtimeGlobal.__primeWebAttachments;
}

export async function getAttachment(activeSessionId: string): Promise<Attachment> {
  const store = attachmentStore();
  const cached = store.get(activeSessionId);
  if (cached) {
    cached.lastUsedAt = Date.now();
    return cached;
  }

  const client = await getDaemonClient();
  const connection = await DaemonAgentConnection.attach(client, activeSessionId, {
    closeClientOnDispose: false,
    supportsExtensionUi: true,
  });
  const attachment: Attachment = {
    activeSessionId,
    connection,
    listeners: new Set(),
    unsubscribe: () => {},
    lastUsedAt: Date.now(),
  };
  attachment.unsubscribe = connection.subscribe((event) => {
    attachment.lastUsedAt = Date.now();
    for (const listener of attachment.listeners) listener(event);
  });
  store.set(activeSessionId, attachment);
  return attachment;
}

export async function findOrAttachSession(id: string): Promise<Attachment> {
  const existing = attachmentStore().get(id);
  if (existing) return existing;
  const sessions = await listDaemonSessions(true);
  const summary = sessions.find((item) => item.activeSessionId === id || item.id === id || item.sessionId === id);
  let activeSessionId = typeof summary?.activeSessionId === "string" ? summary.activeSessionId : undefined;
  if (!activeSessionId) {
    const saved = await listSavedSessions();
    const match = saved.find((item) => item.id === id || item.path === id);
    if (!match || typeof match.path !== "string") throw new Error("Session not found");
    const created = await rawRequest({ type: "create", sessionPath: match.path, lifecycle: "resident" }, 60_000) as Record<string, unknown>;
    activeSessionId = typeof created?.activeSessionId === "string"
      ? created.activeSessionId
      : typeof created?.id === "string" ? created.id : undefined;
  }
  if (!activeSessionId) throw new Error("Prime Agent daemon did not return an active session id");
  return getAttachment(activeSessionId);
}

export async function getPrimeSnapshot(id: string): Promise<Awaited<ReturnType<AgentConnection["getInitialSnapshot"]>>> {
  return (await findOrAttachSession(id)).connection.getInitialSnapshot();
}

export async function getPrimeState(id: string): Promise<AgentConnectionState> {
  return (await findOrAttachSession(id)).connection.getState();
}

export async function getPrimeResourceSnapshot(id: string) {
  return (await findOrAttachSession(id)).connection.getResourceSnapshot();
}

/** Release the client-side attachment after its daemon runtime has stopped. */
async function releaseAttachment(attachment: Attachment): Promise<void> {
  const store = attachmentStore();
  for (const [key, candidate] of store) {
    if (candidate === attachment) store.delete(key);
  }
  attachment.unsubscribe();
  attachment.listeners.clear();
  await attachment.connection.dispose().catch(() => undefined);
}

/** Close an active daemon runtime, then remove its persisted conversation. */
export async function deletePrimeSession(id: string): Promise<void> {
  let attachment: Attachment;
  try {
    attachment = await findOrAttachSession(id);
  } catch (error) {
    // Stale RLM child artifacts can appear in an older daemon's list even
    // though they cannot be re-attached as normal saved sessions. Delete only
    // an artifact whose durable session id matches the requested row.
    if (await deleteRlmChildArtifactBySessionId(id)) return;
    throw error;
  }

  const state = await attachment.connection.getState();
  const sessionFile = state.sessionFile;
  if (!sessionFile) throw new Error("Session has no persistent file");

  // Prime intentionally rejects deleting a file while any daemon runtime owns
  // it. Web sessions are resident, so deleting must first stop that runtime.
  await rawRequest({ type: "kill", activeSessionId: attachment.activeSessionId }, 60_000);
  await releaseAttachment(attachment);

  // RLM child files are parent-owned artifacts, not catalog sessions. The
  // daemon's delete_saved_session rejects them; remove their constrained
  // artifact bundle and registry entries instead.
  if (await deleteRlmChildArtifactAtPath(sessionFile)) return;

  // Do not pass the now-closed active id: deletion is intentionally performed
  // against the durable session catalog after runtime ownership is released.
  await rawRequest({ type: "delete_saved_session", sessionPath: sessionFile }, 60_000);
}

export async function subscribePrimeEvents(
  id: string,
  listener: (event: AgentConnectionEvent) => void,
): Promise<() => void> {
  const attachment = await findOrAttachSession(id);
  attachment.listeners.add(listener);
  return () => attachment.listeners.delete(listener);
}

export async function sendPrimeCommand(id: string, command: Record<string, unknown>): Promise<unknown> {
  const attachment = await findOrAttachSession(id);
  const connection = attachment.connection;
  const type = command.type;
  switch (type) {
    case "get_state": {
      const state = await connection.getState();
      const [queue, systemPrompt] = await Promise.all([
        connection.getQueue().catch(() => ({ steering: [], followUp: [] })),
        connection.getSystemPrompt().catch(() => ""),
      ]);
      return { ...state, isPromptRunning: state.isStreaming, queuedMessages: queue, systemPrompt };
    }
    case "get_commands": return { commands: await connection.getCommands() };
    case "get_tools": {
      const state = await connection.getState();
      const names = state.activeToolNames;
      if (names.length === 0) return [];
      // pi-web's preset selector predates Prime's consolidated IPython tool.
      // Report its default compatibility set while retaining Prime-only names.
      const compatible = names.includes("ipython")
        ? [...new Set(["read", "bash", "edit", "write", ...names])]
        : names;
      return compatible.map((name) => ({ name, description: "", active: true }));
    }
    case "set_tools": {
      // Prime runtime tool policy is fixed when the daemon session is created.
      // Keep the live policy authoritative instead of pretending to mutate it.
      const state = await connection.getState();
      return { supported: false, activeToolNames: state.activeToolNames };
    }
    case "get_session_stats": return connection.getSessionStats();
    case "get_last_assistant_text": return { text: await connection.getLastAssistantText() };
    case "prompt": return connection.prompt(String(command.message ?? ""), {
      images: command.images as never,
      // The UI can become idle on agent_end while Prime still has extension,
      // autonomous, or agent-message work queued. Supplying followUp makes a
      // normal send atomic in both states: it starts immediately when truly
      // idle, or joins the existing queue instead of being rejected.
      streamingBehavior: command.streamingBehavior === "steer" ? "steer" : "followUp",
      queueIfBusy: true,
      source: "interactive",
    });
    case "steer": return connection.steer(String(command.message ?? ""), command.images as never);
    case "follow_up": return connection.followUp(String(command.message ?? ""), command.images as never);
    case "abort": return connection.abort();
    case "bash": return connection.executeBash(String(command.command ?? ""), { excludeFromContext: Boolean(command.excludeFromContext) });
    case "abort_bash": return connection.abortBash();
    case "set_model": return connection.setModel(String(command.provider), String(command.modelId));
    case "set_thinking_level": return connection.setThinkingLevel(command.level as never);
    case "clear_queue": return connection.clearQueue();
    case "compact": return connection.compact(typeof command.customInstructions === "string" ? command.customInstructions : undefined);
    case "abort_compaction": return connection.abortCompaction();
    case "reload": return connection.reload();
    case "set_session_name": return connection.setSessionName(String(command.name ?? ""));
    case "fork": {
      const result = await connection.fork(String(command.entryId), { position: "at" });
      const state = await connection.getState();
      const newSessionId = state.activeSessionId;
      if (newSessionId && newSessionId !== id) {
        // fork reattaches this connection in place. Move registry ownership so
        // the old id can be cleanly reattached rather than aliasing the fork.
        attachmentStore().delete(id);
        attachment.activeSessionId = newSessionId;
        attachmentStore().set(newSessionId, attachment);
      }
      return { ...result, newSessionId };
    }
    case "navigate_tree": return connection.navigateTree(String(command.targetId));
    case "extension_ui_response": return connection.respondToExtensionUiRequest(String(command.id), command as never);
    case "list_cron_jobs": return connection.listCronJobs({ includeInactive: true });
    case "add_cron_job": return connection.addCronJob(String(command.schedule), String(command.prompt));
    case "cancel_cron_job": return connection.cancelCronJob(String(command.jobId));
    case "list_heartbeats": return connection.listHeartbeats();
    case "set_heartbeat": return connection.setHeartbeat(String(command.schedule), String(command.prompt), command.deliveryMode as never);
    case "send_agent_message": return connection.sendAgentMessage(String(command.targetActiveSessionId), String(command.message));
    case "pause_agent_messages": return connection.pauseAgentMessages();
    case "resume_agent_messages": return connection.resumeAgentMessages();
    case "clear_agent_messages": return connection.clearAgentMessages();
    case "cancel_rlm_child": return connection.cancelRlmChild(String(command.childId));
    default: throw new Error(`Unsupported Prime Agent command: ${String(type)}`);
  }
}

export function activeAttachmentIds(): string[] {
  return [...attachmentStore().keys()];
}

export async function reloadPrimeAttachments(cwd?: string): Promise<void> {
  const attachments = [...attachmentStore().values()];
  await Promise.all(attachments.map(async (item) => {
    if (cwd && (await item.connection.getState()).cwd !== cwd) return;
    await item.connection.reload().catch(() => {});
  }));
}

setInterval(() => {
  const now = Date.now();
  for (const [id, attachment] of attachmentStore()) {
    if (attachment.listeners.size || now - attachment.lastUsedAt < ATTACHMENT_IDLE_MS) continue;
    attachment.unsubscribe();
    void attachment.connection.dispose();
    attachmentStore().delete(id);
  }
}, 60_000).unref?.();
