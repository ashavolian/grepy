import { execSync, execFileSync, exec } from "child_process";
import { join } from "path";
import { existsSync, rmSync, readFileSync, writeFileSync } from "fs";
import { getSetting } from "./settings";

function run(cmd: string, cwd?: string): string {
  try {
    return execSync(cmd, { cwd, encoding: "utf-8", stdio: "pipe", maxBuffer: 50 * 1024 * 1024 }).trim();
  } catch (err: any) {
    // execSync puts the real error message in err.stderr; re-throw with
    // that as the message so callers (and logs) see the actual git error.
    const stderr = err.stderr ? String(err.stderr).trim() : "";
    const wrapped = new Error(stderr || err.message);
    (wrapped as any).stderr = stderr;
    throw wrapped;
  }
}

/**
 * Update the origin remote URL with the current GitHub token.
 * The token baked into the URL at clone time can expire (e.g. OAuth tokens),
 * causing all fetches to fail silently.
 */
async function refreshRemoteToken(repoPath: string): Promise<void> {
  const token = await getSetting("github.token");
  if (!token) return;

  try {
    const currentUrl = run("git remote get-url origin", repoPath);
    // Extract owner/repo from the URL
    const match = currentUrl.match(/github\.com[/:]([^/]+\/[^/.]+)/);
    if (match) {
      const ownerRepo = match[1].replace(/\.git$/, "");
      const freshUrl = `https://x-access-token:${token}@github.com/${ownerRepo}.git`;
      if (currentUrl !== freshUrl) {
        execFileSync("git", ["remote", "set-url", "origin", freshUrl], { cwd: repoPath, encoding: "utf-8", stdio: "pipe" });
      }
    }
  } catch {
    // Non-critical — fetch may still work with system credentials
  }
}

export async function getRepoPath(): Promise<string> {
  const repoPath = await getSetting("repo.path");
  if (!repoPath) throw new Error("Repository path not configured");
  return repoPath;
}

export async function getBaseBranch(): Promise<string> {
  return (await getSetting("repo.baseBranch")) || "main";
}

export async function createWorktree(
  agentName: string,
  branchName: string,
  repoOverride?: { localPath: string; baseBranch: string }
): Promise<{ worktreePath: string; branchName: string }> {
  const repoPath = repoOverride?.localPath ?? (await getRepoPath());
  const uid = Math.random().toString(36).slice(2, 8);
  const sanitized = agentName
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-");
  const fullBranch = `grepy/${branchName || sanitized}-${uid}`;
  const worktreePath = join(repoPath, ".grepy-worktrees", `${sanitized}-${uid}`);

  const baseBranch = repoOverride?.baseBranch ?? (await getBaseBranch());

  // Pull latest into the local base branch so new worktrees start fresh
  try {
    await refreshRemoteToken(repoPath);
    run(`git fetch origin ${baseBranch}`, repoPath);
    // Use update-ref instead of branch -f because the latter fails silently
    // when the base branch is currently checked out in the main worktree.
    const remoteSha = run(`git rev-parse origin/${baseBranch}`, repoPath);
    run(`git update-ref refs/heads/${baseBranch} ${remoteSha}`, repoPath);
  } catch {
    // Remote might be unavailable — continue with whatever local has
  }

  // Create branch from base
  try {
    run(`git branch ${fullBranch} ${baseBranch}`, repoPath);
  } catch {
    // Branch might already exist
  }

  // Create worktree
  run(`git worktree add "${worktreePath}" ${fullBranch}`, repoPath);

  return { worktreePath, branchName: fullBranch };
}

export async function removeWorktree(worktreePath: string): Promise<void> {
  const repoPath = await getRepoPath();

  // Get the branch name before removing
  let branchName: string | null = null;
  try {
    branchName = run("git rev-parse --abbrev-ref HEAD", worktreePath);
  } catch {
    // Worktree might already be gone
  }

  // Remove worktree
  try {
    run(`git worktree remove "${worktreePath}" --force`, repoPath);
  } catch {
    // Force remove directory if git worktree remove fails
    if (existsSync(worktreePath)) {
      rmSync(worktreePath, { recursive: true, force: true });
    }
    run("git worktree prune", repoPath);
  }

  // Delete the branch
  if (branchName && branchName.startsWith("grepy/")) {
    try {
      run(`git branch -D ${branchName}`, repoPath);
    } catch {
      // Branch might have been pushed and merged
    }
  }
}

export async function listWorktrees(): Promise<
  Array<{ path: string; branch: string; head: string }>
