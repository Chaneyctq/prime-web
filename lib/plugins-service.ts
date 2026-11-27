import { existsSync, readFileSync, statSync } from "fs";
import { basename, dirname, extname, isAbsolute, join, relative } from "path";
import {
  DefaultPackageManager,
  getAgentDir,
  SettingsManager,
  type PackageSource,
  type ResolvedPaths,
  type ResolvedResource,
  type AgentConnectionResourceSnapshot,
} from "prime-agent";
import type {
  PluginAction,
  PluginDiagnostic,
  PluginExtensionInfo,
  PluginPackageInfo,
  PluginResourceCounts,
  PluginResourceInfo,
  PluginResourceKind,
  PluginScope,
  PluginsResponse,
} from "@/lib/api-types";
import { samePath } from "@/lib/paths";

/** Prime Agent project/global config directory name (`~/.prime/agent`, `<cwd>/.prime/agent`). */
export const PRIME_CONFIG_DIR = ".prime/agent";

export function createPrimePackageManager(cwd: string, agentDir = getAgentDir()) {
  const settingsManager = SettingsManager.create(cwd, agentDir);
  const packageManager = new DefaultPackageManager({ cwd, agentDir, settingsManager });
  return { agentDir, settingsManager, packageManager };
}

function emptyCounts(): PluginResourceCounts {
  return { extensions: 0, skills: 0, prompts: 0, themes: 0 };
}

function toPluginScope(scope: string): PluginScope {
  return scope === "project" ? "project" : "global";
}

function keyFor(source: string, scope: PluginScope): string {
  return `${scope}\0${source}`;
}

function toPosixPath(value: string): string {
  return value.replaceAll("\\", "/");
}

function getPackageSource(entry: PackageSource): string {
  return typeof entry === "string" ? entry : entry.source;
}

function isDisabledPackage(entry: PackageSource): boolean {
  if (typeof entry === "string") return false;
  return (
    Array.isArray(entry.extensions) && entry.extensions.length === 0 &&
    Array.isArray(entry.skills) && entry.skills.length === 0 &&
    Array.isArray(entry.prompts) && entry.prompts.length === 0 &&
    Array.isArray(entry.themes) && entry.themes.length === 0
  );
}

function getDisabledPackages(settingsManager: SettingsManager): Map<string, boolean> {
  const disabled = new Map<string, boolean>();
  for (const entry of settingsManager.getGlobalSettings().packages ?? []) {
    disabled.set(keyFor(getPackageSource(entry), "global"), isDisabledPackage(entry));
  }
  for (const entry of settingsManager.getProjectSettings().packages ?? []) {
    disabled.set(keyFor(getPackageSource(entry), "project"), isDisabledPackage(entry));
  }
  return disabled;
}

function setPackageDisabled(
  settingsManager: SettingsManager,
  source: string,
  scope: PluginScope,
  disabled: boolean,
): boolean {
  const current = scope === "project"
    ? settingsManager.getProjectSettings().packages ?? []
    : settingsManager.getGlobalSettings().packages ?? [];
  let changed = false;
  const next = current.map((entry): PackageSource => {
    if (getPackageSource(entry) !== source) return entry;
    changed = true;
    if (disabled) {
      return {
        ...(typeof entry === "string" ? { source: entry } : entry),
        extensions: [],
        skills: [],
        prompts: [],
        themes: [],
      };
    }
    return getPackageSource(entry);
  });
  if (!changed) return false;
  if (scope === "project") settingsManager.setProjectPackages(next);
  else settingsManager.setPackages(next);
  return true;
}

function addCount(counts: PluginResourceCounts, kind: keyof PluginResourceCounts): void {
  counts[kind] += 1;
}

function getResourceName(path: string, kind: PluginResourceKind): string {
  const file = basename(path);
  const ext = extname(file);
  if (kind === "skill" && file.toLowerCase() === "skill.md") return basename(dirname(path));
  if ((kind === "extension" || kind === "theme" || kind === "prompt") && ext) {
    if (kind === "extension" && /^index\.(ts|js)$/.test(file)) return basename(dirname(path));
    return file.slice(0, -ext.length);
  }
  return file;
}

