import { EventEmitter } from "events";
import { prisma } from "./db";
import { getEngine } from "./engines/registry";
import type { EngineProcess, EngineId } from "./engines/types";
import { execSync, execFileSync } from "child_process";
import {
  createWorktree,
  removeWorktree,
  pushBranch,
  commitAllChanges,
  getHeadSha,
} from "./worktree-manager";
import { getSetting } from "./settings";
import { getBufferSync, addOutputLine, setMessageCommitSha, type UsageData } from "./chat-buffer";
import type { MCPServerDef } from "./mcp-client";

/**
 * Centralized subagent type constants.
 * Use these instead of hardcoded strings to prevent typos and ease refactoring.
 */
export const SUBAGENT_TYPES = {
  TASK: 'task',
  EXPLORER: 'explorer',
} as const;

export type SubagentType = typeof SUBAGENT_TYPES[keyof typeof SUBAGENT_TYPES];

// Persist running agents across Next.js HMR (same pattern as Prisma in db.ts)
const globalForAgents = globalThis as unknown as {
  runningAgents: Map<string, EngineProcess> | undefined;
  _listenerGen: number | undefined;
  agentEmitters: Map<string, EventEmitter> | undefined;
};
const runningAgents =
  globalForAgents.runningAgents ?? new Map<string, EngineProcess>();
// Per-agent EventEmitter for SSE streaming relay
const agentEmitters =
  globalForAgents.agentEmitters ?? new Map<string, EventEmitter>();
// Bump the listener generation each time the module re-evaluates (HMR).
// Old listeners captured closures over a now-dead buffer Map, so we need
// to re-attach whenever the generation changes.
const LISTENER_GEN = (globalForAgents._listenerGen ?? 0) + 1;
if (process.env.NODE_ENV !== "production") {
  globalForAgents.runningAgents = runningAgents;
  globalForAgents._listenerGen = LISTENER_GEN;
  globalForAgents.agentEmitters = agentEmitters;
}

/**
 * Get or create a per-agent EventEmitter used to relay engine events
 * to SSE stream connections.
 */
export function getAgentEmitter(agentId: string): EventEmitter {
  if (!agentEmitters.has(agentId)) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(20);
    // Prevent Node from throwing unhandled "error" events when no SSE client is connected
    emitter.on("error", () => {});
    agentEmitters.set(agentId, emitter);
  }
  return agentEmitters.get(agentId)!;
}

async function loadProviderConfig(): Promise<Record<string, unknown>> {
  const { DEFAULT_MODEL } = await import("./provider-models");

  const providersRaw = await getSetting("ai.providers");
  const providers: Array<{ name: string; type: string; baseUrl?: string }> = providersRaw
    ? JSON.parse(providersRaw)
    : [{ name: "Anthropic", type: "anthropic" }];

  // Load API keys for each provider
  const providersWithKeys = await Promise.all(
    providers.map(async (p) => ({
      ...p,
      apiKey: (await getSetting(`ai.provider.${p.name}.apiKey`)) || "",
    }))
  );

  const defaultModelRaw = await getSetting("ai.defaultModel");
  const defaultModel = defaultModelRaw || DEFAULT_MODEL;

  return { providers: providersWithKeys, defaultModel };
}

/**
 * Check if an output line is an internal system/debug message that should
 * NOT appear in the user-facing chat history.
 */
function isInternalOutputLine(_line: string): boolean {
  return false;
}

/**
 * Parse the AI model's commit response into files to stage and a commit message.
 * Expected format:
 *   FILES:
 *   path/to/file1
 *   path/to/file2
 *
 *   MESSAGE:
 *   Your commit message here
 *
 * Falls back to null if the response can't be parsed.
 */
