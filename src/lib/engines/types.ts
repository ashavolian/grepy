import { EventEmitter } from "events";

export type EngineId = "anthropic";

export interface SpawnOpts {
  cwd: string;
  agentId: string;
  agentName?: string;
  mcpConfigPath?: string;
  providerConfig?: Record<string, unknown>;
  /** Global MCP servers from Settings (keyed by server name) */
  mcpServers?: Record<string, {
    command?: string;
    args?: string[];
    url?: string;
    env?: Record<string, string>;
    disabled?: boolean;
  }>;
  /** Engine-specific session ID to resume a previous conversation */
  sessionId?: string;
  /** GitHub access token from browser OAuth sign-in */
  githubToken?: string;
  /** User ID — flows to ToolContext for subagent spawning */
  userId?: string;
  /** Repo ID — flows to ToolContext for subagent spawning */
  repoId?: string;
  /** If this agent is a subagent, the parent agent's ID */
  parentAgentId?: string;
  /** Subagent type: "task" | "explorer" */
  subagentType?: string;
  /** Enabled MCP server names — flows to ToolContext */
  enabledMcps?: string[];
  /** Whether subagent tools are enabled */
  subagentsEnabled?: boolean;
}

export interface EngineProcess extends EventEmitter {
  id: string;
  engineId: EngineId;
  pid: number | null;
  alive: boolean;
  /** Engine-specific session ID for persistence across restarts */
  sessionId?: string;
  kill(): void;
  /** Interrupt the current generation without killing the whole agent */
  interrupt(): void;
  /** Update provider configs at runtime (e.g. after API key change) */
  updateProviders?(providers: unknown[], defaultModel?: string): void;
  /** Remove the last user turn (user message + all assistant/tool responses) from history */
  undoLastTurn?(): void;
  /** Truncate history to keep only the first N user turns */
  undoToTurn?(keepUserTurns: number): void;
  /** Restore conversation history from persisted DB messages */
  loadHistory?(messages: { role: string; content: string }[]): void;
}

export type EngineEventMap = {
  message: { content: string; isGenerating: boolean };
  output: { line: string; stream: "stdout" | "stderr" };
  tool_call: {
    id: string;
    name: string;
    args: Record<string, unknown>;
    status: "pending" | "running" | "completed" | "failed";
    result?: string;
  };
  file_change: {
    changeId: string;
    filePath: string;
    oldContent: string;
    newContent: string;
    toolName: string;
  };
  status: { model?: string; provider?: string; cwd?: string };
  error: { message: string; code?: string };
  exit: { code: number | null; signal: string | null };
  /** Thinking/reasoning content from the model */
  thinking: { content: string; isThinking: boolean };
  /** Raw events from the engine - contains full event payload for debugging/display */
  raw_event: {
    type: string;
    payload: Record<string, unknown>;
    timestamp: number;
  };
  /** Token usage and cost data from the engine */
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    totalCost: number;
  };
};

export type EngineEvent = keyof EngineEventMap;

export interface CodingEngine {
  id: EngineId;
  name: string;
  description: string;
  isAvailable(): Promise<boolean>;
  spawn(opts: SpawnOpts): Promise<EngineProcess>;
  sendPrompt(proc: EngineProcess, message: string, model?: string, mode?: "plan" | "build", images?: Array<{ data: string; media_type: string }>): void;
}
