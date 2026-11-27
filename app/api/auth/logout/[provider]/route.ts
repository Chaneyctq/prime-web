import { invalidateModelsCache } from "@/lib/models-cache";
import { refreshPrimeModels } from "@/lib/prime-models";
import { removeStoredCredentialIfType } from "@/lib/provider-credential-store";
export const dynamic = "force-dynamic";
export async function POST(_req: Request, { params }: { params: Promise<{ provider: string }> }) {
 const { provider } = await params;
 const removal = await removeStoredCredentialIfType(provider, "oauth");
 if (removal.status === "type_mismatch") return Response.json({ error: `${provider} is authenticated with an API key, not OAuth` }, { status: 409 });
 refreshPrimeModels(); invalidateModelsCache();
 return Response.json({ ok: true });
}