function parseCommitResponse(
  response: string,
  statusOutput: string
): { files: string[]; message: string } | null {
  const filesMatch = response.match(/FILES:\s*\n([\s\S]*?)(?:\n\s*\nMESSAGE:|\nMESSAGE:)/);
  const messageMatch = response.match(/MESSAGE:\s*\n([\s\S]*?)$/);

  if (!filesMatch || !messageMatch) {
    // If model didn't follow format, try using the whole response as a message
    // and commit all files (fallback)
    return null;
  }

  const files = filesMatch[1]
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const message = messageMatch[1].trim();

  if (!files.length || !message) return null;

  // Validate that the files actually exist in the status output
  const changedFiles = statusOutput
    .split("\n")
    .map((l) => l.trim().replace(/^[A-Z?!]+\s+/, ""))
    .filter(Boolean);

  const validFiles = files.filter((f) =>
    changedFiles.some((cf) => cf === f || cf.endsWith(f) || f.endsWith(cf))
  );

  if (!validFiles.length) return null;

  return { files: validFiles, message };
}

/**
 * Wire engine process events into the per-agent chat buffer.
 *
 * Uses a generation counter so that after an HMR module reload the stale
 * listeners (which close over a dead buffer Map) are replaced with fresh
 * ones that reference the current globalThis buffer Map.
 */
