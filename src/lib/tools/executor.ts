import * as fs from "fs/promises";
import * as path from "path";
import { execSync } from "child_process";
import type { ToolResult, ToolContext } from "./types";
import {
  getPullRequest,
  getPullRequestComments,
  getPullRequestReviews,
  getPullRequestReviewComments,
  getPullRequestFiles,
  getPullRequestChecks,
} from "../github";
import {
  getAgentRepoContext,
  sendPromptToAgent,
  interruptAgent,
  getRunningProcess,
  getAgentEmitter,
} from "../agent-manager";
import { getBufferSync } from "../chat-buffer";
import { getSetting } from "../settings";
import { prisma } from "../db";

/**
 * Assert that a resolved path is within the allowed working directory.
 * Prevents path traversal attacks (../../etc/passwd).
 */
function assertWithinCwd(resolved: string, cwd: string): void {
  const normalCwd = path.resolve(cwd) + path.sep;
  const normalResolved = path.resolve(resolved);
  // Allow the cwd itself or any child
  if (normalResolved !== path.resolve(cwd) && !normalResolved.startsWith(normalCwd)) {
    throw new Error(
      `Path "${resolved}" is outside the working directory. All file operations must stay within the agent worktree.`
    );
  }
}

/** Resolve a user-provided path against the cwd, with security check. */
function safePath(userPath: string, cwd: string): string {
  const resolved = path.resolve(cwd, userPath);
  assertWithinCwd(resolved, cwd);
  return resolved;
}

// ---------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------

async function readFile(
  args: { path: string; offset?: number; limit?: number },
  ctx: ToolContext
): Promise<ToolResult> {
  const filePath = safePath(args.path, ctx.cwd);
  const content = await fs.readFile(filePath, "utf-8");
  const lines = content.split("\n");

  const start = Math.max(0, (args.offset || 1) - 1);
  const end = args.limit ? start + args.limit : lines.length;
  const slice = lines.slice(start, end);

  const numbered = slice
    .map((line, i) => `${start + i + 1}\t${line}`)
    .join("\n");

  return { output: numbered || "(empty file)" };
}

async function writeFile(
  args: { path: string; content: string; create_directories?: boolean },
  ctx: ToolContext
): Promise<ToolResult> {
  const filePath = safePath(args.path, ctx.cwd);

  // Read old content for diff (if file exists)
  let oldContent = "";
  try {
    oldContent = await fs.readFile(filePath, "utf-8");
  } catch {
    // File doesn't exist yet
  }

  // Create parent dirs if needed
  if (args.create_directories !== false) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
  }

  await fs.writeFile(filePath, args.content, "utf-8");

  const relPath = path.relative(ctx.cwd, filePath);
  return {
    output: `Wrote ${args.content.split("\n").length} lines to ${relPath}`,
    fileChange: {
      filePath: relPath,
      oldContent,
      newContent: args.content,
    },
  };
}

async function editFile(
  args: { path: string; old_text: string; new_text: string },
  ctx: ToolContext
): Promise<ToolResult> {
  const filePath = safePath(args.path, ctx.cwd);
  const oldContent = await fs.readFile(filePath, "utf-8");

  const idx = oldContent.indexOf(args.old_text);
  if (idx === -1) {
    return {
      output: `Error: Could not find the exact text to replace in ${args.path}. Make sure old_text matches exactly (including whitespace and indentation).`,
      isError: true,
    };
  }

  // Check for multiple matches
  const secondIdx = oldContent.indexOf(args.old_text, idx + args.old_text.length);
  if (secondIdx !== -1) {
    return {
      output: `Error: Found multiple matches for old_text in ${args.path}. Provide more surrounding context to make the match unique.`,
      isError: true,
    };
  }

  const newContent =
    oldContent.slice(0, idx) + args.new_text + oldContent.slice(idx + args.old_text.length);

  await fs.writeFile(filePath, newContent, "utf-8");

  const relPath = path.relative(ctx.cwd, filePath);
  return {
    output: `Edited ${relPath}: replaced ${args.old_text.split("\n").length} line(s)`,
    fileChange: {
      filePath: relPath,
      oldContent,
      newContent,
    },
  };
}

