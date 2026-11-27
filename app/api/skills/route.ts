import { NextResponse } from "next/server";
import { existsSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import path from "path";
import { getAgentDir, parseFrontmatter } from "prime-agent";
import { loadSkillsWithInstallInfo } from "@/lib/skills-service";
import { getAllowedFileRoots, isExistingFilePathAllowed } from "@/lib/file-access";
import { getPrimeResourceSnapshot, reloadPrimeAttachments } from "@/lib/prime-runtime";

export const dynamic = "force-dynamic";

// GET /api/skills?cwd=<path>
// Uses Prime Agent DefaultResourceLoader so bundled Markdown/Python skills,
// ~/.agents skills, settings paths, and project .agents/skills match the daemon.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const cwd = searchParams.get("cwd");
  const sessionId = searchParams.get("sessionId");
  if (!cwd) return NextResponse.json({ error: "cwd required" }, { status: 400 });

  try {
    const allowedRoots = await getAllowedFileRoots();
    if (!isExistingFilePathAllowed(cwd, allowedRoots)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    const local = await loadSkillsWithInstallInfo(cwd);
    if (!sessionId) return NextResponse.json({ ...local, source: "prime-local-preview" });
    const snapshot = await getPrimeResourceSnapshot(sessionId);
    const byPath = new Map(local.skills.map((skill) => [skill.filePath, skill]));
    const skills = snapshot.skills.map((skill) => {
      const enriched = byPath.get(skill.filePath)
        ?? local.skills.find((item) => item.name === skill.name && item.sourceInfo?.source === skill.sourceInfo?.source);
      return {
        ...(enriched ?? {}),
        ...skill,
        sourceInfo: skill.sourceInfo ?? enriched?.sourceInfo ?? {},
        canToggle: skill.sourceInfo?.source !== "builtin",
        python: enriched?.kind === "python" && enriched.python
          ? { ...enriched.python, packagePath: path.dirname(skill.filePath), pyprojectPath: path.join(path.dirname(skill.filePath), "pyproject.toml") }
          : enriched?.python,
        artifact: skill.artifact,
      };
    });
    return NextResponse.json({ skills, diagnostics: snapshot.diagnostics.skills, projectResourcesLoaded: true, source: "prime-agent-session" });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

// PATCH /api/skills — toggle disable-model-invocation on a SKILL.md file
export async function PATCH(req: Request) {
  try {
    const body = await req.json() as { filePath: string; disableModelInvocation: boolean };
    const { filePath, disableModelInvocation } = body;
    if (!filePath) return NextResponse.json({ error: "filePath required" }, { status: 400 });
    if (!existsSync(filePath)) return NextResponse.json({ error: "file not found" }, { status: 404 });
    if (filePath.includes(`${path.sep}node_modules${path.sep}prime-agent${path.sep}dist${path.sep}skills${path.sep}`)) {
      return NextResponse.json({ error: "Prime Agent bundled skills are read-only" }, { status: 403 });
    }
    const allowedRoots = new Set(await getAllowedFileRoots());
    allowedRoots.add(getAgentDir());
    // Globally installed skills live in ~/.agents/skills and are symlinked into
    // the agent's skills dir; isExistingFilePathAllowed resolves the symlink, so
    // the real target sits outside getAgentDir(). Allow the global skills root
    // too (the SDK always treats ~/.agents/skills as trusted).
    const globalSkillsDir = path.join(homedir(), ".agents", "skills");
    if (existsSync(globalSkillsDir)) allowedRoots.add(globalSkillsDir);
    if (!isExistingFilePathAllowed(filePath, allowedRoots)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }

    const content = readFileSync(filePath, "utf8");
    const key = "disable-model-invocation";

    // Use parseFrontmatter to check current value, then do a surgical line edit
    // to preserve the original YAML formatting of all other fields.
    const { frontmatter } = parseFrontmatter<Record<string, unknown>>(content);
    const alreadySet = Boolean(frontmatter[key]);

    let updated = content;
    if (disableModelInvocation && !alreadySet) {
      // Add key after the opening --- line
      updated = content.replace(/^---\r?\n/, `---\n${key}: true\n`);
      // If no frontmatter exists, create one
      if (updated === content) updated = `---\n${key}: true\n---\n${content}`;
    } else if (!disableModelInvocation && alreadySet) {
      // Remove the key line entirely
      updated = content.replace(new RegExp(`^${key}\\s*:.*\\r?\\n`, "m"), "");
    }

    writeFileSync(filePath, updated, "utf8");
    await reloadPrimeAttachments();
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
