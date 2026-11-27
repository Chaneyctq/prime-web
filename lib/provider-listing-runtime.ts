import type { ModelRegistry } from "prime-agent";
import type { ProviderCredentialType, ProviderListingInput } from "@/lib/provider-listing";

export async function collectProviderListingInputs(registry: ModelRegistry): Promise<ProviderListingInput[]> {
  const models = registry.getAll();
  const auth = registry.authStorage;
  const oauth = new Map(auth.getOAuthProviders().map((provider) => [provider.id, provider]));
  const ids = new Set([...models.map((model) => model.provider), ...auth.list(), ...oauth.keys()]);
  return [...ids].sort().map((id) => {
    const credential = auth.get(id);
    const oauthProvider = oauth.get(id);
    const modelCount = models.filter((model) => model.provider === id).length;
    const credentialType = credential?.type as ProviderCredentialType | undefined;
    return {
      id,
      name: registry.getProviderDisplayName(id),
      hasApiKeyLogin: modelCount > 0 || credentialType === "api_key",
      hasOAuth: Boolean(oauthProvider),
      ...(oauthProvider?.name ? { oauthName: oauthProvider.name } : {}),
      status: registry.getProviderAuthStatus(id),
      ...(credentialType ? { credentialType } : {}),
      modelCount,
    };
  });
}