async function listDirectory(
  args: { path?: string; recursive?: boolean; max_depth?: number },
  ctx: ToolContext
): Promise<ToolResult> {
  const dirPath = safePath(args.path || ".", ctx.cwd);
  const maxDepth = args.max_depth ?? 3;

  async function walk(dir: string, depth: number): Promise<string[]> {
    if (depth > maxDepth) return [];
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const result: string[] = [];

    for (const entry of entries) {
      // Skip hidden dirs and node_modules
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;

      const rel = path.relative(ctx.cwd, path.join(dir, entry.name));
      if (entry.isDirectory()) {
        result.push(rel + "/");
        if (args.recursive) {
          result.push(...(await walk(path.join(dir, entry.name), depth + 1)));
        }
      } else {
        result.push(rel);
      }
    }
    return result;
  }

  const items = await walk(dirPath, 1);
  return { output: items.join("\n") || "(empty directory)" };
}

async function searchFiles(
  args: { pattern: string; path?: string; file_glob?: string; max_results?: number },
  ctx: ToolContext
): Promise<ToolResult> {
  const searchDir = safePath(args.path || ".", ctx.cwd);
  const maxResults = args.max_results ?? 50;

  let cmd = `grep -rn --include='*' -m ${maxResults}`;
  if (args.file_glob) {
    cmd = `grep -rn --include='${args.file_glob}' -m ${maxResults}`;
  }
  cmd += ` -- ${JSON.stringify(args.pattern)} ${JSON.stringify(searchDir)}`;

  try {
    const result = execSync(cmd, {
      encoding: "utf-8",
      maxBuffer: 1024 * 1024,
      timeout: 15000,
      cwd: ctx.cwd,
    });

    // Make paths relative
    const lines = result
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        if (line.startsWith(ctx.cwd)) {
          return line.slice(ctx.cwd.length + 1);
        }
        return line;
      });

    return { output: lines.join("\n") || "No matches found." };
  } catch (err: any) {
    // grep returns exit code 1 when no matches found
    if (err.status === 1) {
      return { output: "No matches found." };
    }
    return { output: `Search error: ${err.message}`, isError: true };
  }
}

async function executeCommand(
  args: { command: string; timeout?: number },
  ctx: ToolContext
): Promise<ToolResult> {
  const timeoutSec = Math.min(args.timeout ?? 30, 120);

  try {
    const result = execSync(args.command, {
      encoding: "utf-8",
      maxBuffer: 2 * 1024 * 1024,
      timeout: timeoutSec * 1000,
      cwd: ctx.cwd,
      env: { ...process.env, HOME: process.env.HOME },
    });

    return { output: result || "(no output)" };
  } catch (err: any) {
    const stderr = err.stderr || "";
    const stdout = err.stdout || "";
    const output = [stdout, stderr].filter(Boolean).join("\n");
    return {
      output: output || `Command failed with exit code ${err.status}`,
      isError: true,
    };
  }
}

async function globFiles(
  args: { pattern: string; path?: string },
  ctx: ToolContext
): Promise<ToolResult> {
  const baseDir = safePath(args.path || ".", ctx.cwd);

  // Use find + shell glob for broad compatibility
  // We shell out because Node's fs.glob is not available in all versions
  try {
    const cmd = `find ${JSON.stringify(baseDir)} -path ${JSON.stringify(
      baseDir + "/" + args.pattern
    )} -not -path '*/node_modules/*' -not -path '*/.git/*' 2>/dev/null | head -200`;

    const result = execSync(cmd, {
      encoding: "utf-8",
      maxBuffer: 1024 * 1024,
      timeout: 10000,
      cwd: ctx.cwd,
    });

    const lines = result
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        if (line.startsWith(ctx.cwd + "/")) {
          return line.slice(ctx.cwd.length + 1);
        }
        return line;
      });

    return { output: lines.join("\n") || "No files matched." };
  } catch {
    // Fallback: try a simpler approach for basic patterns
    try {
      // For simple patterns like "*.ts", use find with -name
      const namePattern = args.pattern.includes("/")
        ? args.pattern
        : args.pattern;
      const cmd = `find ${JSON.stringify(baseDir)} -name ${JSON.stringify(
        namePattern.replace(/\*\*\//g, "")
      )} -not -path '*/node_modules/*' -not -path '*/.git/*' 2>/dev/null | head -200`;

      const result = execSync(cmd, {
        encoding: "utf-8",
        maxBuffer: 1024 * 1024,
        timeout: 10000,
        cwd: ctx.cwd,
      });

      const lines = result
        .split("\n")
        .filter(Boolean)
        .map((line) =>
          line.startsWith(ctx.cwd + "/") ? line.slice(ctx.cwd.length + 1) : line
        );

      return { output: lines.join("\n") || "No files matched." };
    } catch (err: any) {
      return { output: `Glob error: ${err.message}`, isError: true };
    }
  }
}

