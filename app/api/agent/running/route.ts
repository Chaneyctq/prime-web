import { NextResponse } from "next/server";
import { listDaemonSessions } from "@/lib/prime-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sessions = await listDaemonSessions(true);
    const runningSessionIds = sessions
      .filter((item) => item.isStreaming || item.isCompacting || item.isBashRunning || item.activity === "working")
      .map((item) => typeof item.activeSessionId === "string" ? item.activeSessionId : typeof item.id === "string" ? item.id : "")
      .filter(Boolean);
    return NextResponse.json({ runningSessionIds }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ runningSessionIds: [], error: String(error) }, { headers: { "Cache-Control": "no-store" } });
  }
}