function getRelativePath(resource: ResolvedResource): string {
  const baseDir = resource.metadata.baseDir;
  if (!baseDir) return resource.path;
  const rel = relative(baseDir, resource.path);
  return rel && !rel.startsWith("..") ? rel : resource.path;
}

function getConfiguredVersion(source: string): string | undefined {
  const npmSpec = source.startsWith("npm:") ? source.slice(4) : undefined;
  if (npmSpec) {
    const lastAt = npmSpec.lastIndexOf("@");
    const packageNameEnd = npmSpec.startsWith("@") ? npmSpec.indexOf("/", 1) : 0;
    if (lastAt > packageNameEnd) return npmSpec.slice(lastAt + 1) || undefined;
    return undefined;
  }

  if (source.startsWith("git:") || /^[a-z]+:\/\//.test(source)) {
    const lastAt = source.lastIndexOf("@");
    const lastSlash = source.lastIndexOf("/");
    const lastColon = source.lastIndexOf(":");
    if (lastAt > Math.max(lastSlash, lastColon)) return source.slice(lastAt + 1) || undefined;
  }
  return undefined;
}

function readPackageMetadata(installedPath?: string): { packageName?: string; version?: string } {
  if (!installedPath) return {};
  try {
    const stats = statSync(installedPath);
    const packageJsonPath = stats.isDirectory()
      ? join(installedPath, "package.json")
      : join(dirname(installedPath), "package.json");
    if (!existsSync(packageJsonPath)) return {};
    const parsed = JSON.parse(readFileSync(packageJsonPath, "utf8")) as {
      name?: unknown;
      version?: unknown;
    };
    return {
      packageName: typeof parsed.name === "string" ? parsed.name : undefined,
      version: typeof parsed.version === "string" ? parsed.version : undefined,
    };
  } catch {
    return {};
  }
}

function collectPackageResource(
  resource: ResolvedResource,
  kind: keyof PluginResourceCounts,
  countsByPackage: Map<string, PluginResourceCounts>,
  resourcesByPackage: Map<string, PluginResourceInfo[]>,
  totals: PluginResourceCounts,
): void {
  if (resource.metadata.origin !== "package") return;
  if (!resource.enabled) return;
  const source = resource.metadata.source;
  const scope = toPluginScope(resource.metadata.scope);
  const key = keyFor(source, scope);
  const counts = countsByPackage.get(key) ?? emptyCounts();
  addCount(counts, kind);
  addCount(totals, kind);
  countsByPackage.set(key, counts);
  const resources = resourcesByPackage.get(key) ?? [];
  const resourceKind = kind === "extensions"
    ? "extension"
    : kind === "skills"
      ? "skill"
      : kind === "prompts"
        ? "prompt"
        : "theme";
  resources.push({
    kind: resourceKind,
    name: getResourceName(resource.path, resourceKind),
    path: resource.path,
    relativePath: getRelativePath(resource),
    loaded: resource.enabled,
  });
  resourcesByPackage.set(key, resources);
}

function collectPackageResources(paths: ResolvedPaths): {
  countsByPackage: Map<string, PluginResourceCounts>;
  resourcesByPackage: Map<string, PluginResourceInfo[]>;
  totals: PluginResourceCounts;
} {
  const countsByPackage = new Map<string, PluginResourceCounts>();
  const resourcesByPackage = new Map<string, PluginResourceInfo[]>();
  const totals = emptyCounts();
  for (const resource of paths.extensions) collectPackageResource(resource, "extensions", countsByPackage, resourcesByPackage, totals);
  for (const resource of paths.skills) collectPackageResource(resource, "skills", countsByPackage, resourcesByPackage, totals);
  for (const resource of paths.prompts) collectPackageResource(resource, "prompts", countsByPackage, resourcesByPackage, totals);
  for (const resource of paths.themes) collectPackageResource(resource, "themes", countsByPackage, resourcesByPackage, totals);
  return { countsByPackage, resourcesByPackage, totals };
}

