import { NextResponse } from "next/server";
import { findOrAttachSession, sendPrimeCommand } from "@/lib/prime-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const connection = (await findOrAttachSession(id)).connection;
    const [snapshot, schedules, heartbeats, messageSafety] = await Promise.all([
      connection.getInitialSnapshot(),
      connection.listCronJobs({ includeInactive: true }).catch(() => []),
      connection.listHeartbeats().catch(() => []),
      connection.getAgentMessageStatus().catch(() => null),
    ]);
    return NextResponse.json({
      state: snapshot.state,
      goal: snapshot.state.goal,
      children: snapshot.children ?? [],
      autonomous: { active: snapshot.state.isStreaming, recap: snapshot.state.recap },
      schedules,
      heartbeats,
      messageSafety,
      parent: snapshot.parent,
      replay: snapshot.replay,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return NextResponse.json({ error: String(error) }, { status: 500 }); }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try { return NextResponse.json({ data: await sendPrimeCommand(id, await req.json()) }); }
  catch (error) { return NextResponse.json({ error: String(error) }, { status: 500 }); }
}
