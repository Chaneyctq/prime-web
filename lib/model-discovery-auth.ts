import { getPrimeAuthStorage } from "./prime-models";
export interface ModelDiscoveryAuth { apiKey?: string; headers: Record<string, string>; }
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function resolve(value: string): string | undefined {
  if (value.startsWith("$")) return process.env[value.slice(1)];
  return value;
}
export async function resolveModelDiscoveryAuth(providerName: string, provider: Record<string, unknown>): Promise<ModelDiscoveryAuth> {
  const headers = record(provider.headers)
    ? Object.fromEntries(Object.entries(provider.headers).flatMap(([key, value]) => typeof value === "string" && resolve(value) !== undefined ? [[key, resolve(value)!]] : []))
    : {};
  const configured = typeof provider.apiKey === "string" ? resolve(provider.apiKey) : undefined;
  const apiKey = configured ?? await getPrimeAuthStorage().getApiKey(providerName, { includeFallback: false });
  return { ...(apiKey ? { apiKey } : {}), headers };
}
