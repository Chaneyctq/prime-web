import { NextResponse } from "next/server";
import { readModelsConfig, writeModelsConfig } from "@/lib/models-config-store";
import { reloadPrimeAttachments } from "@/lib/prime-runtime";
export const dynamic = "force-dynamic";
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function browserConfig(source: Record<string, unknown>): Record<string, unknown> {
  const result = structuredClone(source);
  if (!record(result.providers)) return result;
  for (const provider of Object.values(result.providers)) {
    if (!record(provider)) continue;
    if (provider.apiKey !== undefined) { provider.hasStoredApiKey = true; delete provider.apiKey; }
  }
  return result;
}
function preserveSecrets(incoming: Record<string, unknown>, current: Record<string, unknown>): Record<string, unknown> {
  const next = structuredClone(incoming);
  if (!record(next.providers) || !record(current.providers)) return next;
  for (const [id, provider] of Object.entries(next.providers)) {
    const before = current.providers[id];
    if (!record(provider) || !record(before)) continue;
    if (!("apiKey" in provider) && typeof before.apiKey === "string") provider.apiKey = before.apiKey;
    delete provider.hasStoredApiKey;
  }
  return next;
}
export async function GET() { return NextResponse.json(browserConfig(readModelsConfig())); }
export async function PUT(req: Request) {
 try {
  const body = await req.json() as Record<string, unknown>;
  writeModelsConfig(preserveSecrets(body, readModelsConfig()));
  await reloadPrimeAttachments();
  return NextResponse.json({ success: true });
 } catch (error) { return NextResponse.json({ error: String(error) }, { status: 500 }); }
}
