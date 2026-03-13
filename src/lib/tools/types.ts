import type Anthropic from "@anthropic-ai/sdk";

/** Anthropic-format tool definition */
export type ToolDefinition = Anthropic.Tool;

/** Result returned from executing a tool */
export interface ToolResult {
  output: string;
  isError?: boolean;
  /** If the tool modified a file, include old/new content for the UI diff */
  fileChange?: {
    filePath: string;
    oldContent: string;
    newContent: string;
  };
}

/** Context passed to every tool execution */
export interface ToolContext {
  /** Working directory (agent worktree path) — all paths are sandboxed here */
  cwd: string;
  signal?: AbortSignal;
  /** Agent ID — used by GitHub tools to resolve repo context */
  agentId?: string;
  /** User ID — needed for subagent creation */
  userId?: string;
  /** Repo ID — needed for subagent creation */
  repoId?: string;
  /** If set, this agent is a subagent and cannot spawn its own subagents */
  parentAgentId?: string;
  /** Current model compound ID — inherited by subagents */
  model?: string;
  /** Enabled MCP server names — inherited by subagents */
  enabledMcps?: string[];
  /** Whether subagent tools are enabled */
  subagentsEnabled?: boolean;
}
