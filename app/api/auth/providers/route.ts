import { refreshPrimeModels } from "@/lib/prime-models";
import { buildOAuthProviderList } from "@/lib/provider-listing";
import { collectProviderListingInputs } from "@/lib/provider-listing-runtime";

export const dynamic = "force-dynamic";

// Providers that declare an OAuth login method, including anthropic
// (Claude Pro/Max) — see lib/provider-listing.ts (#309).
export async function GET() {
  const registry = refreshPrimeModels();
  const providers = buildOAuthProviderList(await collectProviderListingInputs(registry));
  return Response.json({ providers });
}
