import { NextResponse } from "next/server";
import { findOrAttachSession } from "@/lib/prime-runtime";

export const runtime = "nodejs";
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
 const { id } = await params;
 try {
  const body = await req.json().catch(() => ({})) as { title?: string };
  const connection = (await findOrAttachSession(id)).connection;
  const context = await connection.getSessionContext();
  const firstUser = context.messages.find((message) => message.role === "user");
  const userText = typeof firstUser?.content === "string"
    ? firstUser.content
    : Array.isArray(firstUser?.content)
      ? firstUser.content.filter((part): part is { type: "text"; text: string } => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join(" ")
      : "";
  const title = (typeof body.title === "string" && body.title.trim() ? body.title.trim() : userText.trim() || "Prime Agent session").slice(0, 80);
  await connection.setSessionName(title);
  return NextResponse.json({ title, usage: null });
 } catch (error) { return NextResponse.json({ error: String(error) }, { status: 500 }); }
}
