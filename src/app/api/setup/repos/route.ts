import { NextResponse } from "next/server";
import { getSetting, setSetting } from "@/lib/settings";
import { execSync } from "child_process";
import { existsSync, mkdirSync } from "fs";
import { join } from "path";

const REPOS_DIR =
  process.env.GREPY_REPOS_DIR ||
  join(process.env.HOME || process.env.USERPROFILE || "~", ".grepy", "repos");

async function githubFetch(path: string) {
  const token = await getSetting("github.token");
  if (!token) throw new Error("GitHub not connected");

  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github.v3+json",
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API error ${res.status}: ${body}`);
  }

  return res.json();
}

// GET: List the user's repos
export async function GET() {
  try {
    const repos = await githubFetch(
      "/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member"
    );

    const list = repos.map((r: any) => ({
      full_name: r.full_name,
      name: r.name,
      owner: r.owner.login,
      description: r.description || "",
      default_branch: r.default_branch,
      private: r.private,
      updated_at: r.updated_at,
    }));

    return NextResponse.json({ repos: list });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to fetch repos", repos: [] },
      { status: 500 }
    );
  }
}

// POST: Select an existing repo (clone it) or create a new one
export async function POST(req: Request) {
  try {
    const body = await req.json();

    let owner: string;
    let repoName: string;
    let defaultBranch: string;

    if (body.action === "create") {
      // Create a new repo
      const token = await getSetting("github.token");
      if (!token) throw new Error("GitHub not connected");

      const res = await fetch("https://api.github.com/user/repos", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github.v3+json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: body.name,
          private: body.private ?? true,
          auto_init: true,
        }),
      });

      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`Failed to create repo: ${errBody}`);
      }

      const created = await res.json();
      owner = created.owner.login;
      repoName = created.name;
      defaultBranch = created.default_branch || "main";
    } else {
      // Select existing repo
      owner = body.owner;
      repoName = body.repo;
      defaultBranch = body.default_branch || "main";
    }

    // Clone the repo
    if (!existsSync(REPOS_DIR)) {
      mkdirSync(REPOS_DIR, { recursive: true });
    }

    const clonePath = join(REPOS_DIR, owner, repoName);

    if (!existsSync(clonePath)) {
      const token = await getSetting("github.token");
      const cloneUrl = `https://x-access-token:${token}@github.com/${owner}/${repoName}.git`;

      mkdirSync(join(REPOS_DIR, owner), { recursive: true });
      execSync(`git clone "${cloneUrl}" "${clonePath}"`, {
        stdio: "pipe",
        timeout: 120000,
      });
    } else {
      // Already cloned, just pull latest
      try {
        execSync("git pull", { cwd: clonePath, stdio: "pipe", timeout: 30000 });
      } catch {
        // Pull might fail if there are local changes, that's ok
      }
    }

    // Detect default branch from the clone
    try {
      const branch = execSync("git rev-parse --abbrev-ref HEAD", {
        cwd: clonePath,
        encoding: "utf-8",
        stdio: "pipe",
      }).trim();
      if (branch) defaultBranch = branch;
    } catch {
      // Keep the one from GitHub API
    }

    // Save all settings
    await setSetting("repo.path", clonePath);
    await setSetting("repo.baseBranch", defaultBranch);
    await setSetting("github.owner", owner);
    await setSetting("github.repo", repoName);

    return NextResponse.json({
      success: true,
      path: clonePath,
      branch: defaultBranch,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to set up repository" },
      { status: 500 }
    );
  }
}
