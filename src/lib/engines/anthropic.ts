import { EventEmitter } from "events";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type {
  CodingEngine,
  EngineProcess,
  EngineId,
  SpawnOpts,
} from "./types";
import { TOOL_DEFINITIONS, executeTool } from "../tools";
import type { ToolDefinition, ToolContext } from "../tools";
import type { ProviderDef } from "../provider-models";
import { MCPManager, type MCPServerDef } from "../mcp-client";

// ---------------------------------------------------------------------------
// Plan mode config
// ---------------------------------------------------------------------------
const READ_ONLY_TOOLS = new Set([
  "read_file",
  "list_directory",
  "search_files",
  "glob_files",
  "github_get_pr",
  "github_get_pr_comments",
  "github_get_pr_reviews",
  "github_get_pr_review_comments",
  "github_get_pr_files",
  "github_get_pr_checks",
  // Subagent tools available in plan mode (explorers are read-only)
  "spawn_explorer",
]);

// Tools that only subagent-capable (top-level) agents can use
const SUBAGENT_TOOLS = new Set([
  "spawn_subagent",
  "spawn_explorer",
]);

const PLAN_MODE_SUFFIX =
  "\n\nIMPORTANT: You are in PLAN mode. Do NOT create, edit, or delete any files. Only read and discuss. Outline your approach clearly before any code is written.";

// ---------------------------------------------------------------------------
// OpenRouter generation cost lookup
// ---------------------------------------------------------------------------
// Cache of model ID → pricing fetched from OpenRouter at runtime
const openRouterPricingCache = new Map<string, { prompt: number; completion: number }>();
// Pending fetches so we don't duplicate requests
const openRouterPricingPending = new Map<string, Promise<{ prompt: number; completion: number } | null>>();

/**
 * Fetch real pricing from OpenRouter's model endpoint.
 * Returns per-token pricing (not per-million).
 */
async function fetchOpenRouterPricing(
  modelId: string,
): Promise<{ prompt: number; completion: number } | null> {
  const cached = openRouterPricingCache.get(modelId);
  if (cached) return cached;

  // Avoid duplicate fetches
  const pending = openRouterPricingPending.get(modelId);
  if (pending) return pending;

  const promise = (async () => {
    try {
      const res = await fetch(`https://openrouter.ai/api/v1/models`);
      if (!res.ok) return null;
      const data = await res.json();
      // Cache ALL models from the response while we have it
      for (const m of data.data || []) {
        if (m.pricing?.prompt && m.pricing?.completion) {
          const p = {
            prompt: parseFloat(m.pricing.prompt),
            completion: parseFloat(m.pricing.completion),
          };
          openRouterPricingCache.set(m.id, p);
        }
      }
      return openRouterPricingCache.get(modelId) || null;
    } catch {
      return null;
    } finally {
      openRouterPricingPending.delete(modelId);
    }
  })();

  openRouterPricingPending.set(modelId, promise);
  return promise;
}

/**
 * Fetch actual cost for a completed OpenRouter generation.
 * Uses the /api/v1/generation endpoint with the generation ID.
 * Retries once after a short delay since stats may not be immediately available.
 */
