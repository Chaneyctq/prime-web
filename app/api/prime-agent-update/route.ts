import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getAgentDir } from "prime-agent";

export const dynamic = "force-dynamic";
const exec = promisify(execFile);
const repo = "PrimeIntellect-ai/prime-agent";
async function installedVersion() {
  const pkg = JSON.parse(await readFile(join(process.cwd(), "package.json"), "utf8")) as { dependencies?: Record<string, unknown> };
  const spec = typeof pkg.dependencies?.["prime-agent"] === "string" ? pkg.dependencies["prime-agent"] as string : "";
  return spec.match(/prime-agent-(\d+\.\d+\.\d+)\.tgz$/)?.[1] ?? "0.0.0";
}
function isNewerStableVersion(candidate: string, current: string): boolean {
  const next = candidate.split(".").map(Number);
  const prev = current.split(".").map(Number);
  return next.some((value, index) => value > prev[index] && next.slice(0, index).every((part, i) => part === prev[i]));
}

async function latest() {
  const r = await fetch(`https://github.com/${repo}/releases/latest`, {
    cache: "no-store",
    redirect: "follow",
    headers: { Accept: "text/html" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`GitHub returned HTTP ${r.status}`);
  const match = new URL(r.url).pathname.match(/\/releases\/tag\/v?([^/]+)$/);
  const version = match?.[1] ?? "";
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Could not determine the latest Prime Agent version");
  const base = `https://github.com/${repo}/releases/download/v${version}`;
  const asset = { name: `prime-agent-${version}.tgz`, browser_download_url: `${base}/prime-agent-${version}.tgz` };
  const sums = { name: "SHA256SUMS", browser_download_url: `${base}/SHA256SUMS` };
  return { version, url: `https://github.com/${repo}/releases/tag/v${version}`, asset, sums };
}

export async function GET() {
  try { const r = await latest(); const currentVersion = await installedVersion(); return NextResponse.json({ currentVersion, latestVersion: r.version, updateAvailable: isNewerStableVersion(r.version, currentVersion), releaseUrl: r.url }); }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }); }
}

export async function POST() {
  let dir = "";
  try {
    const r = await latest();
    const currentVersion = await installedVersion();
    if (!isNewerStableVersion(r.version, currentVersion)) return NextResponse.json({ currentVersion, latestVersion: r.version, updateAvailable: false, updated: false });
    dir = await mkdtemp(join(getAgentDir(), "prime-agent-update-"));
    const [pkgRes, sumsRes] = await Promise.all([fetch(r.asset.browser_download_url, { signal: AbortSignal.timeout(120_000) }), fetch(r.sums.browser_download_url, { signal: AbortSignal.timeout(20_000) })]);
    if (!pkgRes.ok || !sumsRes.ok) throw new Error("Failed to download release assets");
    const bytes = Buffer.from(await pkgRes.arrayBuffer());
    const sums = await sumsRes.text();
    const expected = sums.split(/\r?\n/).find((line) => line.includes(r.asset.name))?.trim().split(/\s+/)[0];
    const actual = createHash("sha256").update(bytes).digest("hex");
    if (!expected || expected !== actual) throw new Error("SHA-256 verification failed");
    const target = join(process.cwd(), "vendor", `prime-agent-${r.version}.tgz`);
    await writeFile(join(dir, "package.tgz"), bytes, { mode: 0o600 });
    await rename(join(dir, "package.tgz"), target);
    const packagePath = join(process.cwd(), "package.json");
    const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
    packageJson.dependencies["prime-agent"] = `file:vendor/prime-agent-${r.version}.tgz`;
    await writeFile(packagePath, JSON.stringify(packageJson, null, 2) + "\n");
    await exec("npm", ["install"], { cwd: process.cwd(), timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
    return NextResponse.json({ currentVersion, latestVersion: r.version, updateAvailable: false, updated: true, restartRequired: true, releaseUrl: r.url });
  } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
  finally { if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
