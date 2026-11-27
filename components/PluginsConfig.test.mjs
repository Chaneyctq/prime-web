import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const { normalizePluginSourceInput } = await jiti.import("./PluginsConfig.tsx");
const source = await readFile(new URL("./PluginsConfig.tsx", import.meta.url), "utf8");

test("plugin source input accepts copied Prime Agent and Pi install commands", () => {
  assert.equal(normalizePluginSourceInput("prime-agent package install npm:@acme/plugin@1.2.3"), "npm:@acme/plugin@1.2.3");
  assert.equal(normalizePluginSourceInput("$ pi install git:github.com/acme/plugin@main"), "git:github.com/acme/plugin@main");
  assert.equal(normalizePluginSourceInput("/tmp/my-extension-package"), "/tmp/my-extension-package");
});

test("plugins UI lists and toggles standalone extensions", () => {
  assert.match(source, /t\("i18n\.localExtensions"\)/);
  assert.match(source, /enable-extension/);
  assert.match(source, /disable-extension/);
  assert.match(source, /<ExtensionDetail/);
});
