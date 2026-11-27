import { findOrAttachSession, listDaemonSessions } from "@/lib/prime-runtime";
import { refreshPrimeModels } from "@/lib/prime-models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh"];
export async function GET(req: Request) {
  try {
    const cwd = new URL(req.url).searchParams.get("cwd") || process.cwd();
    const sessions = await listDaemonSessions(true);
    const summary = sessions.find((item) => item.cwd === cwd && typeof item.activeSessionId === "string")
      ?? sessions.find((item) => typeof item.activeSessionId === "string");
    let entries = refreshPrimeModels().getAvailable();
    let current: { provider: string; modelId: string } | null = null;
    if (summary && typeof summary.activeSessionId === "string") {
      const connection = (await findOrAttachSession(summary.activeSessionId)).connection;
      // The catalog contains every model Prime knows about, including providers
      // that have not been configured. The selector should only expose models
      // the active daemon can actually use.
      const [availableModels, state] = await Promise.all([connection.getAvailableModels(), connection.getState()]);
      entries = availableModels;
      current = state.model ? { provider: state.model.provider, modelId: state.model.id } : null;
    }
    const modelList = entries.map((model) => ({ id: model.id, name: model.name, provider: model.provider }));
    return Response.json({
      models: Object.fromEntries(modelList.map((model) => [`${model.provider}:${model.id}`, model.name])),
      modelList,
      defaultModel: current ?? (modelList[0] ? { provider: modelList[0].provider, modelId: modelList[0].id } : null),
      thinkingLevels: Object.fromEntries(entries.map((model) => [`${model.provider}:${model.id}`, model.reasoning ? LEVELS : ["off"]])),
      thinkingLevelMaps: Object.fromEntries(entries.filter((model) => model.thinkingLevelMap).map((model) => [`${model.provider}:${model.id}`, model.thinkingLevelMap])),
      thinkingLevelPins: {},
      source: "prime-agent",
    });
  } catch (error) {
    return Response.json({ models: {}, modelList: [], defaultModel: null, thinkingLevels: {}, modelError: error instanceof Error ? error.message : String(error), source: "prime-agent" });
  }
}
