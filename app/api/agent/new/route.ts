import { NextResponse } from "next/server";
import { existsSync } from "node:fs";
import { createDaemonSession, findOrAttachSession, sendPrimeCommand } from "@/lib/prime-runtime";
import { allowFileRoot } from "@/lib/file-access";

export const runtime = "nodejs";

function readActiveSessionId(value: Record<string, unknown>): string | undefined {
  if (typeof value.activeSessionId === "string") return value.activeSessionId;
  if (typeof value.id === "string") return value.id;
  const state = value.state;
  return state && typeof state === "object" && typeof (state as Record<string, unknown>).activeSessionId === "string"
    ? (state as Record<string, unknown>).activeSessionId as string
    : undefined;
}

export async function POST(req: Request) {
  let commandType: string | undefined;
  try {
    const body = await req.json() as Record<string, unknown>;
    const cwd = typeof body.cwd === "string" ? body.cwd : "";
    commandType = typeof body.type === "string" ? body.type : undefined;
    if (!cwd || !existsSync(cwd)) {
      return NextResponse.json({ error: `Directory does not exist: ${cwd || "(empty)"}` }, { status: 400 });
    }
    const created = await createDaemonSession({
      cwd,
      provider: typeof body.provider === "string" ? body.provider : undefined,
      modelId: typeof body.modelId === "string" ? body.modelId : undefined,
      thinkingLevel: typeof body.thinkingLevel === "string" ? body.thinkingLevel : undefined,
      initialGoal: body.initialGoal && typeof body.initialGoal === "object" ? body.initialGoal as never : undefined,
      autonomous: body.autonomous && typeof body.autonomous === "object" ? body.autonomous as Record<string, unknown> : undefined,
      toolNames: Array.isArray(body.toolNames) ? body.toolNames.filter((name): name is string => typeof name === "string") : undefined,
    });
    const activeSessionId = readActiveSessionId(created);
    if (!activeSessionId) throw new Error("Prime Agent daemon did not return an active session id");
    const attachment = await findOrAttachSession(activeSessionId);
    const state = await attachment.connection.getState();
    allowFileRoot(cwd);
    let data: unknown = null;
    if (commandType !== "ensure_session") data = await sendPrimeCommand(activeSessionId, body);
    return NextResponse.json({
      success: true,
      sessionId: activeSessionId,
      persistentSessionId: state.sessionId,
      data,
      model: state.model ? { provider: state.model.provider, modelId: state.model.id } : null,
      thinkingLevel: state.thinkingLevel,
    });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : String(error),
      ...(commandType === "prompt" ? { code: "prompt_rejected", accepted: false } : {}),
    }, { status: 500 });
  }
}