/** Runtime factory placeholders are built-in implementation details, not user-manageable plugins. */
function isInlineExtensionPath(path: string): boolean {
  return /^<inline:\d+>$/.test(path);
}

function collectTopLevelExtensions(paths: ResolvedPaths): PluginExtensionInfo[] {
  return paths.extensions
    .filter((resource) => resource.metadata.origin !== "package" && !isInlineExtensionPath(resource.path))
    .map((resource) => ({
      name: getResourceName(resource.path, "extension"),
      path: resource.path,
      relativePath: getRelativePath(resource),
      scope: toPluginScope(resource.metadata.scope),
      origin: "top-level" as const,
      source: resource.metadata.source,
      enabled: resource.enabled,
      loaded: resource.enabled,
    }));
}

function pushResolvedDiagnostics(paths: ResolvedPaths, diagnostics: PluginDiagnostic[]): void {
  for (const diagnostic of paths.diagnostics) {
    diagnostics.push({
      type: diagnostic.type === "error" ? "error" : "warning",
      message: diagnostic.message,
      path: diagnostic.path,
      source: diagnostic.collision?.winnerSource ?? diagnostic.collision?.loserSource,
    });
  }
}

function isOverridePattern(entry: string): boolean {
  return entry.startsWith("-") || entry.startsWith("+") || entry.startsWith("!");
}

function overrideTargetsPath(rawPattern: string, filePath: string, baseDir: string): boolean {
  const normalized = toPosixPath(rawPattern);
  const rel = toPosixPath(relative(baseDir, filePath));
  if (normalized === rel || normalized === toPosixPath(filePath)) return true;
  if (isAbsolute(rawPattern) && samePath(rawPattern, filePath)) return true;
  try {
    return samePath(join(baseDir, rawPattern), filePath);
  } catch {
    return false;
  }
}

function extensionOverridePath(filePath: string, baseDir: string): string {
  const rel = toPosixPath(relative(baseDir, filePath));
  if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return rel;
  return toPosixPath(filePath);
}

function setTopLevelExtensionEnabled(
  settingsManager: SettingsManager,
  cwd: string,
  agentDir: string,
  filePath: string,
  scope: PluginScope,
  enabled: boolean,
): void {
  const baseDir = scope === "project" ? join(cwd, PRIME_CONFIG_DIR) : agentDir;
  const current = scope === "project"
    ? [...(settingsManager.getProjectSettings().extensions ?? [])]
    : [...(settingsManager.getGlobalSettings().extensions ?? [])];
  const relSafe = extensionOverridePath(filePath, baseDir);
  const next = current.filter((entry) => {
    if (!isOverridePattern(entry)) return true;
    return !overrideTargetsPath(entry.slice(1), filePath, baseDir);
  });
  if (!enabled) next.push(`-${relSafe}`);
  if (scope === "project") settingsManager.setProjectExtensionPaths(next);
  else settingsManager.setExtensionPaths(next);
}

export function readScope(scope: unknown): PluginScope {
  return scope === "project" ? "project" : "global";
}

/** Strip `pi install` / `prime-agent package install` wrappers from a pasted source. */
export function normalizePluginSourceInput(value: string): string {
  const trimmed = value.trim();
  const primeMatch = trimmed.match(/^\$?\s*prime-agent\s+package\s+install\s+(\S+)\s*$/);
  if (primeMatch?.[1]) return primeMatch[1];
  const piMatch = trimmed.match(/^\$?\s*pi\s+install\s+(\S+)\s*$/);
  if (piMatch?.[1]) return piMatch[1];
  return trimmed;
}

