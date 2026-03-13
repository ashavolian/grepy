import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/settings";
import { execSync } from "child_process";
import { existsSync, mkdirSync, rmSync } from "fs";
import { join } from "path";

const REPOS_DIR =
  process.env.GREPY_REPOS_DIR ||
  join(process.env.HOME || process.env.USERPROFILE || "~", ".grepy", "repos");

/**
 * Auto-migrate the legacy single-repo settings into the Repo table.
 * Called on GET so the first load populates the list.
 */
async function ensureLegacyRepoMigrated(): Promise<void> {
  const count = await prisma.repo.count();
  if (count > 0) return; // already have repos

  const repoPath = await getSetting("repo.path");
  if (!repoPath) return; // no repo configured at all

  const owner = (await getSetting("github.owner")) || "";
  const repoName = (await getSetting("github.repo")) || "";
  const baseBranch = (await getSetting("repo.baseBranch")) || "main";
  const fullName = owner && repoName ? `${owner}/${repoName}` : repoName || "default";
  const displayName = repoName || "default";

  const repo = await prisma.repo.create({
    data: {
      name: displayName,
      fullName,
      owner,
      repoName,
      localPath: repoPath,
      baseBranch,
    },
  });

  // Link all existing agents (that have no repoId) to this repo
  await prisma.agent.updateMany({
    where: { repoId: null },
    data: { repoId: repo.id },
  });
}

// GET: List all repos
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Auto-migrate legacy single-repo on first load
  await ensureLegacyRepoMigrated();

  const repos = await prisma.repo.findMany({
    orderBy: { updatedAt: "desc" },
  });

  return NextResponse.json({ repos });
}

// POST: Add a new repo (from GitHub or local path)
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();

    if (body.source === "local") {
      // Add a local repo by path
      const { repoPath, baseBranch } = body;

      if (!repoPath || !existsSync(repoPath)) {
        return NextResponse.json({ error: "Path does not exist" }, { status: 400 });
      }

      // Verify it's a git repo
      try {
        execSync("git rev-parse --git-dir", { cwd: repoPath, stdio: "pipe" });
      } catch {
        return NextResponse.json({ error: "Not a git repository" }, { status: 400 });
      }

      // Try to detect owner/repo from remote
      let owner = "";
      let repoName = "";
      try {
        const remote = execSync("git remote get-url origin", {
          cwd: repoPath,
          encoding: "utf-8",
          stdio: "pipe",
        }).trim();
        const match = remote.match(/[:/]([^/]+)\/([^/.]+)(?:\.git)?$/);
        if (match) {
          owner = match[1];
          repoName = match[2];
        }
      } catch {
        // No remote, that's fine
      }

      const branch = baseBranch || "main";
      const displayName = repoName || repoPath.split("/").pop() || "local-repo";
      const fullName = owner && repoName ? `${owner}/${repoName}` : displayName;

      const repo = await prisma.repo.create({
        data: {
          name: displayName,
          fullName,
          owner,
          repoName,
          localPath: repoPath,
          baseBranch: branch,
        },
      });

      return NextResponse.json({ repo }, { status: 201 });
    }

    // GitHub repo (clone)
    const { owner, repo: repoName, default_branch } = body;
    if (!owner || !repoName) {
      return NextResponse.json({ error: "Owner and repo are required" }, { status: 400 });
    }

    const baseBranch = default_branch || "main";

    // Check if we already have this repo
    const existing = await prisma.repo.findFirst({
      where: { owner, repoName },
    });
    if (existing) {
      return NextResponse.json({ repo: existing });
    }

    // Clone if needed
    if (!existsSync(REPOS_DIR)) {
      mkdirSync(REPOS_DIR, { recursive: true });
    }

    const clonePath = join(REPOS_DIR, owner, repoName);

    if (!existsSync(clonePath)) {
      const token = await getSetting("github.token");
      const cloneUrl = token
        ? `https://x-access-token:${token}@github.com/${owner}/${repoName}.git`
        : `https://github.com/${owner}/${repoName}.git`;

      mkdirSync(join(REPOS_DIR, owner), { recursive: true });
      execSync(`git clone "${cloneUrl}" "${clonePath}"`, {
        stdio: "pipe",
        timeout: 120000,
      });
    } else {
      try {
        execSync("git pull", { cwd: clonePath, stdio: "pipe", timeout: 30000 });
      } catch {
        // Pull might fail, that's ok
      }
    }

    // Detect actual branch from clone
    let detectedBranch = baseBranch;
    try {
      const b = execSync("git rev-parse --abbrev-ref HEAD", {
        cwd: clonePath,
        encoding: "utf-8",
        stdio: "pipe",
      }).trim();
      if (b) detectedBranch = b;
    } catch {
      // keep API-provided branch
    }

    const repo = await prisma.repo.create({
      data: {
        name: repoName,
        fullName: `${owner}/${repoName}`,
        owner,
        repoName,
        localPath: clonePath,
        baseBranch: detectedBranch,
      },
    });

    return NextResponse.json({ repo }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to add repo" },
      { status: 500 }
    );
  }
}

// DELETE: Remove a repo by id
export async function DELETE(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Repo id is required" }, { status: 400 });
    }

    const repo = await prisma.repo.findUnique({ where: { id } });
    if (!repo) {
      return NextResponse.json({ error: "Repo not found" }, { status: 404 });
    }

    // Check if any agents are using this repo
    const agentCount = await prisma.agent.count({ where: { repoId: id } });
    if (agentCount > 0) {
      return NextResponse.json(
        { error: `Cannot delete: ${agentCount} agent(s) are using this repo` },
        { status: 409 }
      );
    }

    // Remove the cloned directory if it's in the managed repos dir
    if (repo.localPath && repo.localPath.startsWith(REPOS_DIR) && existsSync(repo.localPath)) {
      try {
        rmSync(repo.localPath, { recursive: true, force: true });
      } catch {
        // Non-fatal — DB record will still be deleted
      }
    }

    await prisma.repo.delete({ where: { id } });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to delete repo" },
      { status: 500 }
    );
  }
}