> {
  const repoPath = await getRepoPath();
  const output = run("git worktree list --porcelain", repoPath);
  const worktrees: Array<{ path: string; branch: string; head: string }> = [];
  let current: { path: string; branch: string; head: string } = {
    path: "",
    branch: "",
    head: "",
  };

  for (const line of output.split("\n")) {
    if (line.startsWith("worktree ")) {
      if (current.path) worktrees.push(current);
      current = { path: line.slice(9), branch: "", head: "" };
    } else if (line.startsWith("HEAD ")) {
      current.head = line.slice(5);
    } else if (line.startsWith("branch ")) {
      current.branch = line.slice(7).replace("refs/heads/", "");
    }
  }
  if (current.path) worktrees.push(current);

  return worktrees.filter((w) => w.branch.startsWith("grepy/"));
}

export async function pushBranch(
  worktreePath: string,
  repoOverride?: { owner: string; repoName: string }
): Promise<void> {
  const branch = run("git rev-parse --abbrev-ref HEAD", worktreePath);

  // Use the configured GitHub token for push authentication.
  // Plain `git push` only works if the system credential helper already
  // has the right token, which is often not the case.
  const token = await getSetting("github.token");
  const owner = repoOverride?.owner ?? (await getSetting("github.owner"));
  const repo = repoOverride?.repoName ?? (await getSetting("github.repo"));

  if (token && owner && repo) {
    // Push via token-authenticated HTTPS URL so we don't depend on the
    // system credential helper.  The `-c credential.helper=` disables any
    // system helper to avoid interactive prompts.
    const authUrl = `https://x-access-token:${token}@github.com/${owner}/${repo}.git`;
    run(
      `git -c credential.helper= push -u ${authUrl} ${branch}`,
      worktreePath
    );
  } else {
    // Fallback: try the existing origin remote (may require system creds)
    run(`git push -u origin ${branch}`, worktreePath);
  }
}

/**
 * Get the unified diff of the agent branch vs its base branch.
 * Includes both committed and uncommitted (staged + unstaged) changes.
 */
export async function getBranchDiff(worktreePath: string): Promise<string> {
  const baseBranch = await getBaseBranch();

  // Fetch so we compare against the latest remote base, not a stale local ref
  try {
    await refreshRemoteToken(worktreePath);
    run("git fetch origin", worktreePath);
  } catch {
    // Remote might be unavailable
  }

  // Merge-base gives us the common ancestor so we only see new commits
  let mergeBase: string;
  try {
    mergeBase = run(`git merge-base origin/${baseBranch} HEAD`, worktreePath);
  } catch {
    // If there's no common ancestor (e.g. orphan branch), diff against base directly
    try {
      mergeBase = run(`git merge-base ${baseBranch} HEAD`, worktreePath);
    } catch {
      mergeBase = baseBranch;
    }
  }

  // Committed changes (branch vs merge-base)
  let committedDiff = "";
  try {
    committedDiff = run(`git diff ${mergeBase}..HEAD`, worktreePath);
  } catch {
    // no committed changes
  }

  // Uncommitted changes (working tree + staged)
  let uncommittedDiff = "";
  try {
    uncommittedDiff = run("git diff HEAD", worktreePath);
  } catch {
    // no uncommitted changes
  }

  // Untracked files – show as new-file diffs
  let untrackedDiff = "";
  try {
    const untracked = run(
      "git ls-files --others --exclude-standard",
      worktreePath
    );
    if (untracked) {
      untrackedDiff = run(
        `git diff --no-index /dev/null -- ${untracked.split("\n").join(" ")}`,
        worktreePath
      );
    }
  } catch {
    // untracked diff exits with code 1 when there are differences — that's fine
  }

  const parts = [committedDiff, uncommittedDiff, untrackedDiff].filter(Boolean);
  return parts.join("\n") || "No changes detected.";
}

/**
 * Get the commit log for the agent branch vs its base branch.
 * Returns `git log --oneline {base}..HEAD`.
 */
export async function getCommitLog(worktreePath: string): Promise<string> {
  const baseBranch = await getBaseBranch();

  let mergeBase: string;
  try {
    mergeBase = run(`git merge-base origin/${baseBranch} HEAD`, worktreePath);
  } catch {
    try {
      mergeBase = run(`git merge-base ${baseBranch} HEAD`, worktreePath);
    } catch {
      mergeBase = baseBranch;
    }
  }

  try {
    return run(`git log --oneline ${mergeBase}..HEAD`, worktreePath);
  } catch {
    return "";
  }
}

/**
 * Get the current HEAD SHA of a worktree.
 */
export function getHeadSha(worktreePath: string): string | null {
  try {
    return run("git rev-parse HEAD", worktreePath);
  } catch {
    return null;
  }
}

/**
 * Stage all changes in the worktree and commit them.
 * Returns `true` if a commit was created, `false` if there was nothing to commit.
 */