// ---------------------------------------------------------------------------
// GitHub tool helpers
// ---------------------------------------------------------------------------

interface GitHubToolArgs {
  pr_number: number;
  owner?: string;
  repo?: string;
}

async function resolveRepoCtx(args: GitHubToolArgs, ctx: ToolContext) {
  if (args.owner && args.repo) {
    return { owner: args.owner, repoName: args.repo };
  }
  if (!ctx.agentId) {
    throw new Error("No agent context — cannot resolve repository. Provide owner and repo parameters.");
  }
  const repoCtx = await getAgentRepoContext(ctx.agentId);
  if (!repoCtx) {
    throw new Error("Agent has no linked repository. Provide owner and repo parameters.");
  }
  return repoCtx;
}

async function githubGetPr(args: GitHubToolArgs, ctx: ToolContext): Promise<ToolResult> {
  const repoCtx = await resolveRepoCtx(args, ctx);
  const pr = await getPullRequest(args.pr_number, repoCtx);
  const lines = [
    `PR #${pr.number}: ${pr.title}`,
    `State: ${pr.state} | Draft: ${pr.draft ?? false}`,
    `Author: ${pr.user?.login}`,
    `Branch: ${pr.head?.ref} → ${pr.base?.ref}`,
    `Created: ${pr.created_at} | Updated: ${pr.updated_at}`,
    pr.merged_at ? `Merged: ${pr.merged_at}` : null,
    `URL: ${pr.html_url}`,
    "",
    pr.body || "(no description)",
  ].filter((l) => l !== null);
  return { output: lines.join("\n") };
}

async function githubGetPrComments(args: GitHubToolArgs, ctx: ToolContext): Promise<ToolResult> {
  const repoCtx = await resolveRepoCtx(args, ctx);
  const comments = await getPullRequestComments(args.pr_number, repoCtx);
  if (comments.length === 0) return { output: "No comments on this PR." };
  const lines = comments.map(
    (c: any) => `@${c.user?.login} (${c.created_at}):\n${c.body}\n`
  );
  return { output: lines.join("\n---\n") };
}

async function githubGetPrReviews(args: GitHubToolArgs, ctx: ToolContext): Promise<ToolResult> {
  const repoCtx = await resolveRepoCtx(args, ctx);
  const reviews = await getPullRequestReviews(args.pr_number, repoCtx);
  if (reviews.length === 0) return { output: "No reviews on this PR." };
  const lines = reviews.map(
    (r: any) => `@${r.user?.login} — ${r.state} (${r.submitted_at}):\n${r.body || "(no comment)"}\n`
  );
  return { output: lines.join("\n---\n") };
}

async function githubGetPrReviewComments(args: GitHubToolArgs, ctx: ToolContext): Promise<ToolResult> {
  const repoCtx = await resolveRepoCtx(args, ctx);
  const comments = await getPullRequestReviewComments(args.pr_number, repoCtx);
  if (comments.length === 0) return { output: "No inline review comments on this PR." };
  const lines = comments.map(
    (c: any) =>
      `@${c.user?.login} on ${c.path}${c.line ? `:${c.line}` : ""} (${c.created_at}):\n${c.body}\n`
  );
  return { output: lines.join("\n---\n") };
}

async function githubGetPrFiles(args: GitHubToolArgs, ctx: ToolContext): Promise<ToolResult> {
  const repoCtx = await resolveRepoCtx(args, ctx);
  const files = await getPullRequestFiles(args.pr_number, repoCtx);
  if (files.length === 0) return { output: "No files changed in this PR." };
  const lines = files.map(
    (f: any) => `${f.status}\t+${f.additions} -${f.deletions}\t${f.filename}`
  );
  return { output: `${files.length} files changed:\n${lines.join("\n")}` };
}

