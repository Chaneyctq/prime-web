import { NextResponse } from "next/server";
import { findOrAttachSession, getPrimeState, sendPrimeCommand } from "@/lib/prime-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let type: string | undefined;
  try {
    const body = await req.json() as Record<string, unknown>;
    type = typeof body.type === "string" ? body.type : undefined;
    const data = await sendPrimeCommand(id, body);
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : String(error),
      ...(type === "prompt" ? { code: "prompt_rejected", accepted: false } : {}),
    }, { status: error instanceof Error && error.message === "Session not found" ? 404 : 500 });
  }
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const attachment = await findOrAttachSession(id);
    const state = await getPrimeState(id);
    return NextResponse.json({
      running: true,
      activeSessionId: attachment.activeSessionId,
      state: { ...state, isPromptRunning: state.isStreaming },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ running: false, error: error instanceof Error ? error.message : String(error) }, {
      status: error instanceof Error && error.message === "Session not found" ? 404 : 500,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
