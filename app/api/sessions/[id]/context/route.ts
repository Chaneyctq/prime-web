import { NextResponse } from "next/server";
import { findOrAttachSession } from "@/lib/prime-runtime";
import { normalizeToolCalls } from "@/lib/normalize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const connection = (await findOrAttachSession(id)).connection;
    const snapshot = await connection.getInitialSnapshot();
    const context = snapshot.sessionContext ?? await connection.getSessionContext();
    const tree = snapshot.sessionTree ?? await connection.getSessionTree();
    const collectPath = (nodes: typeof tree.tree, leafId: string | null): string[] | null => {
      for (const node of nodes) {
        if (node.entry.id === leafId) return [node.entry.type === "message" ? node.entry.id : ""];
        const tail = collectPath(node.children, leafId);
        if (tail) return [node.entry.type === "message" ? node.entry.id : "", ...tail];
      }
      return null;
    };
    return NextResponse.json({ context: {
      ...context,
      messages: context.messages.map((message) => normalizeToolCalls(message as never)),
      entryIds: (collectPath(tree.tree, tree.leafId) ?? []).filter(Boolean),
    } });
  } catch (error) { return NextResponse.json({ error: String(error) }, { status: 404 }); }
}