export function attachBufferListeners(
  agentId: string,
  proc: EngineProcess
): void {
  const prevGen = (proc as any)._grepy_listener_gen as number | undefined;
  if (prevGen === LISTENER_GEN) return; // already up-to-date

  // If there were old listeners from a previous generation, remove them
  if (prevGen !== undefined) {
    proc.removeAllListeners("message");
    proc.removeAllListeners("tool_call");
    proc.removeAllListeners("file_change");
    proc.removeAllListeners("output");
    proc.removeAllListeners("thinking");
    proc.removeAllListeners("raw_event");
    proc.removeAllListeners("usage");
    proc.removeAllListeners("done");
  }

  (proc as any)._grepy_listener_gen = LISTENER_GEN;

  const emitter = getAgentEmitter(agentId);

  proc.on("output", (data: any) => {
    const line: string = data.line || "";
    // Skip internal system messages from chat history and UI
    if (isInternalOutputLine(line)) return;
    // Add line to buffer and persist to database
    addOutputLine(agentId, line, "assistant");
    emitter.emit("output", data);
  });

  proc.on("message", (data: any) => {
    const buf = getBufferSync(agentId);
    buf.message = { content: data.content };
    buf.done = !data.isGenerating;

    // When generation completes, persist the assistant response to outputLines
    // so it survives across turns and page refreshes.  Build the meta line
    // BEFORE emitting so it can be included in the SSE event for the client
    // to add to its in-memory lines array (needed for collapsed turn rendering).
    let metaLine: string | undefined;
    if (!data.isGenerating) {
      const meta: Record<string, unknown> = {};
      if (buf.currentModel) meta.model = buf.currentModel;
      if (buf.toolCalls.length > 0) {
        meta.toolCalls = buf.toolCalls.map((tc: any) => ({
          id: tc.id,
          name: tc.name,
          status: tc.status,
          args: tc.args,
          result: tc.result,
          fileChange: tc.fileChange,
        }));
      }
      if (Object.keys(meta).length > 0) {
        metaLine = `<!--meta:${JSON.stringify(meta)}-->`;
        addOutputLine(agentId, metaLine, "system");
      }
      if (data.content) {
        addOutputLine(agentId, data.content, "assistant");
      }
      // Clear tool calls after persisting so they aren't re-persisted on the next turn
      buf.toolCalls = [];
    }

    emitter.emit("message", { ...data, metaLine });
  });

  // Auto-commit changes to the agent branch when the full agent loop completes.
  // This fires once per user prompt, after all tool calls and LLM turns are done.
  // Subagents skip auto-commit — the parent agent handles commits.
  proc.on("done", () => {
    void (async () => {
      try {
        const agent = await prisma.agent.findUnique({
          where: { id: agentId },
        });
        if (!agent?.worktreePath) return;

        // Subagents don't auto-commit — parent handles commits after merging results
        if (agent.parentAgentId) return;

        const buf = getBufferSync(agentId);
        const cwd = agent.worktreePath;

        // Get user context for commit message
        const lastUserLine = [...buf.outputLines]
          .reverse()
          .find((l: string) => l.startsWith("> "));
        const userContext = lastUserLine
          ? lastUserLine.slice(2).trim()
          : "";

        // Check if there are any changes at all
        const status = execSync("git status --porcelain", {
          cwd,
          encoding: "utf-8",
          stdio: "pipe",
        }).trim();
        if (!status) return;

        // Get full diff of all unstaged + untracked changes for the model
        let diff = "";
        try {
          // Stage everything temporarily so we can get a complete diff
          execSync("git add -A", { cwd, encoding: "utf-8", stdio: "pipe" });
          diff = execSync("git diff --cached", {
            cwd,
            encoding: "utf-8",
            stdio: "pipe",
            maxBuffer: 1024 * 1024 * 5,
          }).trim();
          // Unstage everything — let the model decide what to commit
          execSync("git reset", { cwd, encoding: "utf-8", stdio: "pipe" });
        } catch {
          diff = "";
        }

        let committed = false;

        // Try AI-powered commit: model decides files + message
        try {
          if (diff) {
            const { getActionModel, getActionPrompt } = await import(
              "./action-models"
            );
            const { callModel } = await import("./llm");

            const model = await getActionModel("commitPush");
            const prompt = await getActionPrompt("commitPush");
            const truncatedDiff =
              diff.length > 10000
                ? diff.slice(0, 10000) + "\n...(truncated)"
                : diff;

            const response = await callModel({
              model,
              system: prompt,
              messages: [
                {
                  role: "user",
                  content: [
                    userContext ? `## User Request\n${userContext}` : "",
                    `## Changed Files\n\`\`\`\n${status}\n\`\`\``,
                    `## Diff\n\`\`\`\n${truncatedDiff}\n\`\`\``,
                  ]
                    .filter(Boolean)
                    .join("\n\n"),
                },
              ],
              maxTokens: 512,
            });

            const parsed = parseCommitResponse(response.trim(), status);
            if (parsed) {
              // Stage only the files the model selected
              for (const file of parsed.files) {
                try {
                  execSync(`git add -- ${JSON.stringify(file)}`, {
                    cwd,
                    encoding: "utf-8",
                    stdio: "pipe",
                  });
                } catch {
                  // File may not exist (deleted), try anyway
                }
              }

              // Verify something is actually staged
              const staged = execSync("git diff --cached --name-only", {
                cwd,
                encoding: "utf-8",
                stdio: "pipe",
              }).trim();

              if (staged) {
                execFileSync("git", ["commit", "-m", parsed.message], {
                  cwd,
                  encoding: "utf-8",
                  stdio: "pipe",
                });
                committed = true;

                // Remaining unstaged changes are intentionally left uncommitted
                // — the model chose to exclude them
              }
            }
          }
        } catch {
          // Fallback to simple commit — AI call failed
        }

        // Fallback: commit everything with a simple message
        if (!committed) {
          const fallbackMsg =
            userContext.slice(0, 72) || "Apply agent changes";
          committed = commitAllChanges(cwd, fallbackMsg);
        }

        if (committed) {
          addOutputLine(agentId, "✓ changes committed", "assistant");
          emitter.emit("output", {
            line: "✓ changes committed",
            stream: "stdout",
          });

          // Track the commit SHA on the user message that triggered this turn
          const commitSha = getHeadSha(cwd);
          const currentMsgId = (buf as any).currentUserMessageId;
          if (commitSha && currentMsgId) {
            setMessageCommitSha(currentMsgId, commitSha);
          }
        }
      } catch {
        // Best-effort — don't break the event flow
      }
    })();
  });

  proc.on("tool_call", (data: any) => {
    const buf = getBufferSync(agentId);
    const existing = buf.toolCalls.findIndex((t: any) => t.id === data.id);
    if (existing >= 0) {
      buf.toolCalls[existing] = data;
    } else {
      buf.toolCalls.push(data);
    }
    emitter.emit("tool_call", data);
  });

  proc.on("file_change", (data: any) => {
    const buf = getBufferSync(agentId);
    buf.fileChanges.push(data);
    emitter.emit("file_change", data);
  });

  proc.on("thinking", (data: any) => {
    emitter.emit("thinking", data);
  });

  proc.on("raw_event", (data: any) => {
    emitter.emit("raw_event", data);
  });

  proc.on("usage", (data: UsageData) => {
    const buf = getBufferSync(agentId);
    // Merge: -1 means "unchanged", keep previous value
    if (!buf.usage) {
      buf.usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalCost: 0 };
    }
    if (data.inputTokens >= 0) buf.usage.inputTokens = data.inputTokens;
    if (data.outputTokens >= 0) buf.usage.outputTokens = data.outputTokens;
    if (data.cacheReadTokens >= 0) buf.usage.cacheReadTokens = data.cacheReadTokens;
    if (data.cacheWriteTokens >= 0) buf.usage.cacheWriteTokens = data.cacheWriteTokens;
    if (data.totalCost >= 0) buf.usage.totalCost = data.totalCost;
    emitter.emit("usage", buf.usage);
  });

  proc.on("exit", () => {
    const buf = getBufferSync(agentId);
    buf.done = true;
    emitter.emit("exit");
  });

  proc.on("error", (data: any) => {
    const buf = getBufferSync(agentId);
    // Add error to buffer and persist
    addOutputLine(agentId, `error: ${data.message || "Unknown error"}`, "error");
    buf.done = true;
    emitter.emit("error", data);
  });
}

