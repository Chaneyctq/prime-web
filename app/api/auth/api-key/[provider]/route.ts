import { NextResponse } from "next/server";
import { invalidateModelsCache } from "@/lib/models-cache";
import { refreshPrimeModels } from "@/lib/prime-models";
import { removeStoredCredentialIfType, storeProviderCredential } from "@/lib/provider-credential-store";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ provider: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { provider } = await params;
  const registry = refreshPrimeModels();
  const status = registry.getProviderAuthStatus(provider);
  return NextResponse.json({ provider, displayName: registry.getProviderDisplayName(provider), configured: status.configured, source: status.source, models: registry.getAll().filter((model) => model.provider === provider).length, runtime: "prime-agent" });
}

export async function POST(req: Request, { params }: Params) {
  const { provider } = await params;
  try {
    const { apiKey } = await req.json() as { apiKey?: string };
    if (!apiKey?.trim()) return NextResponse.json({ error: "apiKey is required" }, { status: 400 });
    await storeProviderCredential(provider, { type: "api_key", key: apiKey.trim() });
    refreshPrimeModels(); invalidateModelsCache();
    return NextResponse.json({ success: true });
  } catch (error) { return NextResponse.json({ error: String(error) }, { status: 500 }); }
}

export async function DELETE(_req: Request, { params }: Params) {
  const { provider } = await params;
  try {
    const removal = await removeStoredCredentialIfType(provider, "api_key");
    if (removal.status === "type_mismatch") return NextResponse.json({ error: `${provider} is authenticated with OAuth, not an API key` }, { status: 409 });
    refreshPrimeModels(); invalidateModelsCache();
    return NextResponse.json({ success: true });
  } catch (error) { return NextResponse.json({ error: String(error) }, { status: 500 }); }
}
