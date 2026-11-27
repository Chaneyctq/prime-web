import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
test("API key routes use Prime credential storage without ModelRuntime", async () => {
 const source = await readFile(new URL("../app/api/auth/api-key/[provider]/route.ts", import.meta.url), "utf8");
 assert.doesNotMatch(source, /ModelRuntime/);
 assert.match(source, /storeProviderCredential\(provider, \{ type: "api_key", key: apiKey\.trim\(\) \}\)/);
 assert.match(source, /refreshPrimeModels\(\)/);
});
