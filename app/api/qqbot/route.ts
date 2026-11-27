import { NextResponse } from "next/server";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { qqBridgeStatus, startQQBridge } from "@/lib/qq-bridge";
import { findOrAttachSession } from "@/lib/prime-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CONFIG_DIR = join(homedir(), ".pi", "agent");
const CONFIG_PATH = join(CONFIG_DIR, "qq-web-bridge-config.json");
const MAX_LIST_ENTRIES = 200;

type QQSettings = {
  forwardDesktopMessages?: boolean;
  forwardToolCalls?: boolean;
  lastMessageOnly?: boolean;
};

type QQConfig = {
  appId?: string;
  appSecret?: string;
  autoConnect?: boolean;
  allowedUsers?: string[];
  allowedGroups?: string[];
  settings?: QQSettings;
  defaultSessionId?: string;
  defaultSessionPath?: string;
  [key: string]: unknown;
};

function readConfig(): QQConfig {
  if (!existsSync(CONFIG_PATH)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as QQConfig : {};
  } catch {
    throw new Error("QQ Bot configuration file contains invalid JSON");
  }
}

function cleanList(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${field} must be an array`);
  if (value.length > MAX_LIST_ENTRIES) throw new Error(`${field} may contain at most ${MAX_LIST_ENTRIES} entries`);
  const values = value.map((item) => {
    if (typeof item !== "string") throw new Error(`${field} must contain only strings`);
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 256) throw new Error(`${field} contains an invalid openid`);
    return trimmed;
  });
  return [...new Set(values)];
}

function toStatus(config: QQConfig) {
  const appId = typeof config.appId === "string" ? config.appId : "";
  const hasAppSecret = typeof config.appSecret === "string" && config.appSecret.length > 0;
  const allowedUsers = Array.isArray(config.allowedUsers) ? config.allowedUsers.filter((id): id is string => typeof id === "string") : [];
  const allowedGroups = Array.isArray(config.allowedGroups) ? config.allowedGroups.filter((id): id is string => typeof id === "string") : [];
  const settings = config.settings ?? {};
  return {
    configured: Boolean(appId && hasAppSecret),
    appId,
    hasAppSecret,
    autoConnect: config.autoConnect !== false,
    allowedUsers,
    allowedGroups,
    defaultSessionId: typeof config.defaultSessionId === "string" ? config.defaultSessionId : null,
    bridge: qqBridgeStatus(),
    settings: {
      forwardDesktopMessages: settings.forwardDesktopMessages === true,
      forwardToolCalls: settings.forwardToolCalls === true,
      lastMessageOnly: settings.lastMessageOnly === true,
    },
  };
}

function atomicWrite(config: QQConfig): void {
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const temporaryPath = `${CONFIG_PATH}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  renameSync(temporaryPath, CONFIG_PATH);
  try { chmodSync(CONFIG_PATH, 0o600); } catch { /* Best effort on platforms without POSIX modes. */ }
}

export async function GET() {
  try {
    const config = readConfig();
    if (typeof config.appId === "string" && typeof config.appSecret === "string") {
      startQQBridge({
        appId: config.appId,
        appSecret: config.appSecret,
        autoConnect: config.autoConnect === true,
        allowedUsers: Array.isArray(config.allowedUsers) ? config.allowedUsers.filter((id): id is string => typeof id === "string") : [],
        allowedGroups: Array.isArray(config.allowedGroups) ? config.allowedGroups.filter((id): id is string => typeof id === "string") : [],
        defaultSessionId: typeof config.defaultSessionId === "string" ? config.defaultSessionId : undefined,
        defaultSessionPath: typeof config.defaultSessionPath === "string" ? config.defaultSessionPath : undefined,
      });
    }
    return NextResponse.json(toStatus(config), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });

  try {
    const body = await req.json() as Record<string, unknown>;
    const existing = readConfig();
    const appId = typeof body.appId === "string" ? body.appId.trim() : "";
    const suppliedSecret = typeof body.appSecret === "string" ? body.appSecret.trim() : "";
    const appSecret = suppliedSecret || (typeof existing.appSecret === "string" ? existing.appSecret : "");
    if (!appId || appId.length > 256) throw new Error("A valid QQ App ID is required");
    if (!appSecret || appSecret.length > 1024) throw new Error("A valid QQ App Secret is required");

    const allowedUsers = cleanList(body.allowedUsers, "allowedUsers");
    const allowedGroups = cleanList(body.allowedGroups, "allowedGroups");
    if (allowedUsers.length === 0 && allowedGroups.length === 0) {
      throw new Error("Add at least one allowed user or group OpenID before enabling QQ Bot");
    }
    const rawSettings = body.settings && typeof body.settings === "object" && !Array.isArray(body.settings)
      ? body.settings as Record<string, unknown>
      : {};
    const forwardToolCalls = rawSettings.forwardToolCalls === true;
    const settings: QQSettings = {
      forwardDesktopMessages: rawSettings.forwardDesktopMessages === true,
      forwardToolCalls,
      // Upstream extension treats these as mutually exclusive; tool forwarding wins.
      lastMessageOnly: !forwardToolCalls && rawSettings.lastMessageOnly === true,
    };
    const requestedSessionId = typeof body.defaultSessionId === "string" ? body.defaultSessionId.trim() : "";
    const requestedSessionPath = typeof body.defaultSessionPath === "string" ? body.defaultSessionPath.trim() : "";
    // Store the disk session path when available: it preserves the session's cwd
    // even after the daemon has released its active runtime.
    const attachment = requestedSessionPath || requestedSessionId
      ? await findOrAttachSession(requestedSessionPath || requestedSessionId)
      : undefined;
    const defaultSessionId = attachment ? (await attachment.connection.getState()).sessionId : undefined;
    const config: QQConfig = {
      ...existing,
      appId,
      appSecret,
      autoConnect: body.autoConnect !== false,
      allowedUsers,
      allowedGroups,
      settings,
      defaultSessionId,
      defaultSessionPath: requestedSessionPath || undefined,
    };
    atomicWrite(config);
    startQQBridge({ appId, appSecret, autoConnect: config.autoConnect === true, allowedUsers, allowedGroups, defaultSessionId: config.defaultSessionId, defaultSessionPath: config.defaultSessionPath });
    return NextResponse.json(toStatus(config));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 400 });
  }
}