export async function createAgent(params: {
  name: string;
  engine?: EngineId;
  userId: string;
  branchName?: string;
  repoId?: string;
  autoName?: boolean;
}): Promise<string> {
  // Resolve repo info for worktree creation
  let repoOverride: { localPath: string; baseBranch: string } | undefined;
  if (params.repoId) {
    const repo = await prisma.repo.findUnique({ where: { id: params.repoId } });
    if (repo) {
      repoOverride = { localPath: repo.localPath, baseBranch: repo.baseBranch };
    }
  }

  const { worktreePath, branchName } = await createWorktree(
    params.name,
    params.branchName || params.name,
    repoOverride
  );

  // Configure git author in the worktree using the GitHub noreply email.
  // This ensures commits are attributed to the user's GitHub account,
  // which prevents Vercel deployment failures ("No GitHub account found").
  try {
    const githubUsername = await getSetting("github.username");
    const user = await prisma.user.findUnique({ where: { id: params.userId } });
    if (githubUsername) {
      const noreplyEmail = `${githubUsername}@users.noreply.github.com`;
      execSync(`git config user.email ${JSON.stringify(noreplyEmail)}`, { cwd: worktreePath });
      execSync(`git config user.name ${JSON.stringify(user?.name || githubUsername)}`, { cwd: worktreePath });
    }
  } catch {
    // Best-effort — don't block agent creation if this fails
  }

  const agent = await prisma.agent.create({
    data: {
      name: params.name,
      engine: params.engine || "anthropic",
      branchName,
      worktreePath,
      status: "IDLE",
      userId: params.userId,
      repoId: params.repoId || null,
      autoName: params.autoName || false,
    },
  });

  return agent.id;
}

/**
 * Create a lightweight subagent that shares its parent's worktree.
 * No git branch or worktree is created — it's just a DB record + engine process.
 */
export async function createSubagent(params: {
  name: string;
  parentAgentId: string;
  subagentType: SubagentType;
  userId: string;
  repoId?: string;
  worktreePath: string;
  branchName: string;
}): Promise<string> {
  const agent = await prisma.agent.create({
    data: {
      name: params.name,
      engine: "anthropic",
      branchName: params.branchName,
      worktreePath: params.worktreePath,
      status: "IDLE",
      userId: params.userId,
      repoId: params.repoId || null,
      parentAgentId: params.parentAgentId,
      subagentType: params.subagentType,
    },
  });

  return agent.id;
}


