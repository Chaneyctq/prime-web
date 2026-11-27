import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { getAgentDir, type AuthCredential } from "prime-agent";
import lockfile from "proper-lockfile";
import type { ProviderCredentialType } from "@/lib/provider-listing";
const OPTIONS = { encoding: "utf8" as const, mode: 0o600 };
export type CredentialRemovalResult = { status: "removed" } | { status: "not_found" } | { status: "type_mismatch"; storedType: string };
function ensure(path: string) { mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); if (!existsSync(path)) writeFileSync(path, "{}", OPTIONS); chmodSync(path, 0o600); }
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
async function mutate<T>(path: string, fn: (data: Record<string, unknown>) => { result: T; changed: boolean }): Promise<T> {
 ensure(path);
 const release = await lockfile.lock(path, { retries: { retries: 10, factor: 2, minTimeout: 100, maxTimeout: 10_000 }, stale: 30_000 });
 try {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8")); if (!record(parsed)) throw new Error("Invalid Prime auth.json");
  const next = fn(parsed); if (next.changed) { writeFileSync(path, JSON.stringify(parsed, null, 2), OPTIONS); chmodSync(path, 0o600); }
  return next.result;
 } finally { await release(); }
}
export function storeProviderCredential(providerId: string, credential: AuthCredential, authPath = `${getAgentDir()}/auth.json`): Promise<void> {
 return mutate(authPath, (data) => { data[providerId] = credential; return { result: undefined, changed: true }; });
}
export function removeStoredCredentialIfType(providerId: string, expectedType: ProviderCredentialType, authPath = `${getAgentDir()}/auth.json`): Promise<CredentialRemovalResult> {
 return mutate<CredentialRemovalResult>(authPath, (data) => {
  if (!Object.hasOwn(data, providerId)) return { result: { status: "not_found" }, changed: false };
  const item = data[providerId]; const storedType = record(item) && typeof item.type === "string" ? item.type : "unknown";
  if (storedType !== expectedType) return { result: { status: "type_mismatch", storedType }, changed: false };
  delete data[providerId]; return { result: { status: "removed" }, changed: true };
 });
}
