import { NextResponse } from "next/server";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { applyPluginAction, loadPlugins, readScope, withLivePluginSnapshot } from "@/lib/plugins-service";
import { getPrimeResourceSnapshot, reloadPrimeAttachments } from "@/lib/prime-runtime";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import type { PluginAction, PluginScope } from "@/lib/api-types";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const cwd = searchParams.get("cwd");
  const sessionId = searchParams.get("sessionId");
  if (!cwd) return NextResponse.json({ error: "cwd required" }, { status: 400 });

  try {
    const allowedRoots = await getAllowedFileRoots();
    if (!isExistingFilePathAllowed(cwd, allowedRoots)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    const local = await loadPlugins(cwd);
    if (!sessionId) return NextResponse.json(local);
    const snapshot = await getPrimeResourceSnapshot(sessionId);
    return NextResponse.json(withLivePluginSnapshot(local, snapshot));
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}

// POST /api/plugins body: { action, source?, scope?, path?, cwd }
export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }

  try {
    const body = await req.json() as {
      action?: PluginAction;
      source?: string;
      scope?: PluginScope;
      path?: string;
      cwd?: string;
      sessionId?: string;
    };
    if (!body.cwd) return NextResponse.json({ error: "cwd required" }, { status: 400 });
    if (!body.action) return NextResponse.json({ error: "action required" }, { status: 400 });
    const allowedRoots = await getAllowedFileRoots();
    if (!isExistingFilePathAllowed(body.cwd, allowedRoots)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }

    const scope = readScope(body.scope);
    const next = await applyPluginAction({
      cwd: body.cwd,
      action: body.action,
      source: body.source,
      scope,
      path: body.path,
    });
    await reloadPrimeAttachments(body.cwd);
    if (body.sessionId) {
      const snapshot = await getPrimeResourceSnapshot(body.sessionId);
      return NextResponse.json(withLivePluginSnapshot(next, snapshot));
    }
    return NextResponse.json(next);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