async function fetchOpenRouterGenerationCost(
  generationId: string,
  apiKey: string,
): Promise<number | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 500));
      const res = await fetch(
        `https://openrouter.ai/api/v1/generation?id=${encodeURIComponent(generationId)}`,
        { headers: { Authorization: `Bearer ${apiKey}` } },
      );
      if (!res.ok) continue;
      const data = await res.json();
      const cost = data.data?.total_cost;
      if (typeof cost === "number") return cost;
    } catch {
      continue;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Anthropic published billing rates (per million tokens, USD)
// These are the actual prices from Anthropic's API pricing page.
// ---------------------------------------------------------------------------
const ANTHROPIC_PRICING: Record<string, { input: number; output: number }> = {
  "claude-opus-4-20250514": { input: 15, output: 75 },
  "claude-sonnet-4-20250514": { input: 3, output: 15 },
  "claude-haiku-4-20250514": { input: 0.8, output: 4 },
  "claude-3-5-haiku-20241022": { input: 0.8, output: 4 },
};

function anthropicCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number {
  const pricing =
    ANTHROPIC_PRICING[model] ||
    Object.entries(ANTHROPIC_PRICING).find(([k]) =>
      model.startsWith(k.replace(/-\d{8}$/, "")),
    )?.[1];
  if (!pricing) return 0;
  return (
    (inputTokens / 1_000_000) * pricing.input +
    (outputTokens / 1_000_000) * pricing.output
  );
}

// ---------------------------------------------------------------------------
// System prompt
// ---------------------------------------------------------------------------
function buildSystemPrompt(agentName?: string, cwd?: string, opts?: { isSubagent?: boolean; subagentType?: string }): string {
  if (opts?.isSubagent) {
    const typeLabel = opts.subagentType === "explorer" ? "explorer" : "task";
    return `You are a ${typeLabel} subagent. You help the parent agent by ${
      typeLabel === "explorer"
        ? "investigating the codebase and reporting findings"
        : "making targeted code changes"
    }.

Working directory: ${cwd || "(unknown)"}

Guidelines:
${typeLabel === "explorer" ? `- You have READ-ONLY access. Use read_file, search_files, glob_files, and list_directory.
- Be thorough but concise. Summarize what you find in a clear, structured way.
- Focus on the specific area you were asked to investigate.` : `- Only modify the files you were specifically assigned. Do NOT touch other files.
- Read files before editing them to understand the existing code.
- Use edit_file for targeted changes (search & replace) rather than rewriting entire files.
- Do NOT commit or run git commands — the parent agent handles that.
- Do NOT run builds, tests, or long-running commands unless specifically asked.
- Be concise. Report what you changed and any issues you found.`}`;
  }

  return `You are ${agentName || "an AI coding assistant"}, a skilled software engineer. You help users by reading, writing, and editing code in their repository.

Working directory: ${cwd || "(unknown)"}

Guidelines:
- Read files before editing them to understand the existing code.
- Use edit_file for targeted changes (search & replace) rather than rewriting entire files.
- When creating new files, use write_file.
- Use search_files or glob_files to explore the codebase before making changes.
- Use execute_command for running tests, builds, git operations, etc.
- Be concise in your responses. Explain what you changed and why.
- If a task is unclear, ask for clarification rather than guessing.
- After completing all changes for a task, commit your work using execute_command with: git add -A && git commit -m "descriptive message". Use a clear commit message summarizing what you changed. Always commit before reporting that you're done.

Subagent tools:
- Use spawn_explorer for parallel read-only investigation of different parts of the codebase. Explorers are fast and lightweight — prefer them for research/planning.
- Use spawn_subagent for parallel file edits in non-overlapping areas. Assign specific files/directories to each subagent to avoid conflicts.
- Spawn tools BLOCK until the subagent completes and returns its result. Call multiple spawn tools in a single response to run them in parallel.
- Subagents share your working directory — coordinate to avoid editing the same files.`;
}

// ---------------------------------------------------------------------------
// Tool format conversion for OpenAI-compat APIs
// ---------------------------------------------------------------------------
function toOpenAITools(
  defs: ToolDefinition[],
  mode?: "plan" | "build"
): OpenAI.Chat.Completions.ChatCompletionTool[] {
  const filtered = mode === "plan"
    ? defs.filter((d) => READ_ONLY_TOOLS.has(d.name))
    : defs;

  return filtered.map((d) => ({
    type: "function" as const,
    function: {
      name: d.name,
      description: d.description,
      parameters: d.input_schema as Record<string, unknown>,
    },
  }));
}

// ---------------------------------------------------------------------------
// Message history conversion
// ---------------------------------------------------------------------------
type OpenAIMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

// ---------------------------------------------------------------------------
// AnthropicProcess — implements EngineProcess
// ---------------------------------------------------------------------------
let processCounter = 0;

class AnthropicProcess extends EventEmitter implements EngineProcess {
  id: string;
  engineId: EngineId = "anthropic";
  pid: number | null = null;
  alive = false;
  sessionId?: string;

  // Provider type and clients
  private providerType: "anthropic" | "openai-compat" = "anthropic";
  private anthropicClient?: Anthropic;
  private openaiClient?: OpenAI;

  // Conversation histories (Anthropic and OpenAI formats)
  private anthropicHistory: Anthropic.MessageParam[] = [];
  private openaiHistory: OpenAIMessage[] = [];

  private systemPrompt = "";
  private abortController: AbortController | null = null;
  private defaultModel = "Anthropic::claude-sonnet-4-20250514";
  private toolContext!: ToolContext;
  private totalInputTokens = 0;
  private totalOutputTokens = 0;
  private totalCacheReadTokens = 0;
  private totalCacheWriteTokens = 0;
  private totalCost = 0;

  // Provider configs for runtime lookup
  private providers: (ProviderDef & { apiKey: string })[] = [];

  // MCP server management
  private mcpManager = new MCPManager();
  private mcpToolDefs: ToolDefinition[] = [];
  private mcpReady: Promise<void> = Promise.resolve();

  // Subagent tracking
  private _isSubagent = false;
  private _subagentType?: string;

  constructor() {
    super();
    this.id = `anthropic-${++processCounter}`;
    this.setMaxListeners(20);
  }

  start(opts: SpawnOpts): void {
    const config = opts.providerConfig as any;

    // New multi-provider config format
    if (config?.providers && Array.isArray(config.providers)) {
      this.providers = config.providers;
      this.defaultModel = config.defaultModel || "Anthropic::claude-sonnet-4-20250514";

      // Initialize default provider client
      const { parseModelId } = require("../provider-models");
      const { providerName } = parseModelId(this.defaultModel);
      const defaultProvider = this.providers.find((p) => p.name === providerName)
        || this.providers[0];

      if (defaultProvider) {
        this._initClient(defaultProvider);
      }
    } else {
      // No multi-provider config — either legacy single-key or missing entirely
      const apiKey = config?.apiKey as string || "";
      if (!apiKey) {
        throw new Error(
          "No API key configured. Add a provider and API key in Settings."
        );
      }
      this.providers = [{ name: "Anthropic", type: "anthropic", apiKey }];
      this.providerType = "anthropic";
      this.anthropicClient = new Anthropic({ apiKey });
      this.defaultModel = config?.defaultModel || "Anthropic::claude-sonnet-4-20250514";
    }

    this._isSubagent = !!opts.parentAgentId;
    this._subagentType = opts.subagentType;

    this.systemPrompt = buildSystemPrompt(opts.agentName, opts.cwd, {
      isSubagent: this._isSubagent,
      subagentType: this._subagentType,
    });
    this.toolContext = {
      cwd: opts.cwd,
      agentId: opts.agentId,
      userId: opts.userId,
      repoId: opts.repoId,
      parentAgentId: opts.parentAgentId,
      model: undefined, // Set per-prompt in runAgentLoop
      enabledMcps: opts.enabledMcps,
      subagentsEnabled: opts.subagentsEnabled,
    };
    this.alive = true;

    if (opts.sessionId) {
      this.sessionId = opts.sessionId;
    } else {
      this.sessionId = this.id;
    }

    // Connect to MCP servers — awaited before first prompt in runAgentLoop
    if (opts.mcpServers && Object.keys(opts.mcpServers).length > 0) {
      this.mcpReady = this._connectMCPServers(opts.mcpServers);
    }
  }

  private async _connectMCPServers(servers: Record<string, MCPServerDef>): Promise<void> {
    try {
      const { connected, failed } = await this.mcpManager.connectServers(servers);
      if (connected.length > 0) {
        this.mcpToolDefs = this.mcpManager.getAllToolDefinitions().map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.input_schema,
        })) as ToolDefinition[];
        console.log(`[mcp] ${this.mcpToolDefs.length} MCP tools available from: ${connected.join(", ")}`);
      }
      for (const f of failed) {
        console.error(`[mcp] Failed: ${f.name} — ${f.error}`);
      }
    } catch (err: any) {
      console.error(`[mcp] Error connecting to MCP servers:`, err.message);
    }
  }

  private _initClient(provider: ProviderDef & { apiKey: string }): void {
    this.providerType = provider.type;
    if (provider.type === "anthropic") {
      this.anthropicClient = new Anthropic({ apiKey: provider.apiKey });
    } else {
      this.openaiClient = new OpenAI({
        apiKey: provider.apiKey || "ollama", // Ollama doesn't need a real key
        baseURL: provider.baseUrl,
      });
    }
  }

  private _getProviderForModel(compoundModel: string): {
    provider: ProviderDef & { apiKey: string };
    rawModelId: string;
  } | null {
    const { parseModelId } = require("../provider-models");
    const { providerName, modelId } = parseModelId(compoundModel);
    const provider = this.providers.find((p) => p.name === providerName);
    if (!provider) return null;
    return { provider, rawModelId: modelId };
  }

  kill(): void {
    this.abortController?.abort();
    this.alive = false;
    this.mcpManager.disconnectAll();
    this.emit("exit", { code: 0, signal: null });
  }

  interrupt(): void {
    this.abortController?.abort();
  }

  /**
   * Remove the last user turn from conversation history.
   * Finds the last top-level user message (not tool results) and removes
   * everything from that point onward.
   */
  undoLastTurn(): void {
    this.undoToTurn(undefined);
  }

  /**
   * Truncate conversation history to keep only the first `keepUserTurns`
   * user turns. If undefined, removes just the last turn (same as undoLastTurn).
   */
  undoToTurn(keepUserTurns?: number): void {
    // Anthropic history
    if (keepUserTurns === undefined) {
      // Remove last user turn only
      for (let i = this.anthropicHistory.length - 1; i >= 0; i--) {
        const msg = this.anthropicHistory[i];
        if (msg.role === "user") {
          this.anthropicHistory.splice(i);
          break;
        }
      }
    } else {
      // Count user messages and truncate at the right point
      let userCount = 0;
      for (let i = 0; i < this.anthropicHistory.length; i++) {
        const msg = this.anthropicHistory[i];
        if (msg.role === "user") {
          userCount++;
          if (userCount > keepUserTurns) {
            this.anthropicHistory.splice(i);
            break;
          }
        }
      }
      if (keepUserTurns === 0) {
        this.anthropicHistory.length = 0;
      }
    }

    // OpenAI history
    if (keepUserTurns === undefined) {
      for (let i = this.openaiHistory.length - 1; i >= 0; i--) {
        if (this.openaiHistory[i].role === "user") {
          this.openaiHistory.splice(i);
          break;
        }
      }
    } else {
      let userCount = 0;
      for (let i = 0; i < this.openaiHistory.length; i++) {
        if (this.openaiHistory[i].role === "user") {
          userCount++;
          if (userCount > keepUserTurns) {
            this.openaiHistory.splice(i);
            break;
          }
        }
      }
      if (keepUserTurns === 0) {
        this.openaiHistory.length = 0;
      }
    }
  }

  updateProviders(
    providers: (ProviderDef & { apiKey: string })[],
    defaultModel?: string
  ): void {
    this.providers = providers;
    if (defaultModel) this.defaultModel = defaultModel;
    // Re-init client for the default provider
    const { parseModelId } = require("../provider-models");
    const { providerName } = parseModelId(this.defaultModel);
    const defaultProvider = this.providers.find((p) => p.name === providerName) || this.providers[0];
    if (defaultProvider) this._initClient(defaultProvider);
  }

  /**
   * Restore conversation history from persisted DB messages.
   * Called when an engine process is recreated (HMR, server restart, etc.)
   * to give the model context from prior turns.
   */
  loadHistory(messages: { role: string; content: string }[]): void {
    // Only restore if the history is currently empty (fresh process)
    if (this.anthropicHistory.length > 0 || this.openaiHistory.length > 0) return;

    // Filter to user and assistant messages only — skip system/error/meta
    for (const msg of messages) {
      if (msg.role === "user") {
        this.anthropicHistory.push({ role: "user", content: msg.content });
        this.openaiHistory.push({ role: "user", content: msg.content });
      } else if (msg.role === "assistant" && msg.content && !msg.content.startsWith("<!--meta:")) {
        this.anthropicHistory.push({ role: "assistant", content: [{ type: "text", text: msg.content }] });
        this.openaiHistory.push({ role: "assistant", content: msg.content });
      }
    }

    if (this.anthropicHistory.length > 0) {
      console.log(`[engine] Restored ${this.anthropicHistory.length} messages from DB`);
    }
  }

  async runAgentLoop(userMessage: string, model?: string, mode?: "plan" | "build", images?: Array<{ data: string; media_type: string }>): Promise<void> {
    if (!this.alive) return;

    // Ensure MCP servers are connected before first API call
    await this.mcpReady;

    const compoundModel = model || this.defaultModel;
    const providerResult = this._getProviderForModel(compoundModel);

    // Determine provider for this model
    let activeProvider: (ProviderDef & { apiKey: string }) | undefined;
    let rawModelId: string;

    if (providerResult) {
      activeProvider = providerResult.provider;
      rawModelId = providerResult.rawModelId;
    } else {
      // Fallback: use first provider, treat model as raw ID
      activeProvider = this.providers[0];
      rawModelId = compoundModel.includes("::")
        ? compoundModel.slice(compoundModel.indexOf("::") + 2)
        : compoundModel;
    }

    if (!activeProvider) {
      this.emit("error", { message: "No provider configured" });
      return;
    }

    if (!activeProvider.apiKey) {
      this.emit("error", {
        message: `No API key configured for provider "${activeProvider.name}". Set it in Settings.`,
      });
      return;
    }

    // Switch client if needed
    if (activeProvider.name !== this._currentProviderName()) {
      this._initClient(activeProvider);
    }

    // Update tool context with current model so subagents inherit it
    this.toolContext.model = compoundModel;

    // Build effective system prompt
    const effectiveSystem = mode === "plan"
      ? this.systemPrompt + PLAN_MODE_SUFFIX
      : this.systemPrompt;

    this.abortController = new AbortController();

    try {
      if (this.providerType === "anthropic") {
        await this._runAnthropicLoop(userMessage, rawModelId, effectiveSystem, mode, images);
      } else {
        await this._runOpenAILoop(userMessage, rawModelId, effectiveSystem, mode, images);
      }
      this.emit("done");
    } catch (err: any) {
      if (err.name === "AbortError" || this.abortController?.signal.aborted) {
        this.emit("message", { content: "", isGenerating: false });
        this.emit("done");
        return;
      }
      const errorMessage = err.message || "API error";
      this.emit("error", { message: errorMessage });
    }
  }

  private _currentProviderName(): string {
    if (this.providerType === "anthropic") return "Anthropic";
    // For OpenAI-compat, find matching provider by baseURL
    const baseURL = (this.openaiClient as any)?.baseURL || "";
    return this.providers.find((p) => p.baseUrl === baseURL)?.name || "";
  }

  // ---------------------------------------------------------------------------
  // Anthropic SDK agentic loop
  // ---------------------------------------------------------------------------
  private async _runAnthropicLoop(
    userMessage: string,
    rawModelId: string,
    systemPrompt: string,
    mode?: "plan" | "build",
    images?: Array<{ data: string; media_type: string }>
  ): Promise<void> {
    if (!this.anthropicClient) {
      throw new Error("Anthropic client not initialized");
    }

    // Add user message to history (with optional image blocks)
    if (images && images.length > 0) {
      const contentBlocks: Anthropic.ContentBlockParam[] = images.map((img) => ({
        type: "image" as const,
        source: {
          type: "base64" as const,
          media_type: img.media_type as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
          data: img.data,
        },
      }));
      if (userMessage) {
        contentBlocks.push({ type: "text" as const, text: userMessage });
      }
      this.anthropicHistory.push({ role: "user", content: contentBlocks });
    } else {
      this.anthropicHistory.push({ role: "user", content: userMessage });
    }

    const supportsThinking =
      rawModelId.includes("opus") ||
      rawModelId.includes("sonnet-4") ||
      rawModelId.includes("claude-4");

    // Filter tools: plan mode gets read-only tools; subagents lose subagent tools
    let builtinTools = mode === "plan"
      ? (TOOL_DEFINITIONS as Anthropic.Tool[]).filter((t: any) =>
          READ_ONLY_TOOLS.has(t.name)
        )
      : (TOOL_DEFINITIONS as Anthropic.Tool[]);
    if (this._isSubagent) {
      builtinTools = builtinTools.filter((t: any) => !SUBAGENT_TOOLS.has(t.name));
    }
    // Filter out subagent tools if the feature is disabled globally
    if (!this.toolContext.subagentsEnabled) {
      builtinTools = builtinTools.filter((t: any) => !SUBAGENT_TOOLS.has(t.name));
    }
    const tools = [...builtinTools, ...(this.mcpToolDefs as Anthropic.Tool[])];

    let accumulatedText = "";
    let accumulatedThinking = "";

    while (true) {
      if (!this.alive || this.abortController!.signal.aborted) break;

      const requestParams: Anthropic.MessageCreateParamsNonStreaming = {
        model: rawModelId,
        max_tokens: supportsThinking ? 16000 : 8192,
        system: systemPrompt,
        tools,
        messages: this.anthropicHistory,
        ...(supportsThinking
          ? { thinking: { type: "enabled" as const, budget_tokens: 10000 } }
          : {}),
      };

      const stream = this.anthropicClient.messages.stream(requestParams, {
        signal: this.abortController!.signal,
      });

      stream.on("text", (text) => {
        accumulatedText += text;
        this.emit("message", { content: accumulatedText, isGenerating: true });
      });

      const message = await stream.finalMessage();

      // Process thinking blocks
      for (const block of message.content) {
        if (block.type === "thinking") {
          accumulatedThinking += (block as any).thinking;
          this.emit("thinking", { content: accumulatedThinking, isThinking: false });
        }
      }

      // Always signal generation complete for this iteration — even if
      // accumulatedText is empty (e.g. model ended after a tool call with
      // no follow-up text).  The client uses this to clear isGenerating.
      this.emit("message", { content: accumulatedText, isGenerating: false });
      accumulatedText = "";

      // Track usage
      if (message.usage) {
        this.totalInputTokens += message.usage.input_tokens;
        this.totalOutputTokens += message.usage.output_tokens;
        const cacheRead = (message.usage as any).cache_read_input_tokens || 0;
        const cacheCreate = (message.usage as any).cache_creation_input_tokens || 0;
        this.totalCacheReadTokens += cacheRead;
        this.totalCacheWriteTokens += cacheCreate;
        this.totalCost = anthropicCost(rawModelId, this.totalInputTokens, this.totalOutputTokens);
        this.emit("usage", {
          inputTokens: this.totalInputTokens,
          outputTokens: this.totalOutputTokens,
          cacheReadTokens: this.totalCacheReadTokens,
          cacheWriteTokens: this.totalCacheWriteTokens,
          totalCost: this.totalCost,
        });
      }

      this.anthropicHistory.push({ role: "assistant", content: message.content });

      const toolUseBlocks = message.content.filter((b) => b.type === "tool_use");
      if (toolUseBlocks.length === 0 || message.stop_reason === "end_turn") break;

      // Signal that the agent is still working (executing tools before next turn)
      this.emit("message", { content: "", isGenerating: true });

      // Execute tools — run subagent spawns in parallel, others sequentially
      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      const subagentBlocks = toolUseBlocks.filter((b: any) =>
        b.name === "spawn_subagent" || b.name === "spawn_explorer"
      );
      const otherBlocks = toolUseBlocks.filter((b: any) =>
        b.name !== "spawn_subagent" && b.name !== "spawn_explorer"
      );

      // Run non-subagent tools first (sequentially)
      for (const toolBlock of otherBlocks) {
        if (!this.alive || this.abortController!.signal.aborted) break;
        const tb = toolBlock as any;
        const toolResult = await this._executeTool(tb.id, tb.name, tb.input);
        toolResults.push({
          type: "tool_result",
          tool_use_id: tb.id,
          content: toolResult.output.slice(0, 50000),
          is_error: toolResult.isError || false,
        });
      }

      // Run subagent spawns in parallel
      if (subagentBlocks.length > 0 && this.alive && !this.abortController!.signal.aborted) {
        const subagentResults = await Promise.all(
          subagentBlocks.map(async (toolBlock: any) => {
            const tb = toolBlock;
            const toolResult = await this._executeTool(tb.id, tb.name, tb.input);
            return {
              type: "tool_result" as const,
              tool_use_id: tb.id,
              content: toolResult.output.slice(0, 50000),
              is_error: toolResult.isError || false,
            };
          })
        );
        toolResults.push(...subagentResults);
      }

      this.anthropicHistory.push({ role: "user", content: toolResults });
      accumulatedText = "";
      accumulatedThinking = "";
    }
  }

  // ---------------------------------------------------------------------------
  // OpenAI-compat SDK agentic loop
  // ---------------------------------------------------------------------------
  private async _runOpenAILoop(
    userMessage: string,
    rawModelId: string,
    systemPrompt: string,
    mode?: "plan" | "build",
    images?: Array<{ data: string; media_type: string }>
  ): Promise<void> {
    if (!this.openaiClient) {
      throw new Error("OpenAI-compat client not initialized");
    }

    // Detect provider for cost tracking
    const activeProvider = this.providers.find(
      (p) => p.baseUrl === (this.openaiClient as any)?.baseURL,
    ) || this.providers[0];
    const isOpenRouter = activeProvider?.baseUrl?.includes("openrouter.ai") ?? false;

    // Pre-fetch OpenRouter pricing for this model (non-blocking)
    if (isOpenRouter) {
      fetchOpenRouterPricing(rawModelId).catch(() => {});
    }

    // Add user message to history (with optional image blocks)
    if (images && images.length > 0) {
      const contentParts: Array<{ type: string; text?: string; image_url?: { url: string } }> = images.map((img) => ({
        type: "image_url",
        image_url: { url: `data:${img.media_type};base64,${img.data}` },
      }));
      if (userMessage) {
        contentParts.push({ type: "text", text: userMessage });
      }
      this.openaiHistory.push({ role: "user", content: contentParts as any });
    } else {
      this.openaiHistory.push({ role: "user", content: userMessage });
    }

    // Build system message (only once at conversation start or update)
    const messagesWithSystem: OpenAIMessage[] = [
      { role: "system", content: systemPrompt },
      ...this.openaiHistory,
    ];


    let allDefs = [...TOOL_DEFINITIONS, ...this.mcpToolDefs];
    if (this._isSubagent) {
      allDefs = allDefs.filter((d) => !SUBAGENT_TOOLS.has(d.name));
    }
    // Filter out subagent tools if the feature is disabled globally
    if (!this.toolContext.subagentsEnabled) {
      allDefs = allDefs.filter((d) => !SUBAGENT_TOOLS.has(d.name));
    }
    const tools = toOpenAITools(allDefs, mode);

    while (true) {
      if (!this.alive || this.abortController!.signal.aborted) break;

      const stream = await this.openaiClient.chat.completions.create(
        {
          model: rawModelId,
          messages: messagesWithSystem,
          tools: tools.length > 0 ? tools : undefined,
          tool_choice: tools.length > 0 ? "auto" : undefined,
          stream: true,
        },
        { signal: this.abortController!.signal }
      );

      let accumulatedText = "";
      const toolCallAccumulators: Map<number, {
        id: string;
        name: string;
        arguments: string;
      }> = new Map();

      let finishReason: string | null = null;
      let generationId: string | null = null;
      let iterInputTokens = 0;
      let iterOutputTokens = 0;

      for await (const chunk of stream) {
        if (!this.alive || this.abortController!.signal.aborted) break;

        // Capture generation ID (OpenRouter returns "gen-xxx" style IDs)
        if (chunk.id && !generationId) {
          generationId = chunk.id;
        }

        // Track usage from streaming chunks (some providers include it)
        if (chunk.usage) {
          iterInputTokens = chunk.usage.prompt_tokens || 0;
          iterOutputTokens = chunk.usage.completion_tokens || 0;
        }

        const choice = chunk.choices[0];
        if (!choice) continue;

        finishReason = choice.finish_reason || finishReason;
        const delta = choice.delta;

        // Text content
        if (delta.content) {
          accumulatedText += delta.content;
          this.emit("message", { content: accumulatedText, isGenerating: true });
        }

        // Tool call deltas
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index;
            if (!toolCallAccumulators.has(idx)) {
              toolCallAccumulators.set(idx, {
                id: tc.id || `call_${idx}`,
                name: tc.function?.name || "",
                arguments: "",
              });
            }
            const acc = toolCallAccumulators.get(idx)!;
            if (tc.id) acc.id = tc.id;
            if (tc.function?.name) acc.name = tc.function.name;
            if (tc.function?.arguments) acc.arguments += tc.function.arguments;
          }
        }
      }

      // Accumulate token counts
      this.totalInputTokens += iterInputTokens;
      this.totalOutputTokens += iterOutputTokens;

      // Resolve actual cost after stream completes
      if (isOpenRouter && generationId && activeProvider) {
        // Try to get the real cost from OpenRouter's generation endpoint
        const realCost = await fetchOpenRouterGenerationCost(
          generationId,
          activeProvider.apiKey,
        );
        if (realCost !== null) {
          this.totalCost += realCost;
        } else {
          // Fall back to OpenRouter's published per-token pricing
          const pricing = await fetchOpenRouterPricing(rawModelId);
          if (pricing && iterInputTokens > 0) {
            this.totalCost +=
              iterInputTokens * pricing.prompt +
              iterOutputTokens * pricing.completion;
          }
        }
      }

      // Always emit usage if we have any data
      if (this.totalInputTokens > 0 || this.totalOutputTokens > 0 || this.totalCost > 0) {
        this.emit("usage", {
          inputTokens: this.totalInputTokens,
          outputTokens: this.totalOutputTokens,
          cacheReadTokens: this.totalCacheReadTokens,
          cacheWriteTokens: this.totalCacheWriteTokens,
          totalCost: this.totalCost,
        });
      }

      // Always signal generation complete for this iteration
      this.emit("message", { content: accumulatedText, isGenerating: false });

      // No tool calls — we're done
      if (toolCallAccumulators.size === 0) {
        // Add assistant message to history
        this.openaiHistory.push({ role: "assistant", content: accumulatedText });
        messagesWithSystem.push({ role: "assistant", content: accumulatedText });
        break;
      }

      // Build assistant message with tool_calls
      const toolCalls: OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall[] = [];
      for (const [, acc] of toolCallAccumulators) {
        toolCalls.push({
          id: acc.id,
          type: "function",
          function: { name: acc.name, arguments: acc.arguments },
        });
      }

      const assistantMsg = {
        role: "assistant" as const,
        content: accumulatedText || null,
        tool_calls: toolCalls,
      };
      this.openaiHistory.push(assistantMsg);
      messagesWithSystem.push(assistantMsg);

      // Signal that the agent is still working (executing tools before next turn)
      this.emit("message", { content: "", isGenerating: true });

      // Execute tools — run subagent spawns in parallel, others sequentially
      const toolResultMessages: OpenAIMessage[] = [];
      const subagentCalls = toolCalls.filter(
        (tc) => tc.function.name === "spawn_subagent" || tc.function.name === "spawn_explorer"
      );
      const otherCalls = toolCalls.filter(
        (tc) => tc.function.name !== "spawn_subagent" && tc.function.name !== "spawn_explorer"
      );

      // Run non-subagent tools first (sequentially)
      for (const tc of otherCalls) {
        if (!this.alive || this.abortController!.signal.aborted) break;
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(tc.function.arguments || "{}"); } catch {}
        const result = await this._executeTool(tc.id, tc.function.name, args);
        toolResultMessages.push({
          role: "tool" as const,
          tool_call_id: tc.id,
          content: result.output.slice(0, 50000),
        });
      }

      // Run subagent spawns in parallel
      if (subagentCalls.length > 0 && this.alive && !this.abortController!.signal.aborted) {
        const subResults = await Promise.all(
          subagentCalls.map(async (tc) => {
            let args: Record<string, unknown> = {};
            try { args = JSON.parse(tc.function.arguments || "{}"); } catch {}
            const result = await this._executeTool(tc.id, tc.function.name, args);
            return {
              role: "tool" as const,
              tool_call_id: tc.id,
              content: result.output.slice(0, 50000),
            };
          })
        );
        toolResultMessages.push(...subResults);
      }

      this.openaiHistory.push(...toolResultMessages);
      messagesWithSystem.push(...toolResultMessages);

      if (finishReason === "stop") break;
    }
  }

  // ---------------------------------------------------------------------------
  // Tool execution (shared between Anthropic and OpenAI loops)
  // ---------------------------------------------------------------------------
  private async _executeTool(
    toolId: string,
    toolName: string,
    toolArgs: Record<string, unknown>
  ): Promise<{ output: string; isError?: boolean }> {
    this.emit("tool_call", {
      id: toolId,
      name: toolName,
      args: toolArgs,
      status: "running",
    });

    try {
      // Route to MCP server or built-in tool executor
      const result = this.mcpManager.isMCPTool(toolName)
        ? await this.mcpManager.callTool(toolName, toolArgs)
        : await executeTool(toolName, toolArgs, this.toolContext);

      const fileChange = (result as any).fileChange;
      if (fileChange) {
        this.emit("file_change", {
          changeId: toolId,
          filePath: fileChange.filePath,
          oldContent: fileChange.oldContent,
          newContent: fileChange.newContent,
          toolName,
        });
      }

      this.emit("tool_call", {
        id: toolId,
        name: toolName,
        args: toolArgs,
        status: result.isError ? "failed" : "completed",
        result: result.output.slice(0, 10000),
        ...(fileChange ? { fileChange } : {}),
      });

      return { output: result.output, isError: result.isError };
    } catch (err: any) {
      const errorMsg = err.message || "Tool execution failed";
      this.emit("tool_call", {
        id: toolId,
        name: toolName,
        args: toolArgs,
        status: "failed",
        result: errorMsg,
      });
      return { output: `Error: ${errorMsg}`, isError: true };
    }
  }
}

// ---------------------------------------------------------------------------
// AnthropicEngine — implements CodingEngine
// ---------------------------------------------------------------------------
export class AnthropicEngine implements CodingEngine {
  id: EngineId = "anthropic";
  name = "Anthropic";
  description = "Multi-provider AI engine with Anthropic SDK and OpenAI-compat support";

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async spawn(opts: SpawnOpts): Promise<EngineProcess> {
    const proc = new AnthropicProcess();
    proc.start(opts);
    return proc;
  }

  sendPrompt(proc: EngineProcess, message: string, model?: string, mode?: "plan" | "build", images?: Array<{ data: string; media_type: string }>): void {
    const ap = proc as AnthropicProcess;
    ap.runAgentLoop(message, model, mode, images).catch((err) => {
      ap.emit("error", { message: err.message || "Agent loop failed" });
    });
  }
}