async function githubGetPrChecks(args: GitHubToolArgs, ctx: ToolContext): Promise<ToolResult> {
  const repoCtx = await resolveRepoCtx(args, ctx);
  const { check_runs, total_count } = await getPullRequestChecks(args.pr_number, repoCtx);
  if (total_count === 0) return { output: "No CI checks found for this PR." };
  const lines = check_runs.map(
    (cr: any) => `${cr.conclusion ?? cr.status}\t${cr.name} (${cr.html_url})`
  );
  return { output: `${total_count} checks:\n${lines.join("\n")}` };
}

// ---------------------------------------------------------------------------
// Subagent tools
// ---------------------------------------------------------------------------

let subagentCounter = 0;

async function getMaxSubagents(): Promise<number> {
  const raw = await getSetting("subagents.maxConcurrent");
  return raw ? Math.max(1, parseInt(raw, 10) || 3) : 3;
}

async function areSubagentsEnabled(): Promise<boolean> {
  const raw = await getSetting("subagents.enabled");
  return raw !== "false";
}

async function areTaskSubagentsEnabled(): Promise<boolean> {
  const raw = await getSetting("subagents.taskEnabled");
  return raw !== "false";
}

async function areExplorerSubagentsEnabled(): Promise<boolean> {
  const raw = await getSetting("subagents.explorerEnabled");
  return raw !== "false";
}

async function getSubagentModel(): Promise<string | null> {
  const raw = await getSetting("subagents.model");
  return raw || null;
}

async function spawnSubagent(
  args: { task: string; name?: string },
  ctx: ToolContext
): Promise<ToolResult> {
  if (ctx.parentAgentId) {
    return {
      output: "Error: Subagents cannot spawn their own subagents.",
      isError: true,
    };
  }

  if (!(await areSubagentsEnabled())) {
    return {
      output: "Error: Subagents are disabled in settings.",
      isError: true,
    };
  }

  if (!(await areTaskSubagentsEnabled())) {
    return {
      output: "Error: Task subagents are disabled in settings.",
      isError: true,
    };
  }
  if (!ctx.agentId || !ctx.userId) {
    return {
      output: "Error: Missing agent context for subagent creation.",
      isError: true,
    };
  }

  // Look up parent agent for worktree info
  const parentAgent = await prisma.agent.findUnique({
    where: { id: ctx.agentId },
  });
  if (!parentAgent) {
    return { output: "Error: Parent agent not found.", isError: true };
  }

  const name = args.name || `subagent-${++subagentCounter}`;

  // Use subagent model override if set, otherwise inherit from parent
  const subagentModel = (await getSubagentModel()) || ctx.model;

  // Atomically check limit and create in one transaction to avoid race conditions
  const max = await getMaxSubagents();
  const subagentId = await prisma.$transaction(async (tx) => {
    const active = await tx.agent.count({
      where: { parentAgentId: ctx.agentId, status: { not: "DEAD" } },
    });
    if (active >= max) {
      return null;
    }
    const agent = await tx.agent.create({
      data: {
        name,
        engine: parentAgent.engine,
        branchName: parentAgent.branchName,
        worktreePath: parentAgent.worktreePath,
        status: "IDLE",
        userId: ctx.userId!,
        repoId: ctx.repoId || null,
        parentAgentId: ctx.agentId,
        subagentType: "task",
      },
    });
    return agent.id;
  });

  if (!subagentId) {
    return {
      output: `Error: Maximum concurrent subagents reached (${max}). Use check_subagent to wait for one to finish, or kill_subagent to free a slot.`,
      isError: true,
    };
  }

  // Fire off the prompt and wait for completion
  try {
    await sendPromptToAgent(
      subagentId,
      args.task,
      subagentModel,
      "build",
      ctx.enabledMcps
    );
  } catch (err: any) {
    await prisma.agent.delete({ where: { id: subagentId } }).catch(() => {});
    return {
      output: `Error starting subagent: ${err.message}`,
      isError: true,
    };
  }

  // Block until the subagent finishes (or times out)
  const result = await waitForSubagent(subagentId, name, "task", ctx);
  return result;
}