export async function loadPlugins(cwd: string, agentDir = getAgentDir()): Promise<PluginsResponse> {
  const { settingsManager, packageManager } = createPrimePackageManager(cwd, agentDir);

  const diagnostics: PluginDiagnostic[] = [];
  let countsByPackage = new Map<string, PluginResourceCounts>();
  let resourcesByPackage = new Map<string, PluginResourceInfo[]>();
  let totals = emptyCounts();
  let extensions: PluginExtensionInfo[] = [];
  const disabledByPackage = getDisabledPackages(settingsManager);

  try {
    // Path listing only — do not import/execute extension factories.
    const resolved = await packageManager.resolve(async (source) => {
      diagnostics.push({
        type: "warning",
        source,
        message: "Package is configured but not installed yet.",
      });
      return "skip";
    });
    ({ countsByPackage, resourcesByPackage, totals } = collectPackageResources(resolved));
    extensions = collectTopLevelExtensions(resolved);
    pushResolvedDiagnostics(resolved, diagnostics);
  } catch (error) {
    diagnostics.push({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }


  for (const extension of extensions) {
    if (extension.enabled) addCount(totals, "extensions");
  }

  const packages = packageManager.listConfiguredPackages().flatMap((pkg) => {
    const scope = toPluginScope(pkg.scope);
    const key = keyFor(pkg.source, scope);
    const disabled = disabledByPackage.get(key) ?? false;
    const counts = countsByPackage.get(key) ?? emptyCounts();
    const resources = resourcesByPackage.get(key) ?? [];
    const resourceCount = counts.extensions + counts.skills + counts.prompts + counts.themes;
    const packageMetadata = readPackageMetadata(pkg.installedPath);
    if (!pkg.installedPath) {
      diagnostics.push({
        type: "warning",
        source: pkg.source,
        message: "Configured package path was not found.",
      });
    }
    return [{
      source: pkg.source,
      scope,
      filtered: pkg.filtered,
      disabled,
      installedPath: pkg.installedPath,
      packageName: packageMetadata.packageName,
      version: packageMetadata.version,
      configuredVersion: getConfiguredVersion(pkg.source),
      counts,
      resources,
      status: disabled ? "disabled" : resourceCount > 0 ? "loaded" : pkg.installedPath ? "installed" : "missing",
    } satisfies PluginPackageInfo];
  });

  return {
    packages,
    extensions,
    totals,
    diagnostics,
    projectResourcesLoaded: true,
    source: "prime-local-preview",
  };
}

export async function applyPluginAction(input: {
  cwd: string;
  action: PluginAction;
  source?: string;
  scope?: PluginScope;
  path?: string;
  agentDir?: string;
}): Promise<PluginsResponse> {
  const cwd = input.cwd;
  const agentDir = input.agentDir ?? getAgentDir();
  const scope = readScope(input.scope);

  const { settingsManager, packageManager } = createPrimePackageManager(cwd, agentDir);
  const source = input.source?.trim();
  const local = scope === "project";

  if (input.action === "install") {
    if (!source) throw new Error("source required");
    await packageManager.installAndPersist(normalizePluginSourceInput(source), { local });
    await settingsManager.flush();
  } else if (input.action === "remove") {
    if (!source) throw new Error("source required");
    await packageManager.removeAndPersist(source, { local });
    await settingsManager.flush();
  } else if (input.action === "update") {
    await packageManager.update(source);
    await settingsManager.flush();
  } else if (input.action === "disable") {
    if (!source) throw new Error("source required");
    setPackageDisabled(settingsManager, source, scope, true);
    await settingsManager.flush();
  } else if (input.action === "enable") {
    if (!source) throw new Error("source required");
    setPackageDisabled(settingsManager, source, scope, false);
    await settingsManager.flush();
  } else if (input.action === "disable-extension" || input.action === "enable-extension") {
    const filePath = input.path?.trim();
    if (!filePath) throw new Error("path required");
    const listed = await loadPlugins(cwd, agentDir);
    const match = listed.extensions.find((extension) => (
      extension.scope === scope && samePath(extension.path, filePath)
    )) ?? listed.extensions.find((extension) => samePath(extension.path, filePath));
    if (!match) throw new Error("Extension not found");
    setTopLevelExtensionEnabled(
      settingsManager,
      cwd,
      agentDir,
      match.path,
      match.scope,
      input.action === "enable-extension",
    );
    await settingsManager.flush();
  } else {
    throw new Error(`Unsupported action: ${input.action}`);
  }

  return loadPlugins(cwd, agentDir);
}


/** Overlay configured-package metadata with the resources the live Prime daemon loaded. */
export function withLivePluginSnapshot(
  local: PluginsResponse,
  snapshot: AgentConnectionResourceSnapshot,
): PluginsResponse {
  const resourcesByPackage = new Map<string, PluginResourceInfo[]>();
  const countsByPackage = new Map<string, PluginResourceCounts>();
  const totals = emptyCounts();
  const liveExtensions: PluginExtensionInfo[] = [];

  const add = (kind: PluginResourceKind, path: string, name: string, sourceInfo?: { source: string; scope: string; origin: string; baseDir?: string }) => {
    if (!sourceInfo || (kind === "extension" && isInlineExtensionPath(path))) return;
    const scope = toPluginScope(sourceInfo.scope);
    const relativePath = sourceInfo.baseDir ? relative(sourceInfo.baseDir, path) : path;
    if (sourceInfo.origin === "package") {
      const key = keyFor(sourceInfo.source, scope);
      const rows = resourcesByPackage.get(key) ?? [];
      rows.push({ kind, name, path, relativePath, loaded: true });
      resourcesByPackage.set(key, rows);
      const counts = countsByPackage.get(key) ?? emptyCounts();
      addCount(counts, `${kind}s` as keyof PluginResourceCounts);
      countsByPackage.set(key, counts);
      addCount(totals, `${kind}s` as keyof PluginResourceCounts);
    } else if (kind === "extension") {
      liveExtensions.push({ name, path, relativePath, scope, origin: "top-level", source: sourceInfo.source, enabled: true, loaded: true });
      addCount(totals, "extensions");
    }
  };

  for (const item of snapshot.extensions) add("extension", item.path, getResourceName(item.path, "extension"), item.sourceInfo);
  for (const item of snapshot.skills) add("skill", item.filePath, item.name, item.sourceInfo);
  for (const item of snapshot.prompts) add("prompt", item.filePath, item.name, item.sourceInfo);
  for (const item of snapshot.themes) {
    const path = item.sourcePath ?? item.sourceInfo?.path;
    if (path) add("theme", path, item.name ?? getResourceName(path, "theme"), item.sourceInfo);
  }

  const packages = local.packages.map((pkg) => {
    const key = keyFor(pkg.source, pkg.scope);
    const resources = resourcesByPackage.get(key) ?? [];
    const counts = countsByPackage.get(key) ?? emptyCounts();
    const loadedCount = Object.values(counts).reduce((sum, count) => sum + count, 0);
    return { ...pkg, resources, counts, status: pkg.disabled ? "disabled" as const : loadedCount > 0 ? "loaded" as const : pkg.installedPath ? "installed" as const : "missing" as const };
  });
  // Preserve the configured list so disabled local extensions remain visible.
  // The daemon snapshot contains only resources that were loaded in this session.
  const extensions: PluginExtensionInfo[] = local.extensions.map((extension) => ({
    ...extension,
    loaded: extension.enabled && liveExtensions.some((live) => (
      live.scope === extension.scope && samePath(live.path, extension.path)
    )),
  }));
  for (const liveExtension of liveExtensions) {
    if (!extensions.some((extension) => (
      extension.scope === liveExtension.scope && samePath(extension.path, liveExtension.path)
    ))) extensions.push(liveExtension);
  }

  const diagnostics = [
    ...local.diagnostics,
    ...[
    ...snapshot.diagnostics.extensions,
    ...snapshot.diagnostics.skills,
    ...snapshot.diagnostics.prompts,
    ...snapshot.diagnostics.themes,
    ].map((diagnostic) => ({ type: diagnostic.type === "error" ? "error" as const : "warning" as const, message: diagnostic.message, path: diagnostic.path })),
  ];

  return { ...local, packages, extensions, totals, diagnostics, projectResourcesLoaded: true, source: "prime-agent-session" };
}
