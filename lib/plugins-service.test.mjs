import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { withLivePluginSnapshot } = await jiti.import("./plugins-service.ts");

function counts() {
  return { extensions: 0, skills: 0, prompts: 0, themes: 0 };
}

test("live plugin snapshots retain disabled standalone extensions for the plugins UI", () => {
  const local = {
    packages: [],
    extensions: [
      {
        name: "enabled-extension",
        path: "/tmp/extensions/enabled.ts",
        relativePath: "extensions/enabled.ts",
        scope: "global",
        origin: "top-level",
        source: "global",
        enabled: true,
        loaded: true,
      },
      {
        name: "disabled-extension",
        path: "/tmp/extensions/disabled.ts",
        relativePath: "extensions/disabled.ts",
        scope: "global",
        origin: "top-level",
        source: "global",
        enabled: false,
        loaded: false,
      },
    ],
    totals: counts(),
    diagnostics: [],
    projectResourcesLoaded: true,
    source: "prime-local-preview",
  };
  const snapshot = {
    extensions: [{
      path: "/tmp/extensions/enabled.ts",
      sourceInfo: { source: "global", scope: "global", origin: "top-level", baseDir: "/tmp" },
    }, {
      // Prime Agent's built-in runtime factories use synthetic inline paths.
      // They are not configurable extension files and must not appear in this UI.
      path: "<inline:1>",
      sourceInfo: { source: "inline", scope: "global", origin: "top-level" },
    }],
    skills: [],
    prompts: [],
    themes: [],
    diagnostics: { extensions: [], skills: [], prompts: [], themes: [] },
  };

  const result = withLivePluginSnapshot(local, snapshot);
  assert.equal(result.extensions.length, 2);
  assert.deepEqual(
    result.extensions.map(({ name, enabled, loaded }) => ({ name, enabled, loaded })),
    [
      { name: "enabled-extension", enabled: true, loaded: true },
      { name: "disabled-extension", enabled: false, loaded: false },
    ],
  );
});
