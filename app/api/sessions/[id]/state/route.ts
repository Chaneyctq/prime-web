import { NextResponse } from "next/server";
import { getPrimeState, findOrAttachSession } from "@/lib/prime-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    await findOrAttachSession(id);
    return NextResponse.json({ running: true, state: await getPrimeState(id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 404 });
  }
}