/**
 * Load enabled MCP server configurations from global settings.
 * Filters to only the servers in enabledMcps (if provided).
 */
async function loadMCPServers(
  enabledMcps?: string[]
): Promise<Record<string, MCPServerDef>> {
  const raw = await getSetting("mcp.servers");
  if (!raw) return {};
  try {
    const allServers: Record<string, MCPServerDef> = JSON.parse(raw);
    if (!enabledMcps || enabledMcps.length === 0) return {};
    // Filter to only enabled servers
    const result: Record<string, MCPServerDef> = {};
    for (const name of enabledMcps) {
      if (allServers[name] && !allServers[name].disabled) {
        result[name] = allServers[name];
      }
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Ensure an in-memory EngineProcess exists for the given agent.
 * Creates one lazily if needed — no DB status writes, no limit enforcement.
 */
async function ensureAgentProcess(
  agentId: string,
  enabledMcps?: string[]
): Promise<EngineProcess> {
  const existing = runningAgents.get(agentId);
  if (existing?.alive) return existing;

  const agent = await prisma.agent.findUniqueOrThrow({
    where: { id: agentId },
  });

  const engineId: EngineId = "anthropic";
  const engine = getEngine(engineId);
  const providerConfig = await loadProviderConfig();
  const mcpServers = await loadMCPServers(enabledMcps);

  const proc = await engine.spawn({
    cwd: agent.worktreePath,
    agentId: agent.id,
    agentName: agent.name,
    providerConfig,
    mcpServers,
    sessionId: agent.engineSessionId ?? undefined,
    userId: agent.userId,
    repoId: agent.repoId ?? undefined,
    parentAgentId: agent.parentAgentId ?? undefined,
    subagentType: agent.subagentType ?? undefined,
    enabledMcps,
    subagentsEnabled: !agent.parentAgentId,
  });

  runningAgents.set(agentId, proc);

  // Persist the engine session ID so conversations survive restarts
  await prisma.agent.update({
    where: { id: agentId },
    data: { engineSessionId: proc.sessionId ?? null },
  });

  // Restore conversation history from DB so the model has context
  // from prior turns after process recreation (HMR, server restart, etc.)
  if (proc.loadHistory) {
    try {
      const dbMessages = await prisma.message.findMany({
        where: { agentId },
        orderBy: { createdAt: "asc" },
        select: { role: true, content: true },
      });
      if (dbMessages.length > 0) {
        proc.loadHistory(dbMessages);
      }
    } catch (err) {
      console.error(`[agent-manager] Failed to restore history for ${agentId}:`, err);
    }
  }

  attachBufferListeners(agentId, proc);

  proc.on("exit", () => {
    runningAgents.delete(agentId);
  });

  return proc;
}

/**
 * Interrupt the current generation without stopping the agent.
 * The agent stays alive and can accept new prompts.
 */
export function interruptAgent(agentId: string): void {
  const proc = runningAgents.get(agentId);
  if (proc?.alive) {
    proc.interrupt();
  }
  const buf = getBufferSync(agentId);
  buf.done = true;
}

/**
 * Kill all running subagents of a parent agent and clean up their DB records.
 */
export async function killSubagents(parentAgentId: string): Promise<void> {
  const subagents = await prisma.agent.findMany({
    where: { parentAgentId },
  });
  for (const sub of subagents) {
    const subProc = runningAgents.get(sub.id);
    if (subProc) {
      subProc.kill();
      runningAgents.delete(sub.id);
    }
    // Clean up worktree if the subagent has one
    if (sub.worktreePath) {
      try {
        const { removeWorktree } = await import("./worktree-manager");
        await removeWorktree(sub.worktreePath);
      } catch {
        // Non-critical — worktree may already be cleaned up
      }
    }
  }
  if (subagents.length > 0) {
    await prisma.message.deleteMany({
      where: { agentId: { in: subagents.map((s) => s.id) } },
    });
    await prisma.agent.deleteMany({ where: { parentAgentId } });
  }
}

export async function deleteAgent(agentId: string): Promise<void> {
  // Kill and delete all subagents first
  const subagents = await prisma.agent.findMany({
    where: { parentAgentId: agentId },
  });
  for (const sub of subagents) {
    const subProc = runningAgents.get(sub.id);
    if (subProc) {
      subProc.kill();
      runningAgents.delete(sub.id);
    }
    // Subagents share the parent worktree — don't remove it
    await prisma.agent.delete({ where: { id: sub.id } }).catch(() => {});
  }

  // Kill in-memory process if running
  const proc = runningAgents.get(agentId);
  if (proc) {
    proc.kill();
    runningAgents.delete(agentId);
  }

  const agent = await prisma.agent.findUnique({ where: { id: agentId } });
  if (agent) {
    // Only remove worktree for top-level agents (subagents share the parent's)
    if (!agent.parentAgentId) {
      await removeWorktree(agent.worktreePath).catch(() => {});
    }
    await prisma.agent.delete({ where: { id: agentId } });
  }
}

export function getRunningProcess(agentId: string): EngineProcess | undefined {
  const proc = runningAgents.get(agentId);
  return proc?.alive ? proc : undefined;
}

/**
 * Kept for API compatibility with routes that call it.
 * MCP servers are now connected during engine spawn via ensureAgentProcess().
 */
export async function ensureFreshMcpConfig(_agentId: string): Promise<void> {
  // MCP servers are connected at engine spawn time
}

export async function sendPromptToAgent(
  agentId: string,
  message: string,
  model?: string,
  mode?: "plan" | "build",
  enabledMcps?: string[],
  images?: Array<{ data: string; media_type: string }>
): Promise<void> {
  // Lazily create process if not running
  const proc = getRunningProcess(agentId) ?? await ensureAgentProcess(agentId, enabledMcps);

  // Refresh provider config (picks up re-saved API keys without restarting)
  if (proc.updateProviders) {
    try {
      const config = await loadProviderConfig();
      const providers = (config as any).providers || [];
      proc.updateProviders(providers, (config as any).defaultModel);
    } catch {
      // Best-effort — runAgentLoop will report the error if keys are still broken
    }
  }

  const engine = getEngine("anthropic");

  // Engines throw if the prompt cannot be delivered.
  engine.sendPrompt(proc, message, model, mode, images);

  // Track last interaction time for sort-by-last-used & concurrent limit
  await prisma.agent
    .update({ where: { id: agentId }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  // Mark the buffer as not-done so the frontend knows we're generating.
  // The route handler already called resetBufferForNewTurn() before this,
  // so outputLines history is preserved.
  const buf = getBufferSync(agentId);
  buf.done = false;
}

export async function pushAgentBranch(agentId: string): Promise<void> {
  const agent = await prisma.agent.findUniqueOrThrow({
    where: { id: agentId },
    include: { repo: true },
  });

  // Safety-net: commit any uncommitted changes before pushing so the PR
  // is never empty. The auto-commit in the message listener usually
  // handles this, but this covers edge cases (e.g. manual file edits).
  commitAllChanges(agent.worktreePath, "Apply agent changes");

  const repoOverride = agent.repo
    ? { owner: agent.repo.owner, repoName: agent.repo.repoName }
    : undefined;
  await pushBranch(agent.worktreePath, repoOverride);
}

/**
 * Helper to get the RepoContext for an agent's repo (for GitHub API calls).
 */
export async function getAgentRepoContext(
  agentId: string
): Promise<{ owner: string; repoName: string; baseBranch: string } | undefined> {
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    include: { repo: true },
  });
  if (!agent?.repo) return undefined;
  return {
    owner: agent.repo.owner,
    repoName: agent.repo.repoName,
    baseBranch: agent.repo.baseBranch,
  };
}