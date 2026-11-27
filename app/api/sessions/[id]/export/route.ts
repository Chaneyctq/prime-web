import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { findOrAttachSession } from "@/lib/prime-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function disposition(name: string, inline: boolean): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  return `${inline ? "inline" : "attachment"}; filename="${safe}"`;
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const inline = new URL(req.url).searchParams.get("inline") === "1";
  // exportToHtml() runs inside the prime-agent daemon process, whose cwd can
  // differ from this route's cwd. A relative default path would write the file
  // in the daemon's cwd and be unreadable here, so always use an absolute temp
  // path with a unique name.
  const outputPath = join(tmpdir(), `prime-web-export-${randomUUID()}.html`);
  try {
    const connection = (await findOrAttachSession(id)).connection;
    await connection.exportToHtml(outputPath);
    const html = await readFile(outputPath, "utf8");
    const state = await connection.getState();
    const base = basename(state.sessionFile ?? state.sessionId, ".jsonl");
    return new Response(html, { headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": disposition(`prime-session-${base}.html`, inline),
      "Cache-Control": "no-cache",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    }});
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  } finally {
    await rm(outputPath, { force: true }).catch(() => {});
  }
}