export function commitAllChanges(
  worktreePath: string,
  message: string
): boolean {
  try {
    run("git add -A", worktreePath);

    // If nothing is staged, skip the commit
    const status = run("git status --porcelain", worktreePath);
    if (!status) return false;

    // Use execFileSync to avoid any shell-escaping issues with the message
    execFileSync("git", ["commit", "-m", message], {
      cwd: worktreePath,
      encoding: "utf-8",
      stdio: "pipe",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * How many commits the current branch is behind origin/{baseBranch}.
 * Returns 0 if up-to-date or if the remote can't be reached.
 */
export async function getBranchBehindCount(
  worktreePath: string
): Promise<number> {
  const baseBranch = await getBaseBranch();
  try {
    await refreshRemoteToken(worktreePath);
    run("git fetch origin", worktreePath);
  } catch {
    // Remote might be unavailable
  }
  try {
    const count = run(
      `git rev-list --count HEAD..origin/${baseBranch}`,
      worktreePath
    );
    return parseInt(count, 10) || 0;
  } catch {
    return 0;
  }
}

/**
 * Merge origin/{baseBranch} into the current branch.
 * Returns conflict info if the merge has conflicts.
 */
export async function updateBranch(
  worktreePath: string
): Promise<{ conflicts: boolean; files: string[] }> {
  const baseBranch = await getBaseBranch();

  try {
    await refreshRemoteToken(worktreePath);
    run("git fetch origin", worktreePath);
  } catch {
    // continue anyway
  }

  // Stash any uncommitted changes so the merge doesn't fail
  let stashed = false;
  try {
    const status = run("git status --porcelain", worktreePath);
    if (status.trim()) {
      run("git stash", worktreePath);
      stashed = true;
    }
  } catch {
    // continue without stashing
  }

  try {
    run(`git merge origin/${baseBranch}`, worktreePath);
    if (stashed) {
      try { run("git stash pop", worktreePath); } catch { /* conflicts in stash pop are ok */ }
    }
    return { conflicts: false, files: [] };
  } catch (err: any) {
    // Check if the failure is due to merge conflicts
    try {
      const conflicted = run(
        "git diff --name-only --diff-filter=U",
        worktreePath
      );
      if (conflicted) {
        if (stashed) {
          try { run("git stash pop", worktreePath); } catch { /* conflicts in stash pop are ok */ }
        }
        return {
          conflicts: true,
          files: conflicted.split("\n").filter(Boolean),
        };
      }
    } catch {
      // not a conflict — rethrow original
    }
    if (stashed) {
      try { run("git stash pop", worktreePath); } catch { /* best effort */ }
    }
    throw err;
  }
}

/**
 * Resolve merge conflicts using the configured AI model.
 * Reads each conflicted file, asks the model to resolve, writes back, stages, and commits.
 * Returns the number of files resolved.
 */
export async function resolveConflicts(
  worktreePath: string
): Promise<number> {
  const { getActionModel, getActionPrompt } = await import("./action-models");
  const { callModel } = await import("./llm");

  const model = await getActionModel("resolveConflicts");
  const systemPrompt = await getActionPrompt("resolveConflicts");

  // Get list of conflicted files
  const conflictedOutput = run(
    "git diff --name-only --diff-filter=U",
    worktreePath
  );
  const conflictedFiles = conflictedOutput.split("\n").filter(Boolean);

  if (conflictedFiles.length === 0) return 0;

  for (const file of conflictedFiles) {
    const filePath = join(worktreePath, file);
    const content = readFileSync(filePath, "utf-8");

    const response = await callModel({
      model,
      system: systemPrompt,
      messages: [
        {
          role: "user",
          content: `Resolve the merge conflicts in this file: \`${file}\`\n\nFile content with conflict markers:\n\`\`\`\n${content}\n\`\`\`\n\nRespond with ONLY the fully resolved file content. No explanations, no code fences — just the raw file content.`,
        },
      ],
      maxTokens: 8192,
    });

    // Strip code fences if the model included them
    let resolved = response.trim();
    if (resolved.startsWith("```")) {
      const firstNewline = resolved.indexOf("\n");
      resolved = resolved.slice(firstNewline + 1);
    }
    if (resolved.endsWith("```")) {
      resolved = resolved.slice(0, resolved.lastIndexOf("```")).trimEnd();
    }

    writeFileSync(filePath, resolved, "utf-8");
    run(`git add -- ${JSON.stringify(file)}`, worktreePath);
  }

  // Commit the merge resolution
  execFileSync("git", ["commit", "--no-edit"], {
    cwd: worktreePath,
    encoding: "utf-8",
    stdio: "pipe",
  });

  return conflictedFiles.length;
}