async function spawnExplorer(
  args: { task: string; name?: string },
  ctx: ToolContext
): Promise<ToolResult> {
  if (ctx.parentAgentId) {
    return {
      output: "Error: Subagents cannot spawn their own subagents.",
      isError: true,
    };
  }
  if (!ctx.agentId || !ctx.userId) {
    return {
      output: "Error: Missing agent context for explorer creation.",
      isError: true,
    };
  }

  if (!(await areSubagentsEnabled())) {
    return {
      output: "Error: Subagents are disabled in settings.",
      isError: true,
    };
  }

  if (!(await areExplorerSubagentsEnabled())) {
    return {
      output: "Error: Explorer subagents are disabled in settings.",
      isError: true,
    };
  }

  const parentAgent = await prisma.agent.findUnique({
    where: { id: ctx.agentId },
  });
  if (!parentAgent) {
    return { output: "Error: Parent agent not found.", isError: true };
  }

  const name = args.name || `explorer-${++subagentCounter}`;

  // Use subagent model override if set, otherwise inherit from parent
  const subagentModel = (await getSubagentModel()) || ctx.model;

  // Atomically check limit and create in one transaction to avoid race conditions
  const max = await getMaxSubagents();
  const subagentId = await prisma.$transaction(async (tx) => {
    const active = await tx.agent.count({
      where: { parentAgentId: ctx.agentId, status: { not: "DEAD" } },
    });
    if (active >= max) {
      return null;
    }
    const agent = await tx.agent.create({
      data: {
        name,
        engine: parentAgent.engine,
        branchName: parentAgent.branchName,
        worktreePath: parentAgent.worktreePath,
        status: "IDLE",
        userId: ctx.userId!,
        repoId: ctx.repoId || null,
        parentAgentId: ctx.agentId,
        subagentType: "explorer",
      },
    });
    return agent.id;
  });

  if (!subagentId) {
    return {
      output: `Error: Maximum concurrent subagents reached (${max}). Use check_subagent to wait for one to finish, or kill_subagent to free a slot.`,
      isError: true,
    };
  }

  // Explorers use plan mode → read-only tools
  try {
    await sendPromptToAgent(
      subagentId,
      args.task,
      subagentModel,
      "plan",
      ctx.enabledMcps
    );
  } catch (err: any) {
    await prisma.agent.delete({ where: { id: subagentId } }).catch(() => {});
    return {
      output: `Error starting explorer: ${err.message}`,
      isError: true,
    };
  }

  // Block until the explorer finishes (or times out)
  const result = await waitForSubagent(subagentId, name, "explorer", ctx);
  return result;
}

const SUBAGENT_INACTIVITY_TIMEOUT_MS = 90_000;
const SUBAGENT_STARTUP_GRACE_MS = 120_000;
const SUBAGENT_POLL_INTERVAL_MS = 2_000;

/**
 * Block until a subagent finishes or times out (30s of no activity).
 * Returns the subagent's response or an error.
 */
