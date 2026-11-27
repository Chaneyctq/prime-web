import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { ModelRegistry } from "prime-agent";
import { getPrimeAuthStorage } from "@/lib/prime-models";
import { readModelsConfig } from "@/lib/models-config-store";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ ok: false, error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ ok: false, error: "Content-Type must be application/json" }, { status: 415 });
  const started = Date.now();
  let tempDir: string | undefined;
  try {
    const body = await req.json() as { providerName?: unknown; provider?: unknown; model?: unknown };
    const providerName = typeof body.providerName === "string" ? body.providerName.trim() : "";
    if (!providerName || !record(body.provider) || !record(body.model)) return NextResponse.json({ ok: false, error: "providerName, provider and model are required" }, { status: 400 });
    const modelId = typeof body.model.id === "string" ? body.model.id.trim() : "";
    if (!modelId) return NextResponse.json({ ok: false, error: "Model ID is required" }, { status: 400 });
    tempDir = mkdtempSync(join(tmpdir(), "prime-web-model-test-"));
    const modelsPath = join(tempDir, "models.json");
    const existing = readModelsConfig();
    const existingProvider = record(existing.providers) && record(existing.providers[providerName]) ? existing.providers[providerName] : {};
    const provider = { ...existingProvider, ...body.provider };
    delete provider.hasStoredApiKey;
    writeFileSync(modelsPath, JSON.stringify({ providers: { [providerName]: { ...provider, models: [{ ...body.model, id: modelId }] } } }, null, 2));
    const registry = ModelRegistry.create(getPrimeAuthStorage(), modelsPath);
    if (registry.getError()) throw new Error(registry.getError());
    const model = registry.find(providerName, modelId);
    if (!model) throw new Error("Prime ModelRegistry did not load this model");
    const auth = await registry.getApiKeyAndHeaders(model);
    if (!auth.ok) throw new Error(auth.error);
    return NextResponse.json({ ok: true, latencyMs: Date.now() - started, status: 200, responseText: "Prime ModelRegistry configuration and authentication resolved successfully." });
  } catch (error) {
    return NextResponse.json({ ok: false, latencyMs: Date.now() - started, error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  } finally { if (tempDir) rmSync(tempDir, { recursive: true, force: true }); }
}
