import { NextResponse } from "next/server";
import { deletePrimeSession, findOrAttachSession } from "@/lib/prime-runtime";
import { normalizeToolCalls } from "@/lib/normalize";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const attachment = await findOrAttachSession(id);
    const snapshot = await attachment.connection.getInitialSnapshot();
    const state = snapshot.state;
    const context = snapshot.sessionContext ?? await attachment.connection.getSessionContext();
    const sessionTree = snapshot.sessionTree ?? await attachment.connection.getSessionTree();
    const messages = context.messages.map((message) => normalizeToolCalls(message as never));
    const pathToLeaf = (nodes: typeof sessionTree.tree, leafId: string | null): string[] | null => {
      for (const node of nodes) {
        if (node.entry.id === leafId) return [node.entry.type === "message" ? node.entry.id : ""];
        const childPath = pathToLeaf(node.children, leafId);
        if (childPath) return [node.entry.type === "message" ? node.entry.id : "", ...childPath];
      }
      return null;
    };
    const entryIds = (pathToLeaf(sessionTree.tree, sessionTree.leafId) ?? [])
      .filter(Boolean);
    const created = new Date().toISOString();
    return NextResponse.json({
      sessionId: attachment.activeSessionId,
      filePath: state.sessionFile ?? "",
      info: {
        path: state.sessionFile ?? "",
        id: attachment.activeSessionId,
        persistentSessionId: state.sessionId,
        cwd: state.cwd,
        name: state.sessionName,
        created,
        modified: created,
        messageCount: messages.length,
        firstMessage: "(Prime Agent session)",
        transient: !state.sessionFile,
      },
      leafId: sessionTree.leafId,
      tree: sessionTree.tree,
      context: {
        messages,
        entryIds: entryIds.slice(-messages.length),
        thinkingLevel: context.thinkingLevel,
        model: context.model,
      },
      totalActiveMs: 0,
      prime: { state, children: snapshot.children ?? [], parent: snapshot.parent, replay: snapshot.replay },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const { name } = await req.json() as { name?: string };
    if (typeof name !== "string") return NextResponse.json({ error: "name is required" }, { status: 400 });
    const attachment = await findOrAttachSession(id);
    await attachment.connection.setSessionName(name.trim());
    return NextResponse.json({ ok: true });
  } catch (error) { return NextResponse.json({ error: String(error) }, { status: 500 }); }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    await deletePrimeSession(id);
    return NextResponse.json({ ok: true });
  } catch (error) { return NextResponse.json({ error: String(error) }, { status: 500 }); }
}