async function waitForSubagent(
  subagentId: string,
  name: string,
  type: string,
  ctx: ToolContext
): Promise<ToolResult> {
  let lastActivitySnapshot = "";
  let lastActivityTime = Date.now();
  let hasStarted = false;

  const getSnapshot = () => {
    const buf = getBufferSync(subagentId);
    // Create a snapshot of activity: message content + tool call count + output line count
    return `${buf.message?.content || ""}|${buf.toolCalls.length}|${buf.outputLines.length}`;
  };

  lastActivitySnapshot = getSnapshot();

  while (true) {
    await new Promise((r) => setTimeout(r, SUBAGENT_POLL_INTERVAL_MS));

    // Check if parent was interrupted
    if (ctx.signal?.aborted) {
      // Kill the subagent too
      const proc = getRunningProcess(subagentId);
      if (proc) proc.kill();
      await prisma.agent.delete({ where: { id: subagentId } }).catch(() => {});
      return {
        output: JSON.stringify({ name, type, status: "failed", error: "Parent agent interrupted" }),
        isError: true,
      };
    }

    const buf = getBufferSync(subagentId);
    const proc = getRunningProcess(subagentId);

    // Check if done
    if (buf.done || !proc?.alive) {
      const errorLines = buf.outputLines.filter((l: string) => l.startsWith("error: "));
      const assistantLines = buf.outputLines.filter(
        (l: string) =>
          !l.startsWith("> ") &&
          !l.startsWith("error: ") &&
          !l.startsWith("<!--meta:") &&
          !l.startsWith("✓")
      );
      const response = assistantLines.join("\n").trim();

      if (errorLines.length > 0 && !response) {
        await prisma.agent.delete({ where: { id: subagentId } }).catch(() => {});
        return {
          output: JSON.stringify({
            name, type, status: "failed",
            error: errorLines.map((l: string) => l.replace("error: ", "")).join("\n"),
          }),
        };
      }

      // Clean up subagent DB record
      await prisma.agent.delete({ where: { id: subagentId } }).catch(() => {});

      return {
        output: JSON.stringify({
          name, type, status: "completed",
          response: response || "(no response)",
        }),
      };
    }

    // Check for inactivity timeout
    const snapshot = getSnapshot();
    if (snapshot !== lastActivitySnapshot) {
      lastActivitySnapshot = snapshot;
      lastActivityTime = Date.now();
      hasStarted = true;

      // Emit partial progress to the parent agent's SSE stream
      if (ctx.agentId) {
        const subBuf = getBufferSync(subagentId);
        const assistantLines = subBuf.outputLines.filter(
          (l: string) =>
            !l.startsWith("> ") &&
            !l.startsWith("error: ") &&
            !l.startsWith("<!--meta:") &&
            !l.startsWith("✓")
        );
        let partial = assistantLines.join("\n").trim();
        if (subBuf.message?.content) {
          partial = (partial ? partial + "\n" : "") + subBuf.message.content;
        }

        if (partial) {
          const parentBuf = getBufferSync(ctx.agentId);
          const toolCall = parentBuf.toolCalls.find(
            (t: any) =>
              t.status === "running" &&
              (t.name === "spawn_subagent" || t.name === "spawn_explorer") &&
              t.args?.name === name
          );
          if (toolCall) {
            const partialResult = JSON.stringify({ name, type, status: "running", partialResponse: partial });
            toolCall.result = partialResult;
            getAgentEmitter(ctx.agentId).emit("tool_call", { ...toolCall, result: partialResult });
          }
        }
      }
    } else if (
      Date.now() - lastActivityTime >
      (hasStarted ? SUBAGENT_INACTIVITY_TIMEOUT_MS : SUBAGENT_STARTUP_GRACE_MS)
    ) {
      // Timed out — kill and report error
      interruptAgent(subagentId);
      if (proc) proc.kill();
      await prisma.agent.delete({ where: { id: subagentId } }).catch(() => {});

      // Collect whatever partial output exists
      const partialLines = buf.outputLines.filter(
        (l: string) => !l.startsWith("> ") && !l.startsWith("<!--meta:")
      );
      const partial = partialLines.join("\n").trim();

      return {
        output: JSON.stringify({
          name, type, status: "failed",
          error: `Timed out after ${SUBAGENT_INACTIVITY_TIMEOUT_MS / 1000}s of inactivity`,
          partialResponse: partial || undefined,
        }),
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext
): Promise<ToolResult> {
  switch (name) {
    case "read_file":
      return readFile(args as any, ctx);
    case "write_file":
      return writeFile(args as any, ctx);
    case "edit_file":
      return editFile(args as any, ctx);
    case "list_directory":
      return listDirectory(args as any, ctx);
    case "search_files":
      return searchFiles(args as any, ctx);
    case "execute_command":
      return executeCommand(args as any, ctx);
    case "glob_files":
      return globFiles(args as any, ctx);
    case "github_get_pr":
      return githubGetPr(args as any, ctx);
    case "github_get_pr_comments":
      return githubGetPrComments(args as any, ctx);
    case "github_get_pr_reviews":
      return githubGetPrReviews(args as any, ctx);
    case "github_get_pr_review_comments":
      return githubGetPrReviewComments(args as any, ctx);
    case "github_get_pr_files":
      return githubGetPrFiles(args as any, ctx);
    case "github_get_pr_checks":
      return githubGetPrChecks(args as any, ctx);
    case "spawn_subagent":
      return spawnSubagent(args as any, ctx);
    case "spawn_explorer":
      return spawnExplorer(args as any, ctx);
    default:
      return { output: `Unknown tool: ${name}`, isError: true };
  }
}
