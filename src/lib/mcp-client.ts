/**
 * MCP (Model Context Protocol) client implementation.
 *
 * Connects to MCP servers via stdio or HTTP (Streamable HTTP / SSE),
 * discovers tools, and executes tool calls using JSON-RPC 2.0.
 */

import { spawn, type ChildProcess } from "child_process";
import { EventEmitter } from "events";

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 types
// ---------------------------------------------------------------------------
interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// MCP tool schema
// ---------------------------------------------------------------------------
export interface MCPToolDefinition {
  name: string;
  description?: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, unknown>;
    required?: string[];
    [key: string]: unknown;
  };
}

export interface MCPToolCallResult {
  content: Array<{ type: string; text?: string; [key: string]: unknown }>;
  isError?: boolean;
}

// ---------------------------------------------------------------------------
// MCP server config (matches what settings API stores)
// ---------------------------------------------------------------------------
export interface MCPServerDef {
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  oauth?: { clientId?: string; clientSecret?: string; scope?: string } | false;
  disabled?: boolean;
}

// ---------------------------------------------------------------------------
// StdioTransport — communicates with an MCP server over stdin/stdout
// ---------------------------------------------------------------------------
class StdioTransport extends EventEmitter {
  private proc: ChildProcess | null = null;
  private buffer = "";
  private _closed = false;

  constructor(
    private command: string,
    private args: string[],
    private env?: Record<string, string>
  ) {
    super();
  }

  async start(): Promise<void> {
    this.proc = spawn(this.command, this.args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, ...this.env },
    });

    this.proc.stdout!.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString();
      this._processBuffer();
    });

    this.proc.stderr!.on("data", (chunk: Buffer) => {
      // MCP servers may log to stderr — ignore but log for debugging
      const msg = chunk.toString().trim();
      if (msg) console.error(`[mcp-stdio] stderr: ${msg}`);
    });

    this.proc.on("exit", (code) => {
      this._closed = true;
      this.emit("close", code);
    });

    this.proc.on("error", (err) => {
      this._closed = true;
      this.emit("error", err);
    });

    // Give the process a moment to start
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => resolve(), 500);
      this.proc!.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      // If it exits immediately with an error code, reject
      this.proc!.on("exit", (code) => {
        if (code !== null && code !== 0) {
          clearTimeout(timer);
          reject(new Error(`MCP server exited with code ${code}`));
        }
      });
    });
  }

  private _processBuffer(): void {
    // MCP stdio uses newline-delimited JSON
    let newlineIdx: number;
    while ((newlineIdx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, newlineIdx).trim();
      this.buffer = this.buffer.slice(newlineIdx + 1);
      if (line) {
        try {
          const msg = JSON.parse(line);
          this.emit("message", msg);
        } catch {
          // Not valid JSON, skip
        }
      }
    }
  }

  send(msg: JsonRpcRequest | JsonRpcNotification): void {
    if (this._closed || !this.proc?.stdin?.writable) {
      throw new Error("Transport is closed");
    }
    this.proc.stdin.write(JSON.stringify(msg) + "\n");
  }

  close(): void {
    this._closed = true;
    if (this.proc) {
      this.proc.stdin?.end();
      this.proc.kill();
      this.proc = null;
    }
  }

  get closed(): boolean {
    return this._closed;
  }
}

// ---------------------------------------------------------------------------
// HttpTransport — communicates with an MCP server over Streamable HTTP
// ---------------------------------------------------------------------------
class HttpTransport extends EventEmitter {
  private _closed = false;
  private sessionId?: string;
  private _getAccessToken?: () => Promise<string | null>;

  constructor(
    private url: string,
    private headers?: Record<string, string>,
    getAccessToken?: () => Promise<string | null>
  ) {
    super();
    this._getAccessToken = getAccessToken;
  }

  async start(): Promise<void> {
    // HTTP transport doesn't need persistent connection for initialization
  }

  async sendRequest(msg: JsonRpcRequest): Promise<JsonRpcResponse> {
    if (this._closed) throw new Error("Transport is closed");

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...this.headers,
    };

    // Inject OAuth Bearer token if available
    if (this._getAccessToken) {
      const token = await this._getAccessToken();
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
    }

    if (this.sessionId) {
      headers["Mcp-Session-Id"] = this.sessionId;
    }

    const res = await fetch(this.url, {
      method: "POST",
      headers,
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(30000),
    });

    // Capture session ID from response
    const sid = res.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;

    if (!res.ok) {
      throw new Error(`MCP HTTP error: ${res.status} ${res.statusText}`);
    }

    const contentType = res.headers.get("content-type") || "";

    // Streamable HTTP: response may be SSE or plain JSON
    if (contentType.includes("text/event-stream")) {
      return this._parseSSEResponse(res);
    }

    return (await res.json()) as JsonRpcResponse;
  }

  private async _parseSSEResponse(res: Response): Promise<JsonRpcResponse> {
    const text = await res.text();
    // Parse SSE events, looking for data lines with JSON-RPC responses
    const lines = text.split("\n");
    for (const line of lines) {
      if (line.startsWith("data: ")) {
        const data = line.slice(6).trim();
        if (data) {
          try {
            return JSON.parse(data) as JsonRpcResponse;
          } catch {
            // Continue looking
          }
        }
      }
    }
    throw new Error("No valid JSON-RPC response found in SSE stream");
  }

  close(): void {
    this._closed = true;
  }

  get closed(): boolean {
    return this._closed;
  }
}

// ---------------------------------------------------------------------------
// MCPClient — high-level client for a single MCP server
// ---------------------------------------------------------------------------
export class MCPClient {
  private stdioTransport?: StdioTransport;
  private httpTransport?: HttpTransport;
  private nextId = 1;
  private pendingRequests = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private _tools: MCPToolDefinition[] = [];
  private _connected = false;

  constructor(
    public readonly name: string,
    private config: MCPServerDef
  ) {}

  get connected(): boolean {
    return this._connected;
  }

  get tools(): MCPToolDefinition[] {
    return this._tools;
  }

  async connect(): Promise<void> {
    if (this.config.url) {
      // HTTP transport — inject OAuth token getter if server uses OAuth
      let tokenGetter: (() => Promise<string | null>) | undefined;
      if (this.config.oauth !== undefined && this.config.oauth !== false) {
        const serverName = this.name;
        const { getAccessToken } = await import("./mcp-oauth");
        tokenGetter = () => getAccessToken(serverName);
      }
      this.httpTransport = new HttpTransport(this.config.url, this.config.headers, tokenGetter);
      await this.httpTransport.start();
    } else if (this.config.command) {
      // Stdio transport
      this.stdioTransport = new StdioTransport(
        this.config.command,
        this.config.args || [],
        this.config.env
      );

      this.stdioTransport.on("message", (msg: JsonRpcResponse) => {
        if (msg.id !== undefined && this.pendingRequests.has(msg.id)) {
          const pending = this.pendingRequests.get(msg.id)!;
          this.pendingRequests.delete(msg.id);
          if (msg.error) {
            pending.reject(new Error(msg.error.message));
          } else {
            pending.resolve(msg.result);
          }
        }
      });

      await this.stdioTransport.start();
    } else {
      throw new Error(`MCP server "${this.name}" has no command or url`);
    }

    // Initialize the MCP session
    await this._initialize();

    // Discover tools
    await this._listTools();

    this._connected = true;
  }

  private async _sendRequest(
    method: string,
    params?: Record<string, unknown>
  ): Promise<unknown> {
    const id = this.nextId++;
    const request: JsonRpcRequest = {
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    };

    if (this.httpTransport) {
      const response = await this.httpTransport.sendRequest(request);
      if (response.error) {
        throw new Error(response.error.message);
      }
      return response.result;
    }

    if (this.stdioTransport) {
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          this.pendingRequests.delete(id);
          reject(new Error(`MCP request timeout: ${method}`));
        }, 30000);

        this.pendingRequests.set(id, {
          resolve: (v) => {
            clearTimeout(timeout);
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timeout);
            reject(e);
          },
        });

        this.stdioTransport!.send(request);
      });
    }

    throw new Error("No transport available");
  }

  private async _initialize(): Promise<void> {
    await this._sendRequest("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: {
        name: "grepy",
        version: "0.1.0",
      },
    });

    // Send initialized notification
    const notification: JsonRpcNotification = {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    };

    if (this.stdioTransport) {
      this.stdioTransport.send(notification);
    } else if (this.httpTransport) {
      // For HTTP, send as a request (fire-and-forget)
      try {
        await this.httpTransport.sendRequest({
          ...notification,
          id: this.nextId++,
        } as JsonRpcRequest);
      } catch {
        // Notifications may return 202 or error — that's ok
      }
    }
  }

  private async _listTools(): Promise<void> {
    const result = (await this._sendRequest("tools/list", {})) as {
      tools: MCPToolDefinition[];
    };
    this._tools = result.tools || [];
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown>
  ): Promise<MCPToolCallResult> {
    const result = (await this._sendRequest("tools/call", {
      name: toolName,
      arguments: args,
    })) as MCPToolCallResult;
    return result;
  }

  disconnect(): void {
    this._connected = false;
    this.stdioTransport?.close();
    this.httpTransport?.close();
    this.pendingRequests.clear();
  }
}

// ---------------------------------------------------------------------------
// MCPManager — manages multiple MCP client connections for an agent
// ---------------------------------------------------------------------------
export class MCPManager {
  private clients = new Map<string, MCPClient>();

  async connectServers(
    servers: Record<string, MCPServerDef>
  ): Promise<{ connected: string[]; failed: Array<{ name: string; error: string }> }> {
    const connected: string[] = [];
    const failed: Array<{ name: string; error: string }> = [];

    const entries = Object.entries(servers).filter(
      ([, cfg]) => !cfg.disabled
    );

    // Connect to all servers in parallel
    await Promise.all(
      entries.map(async ([name, cfg]) => {
        try {
          const client = new MCPClient(name, cfg);
          await client.connect();
          this.clients.set(name, client);
          connected.push(name);
          console.log(
            `[mcp] Connected to "${name}" — ${client.tools.length} tools`
          );
        } catch (err: any) {
          console.error(
            `[mcp] Failed to connect to "${name}": ${err.message}`
          );
          failed.push({ name, error: err.message });
        }
      })
    );

    return { connected, failed };
  }

  /**
   * Get all tool definitions from all connected MCP servers,
   * formatted as Anthropic tool definitions with prefixed names.
   */
  getAllToolDefinitions(): Array<{
    name: string;
    description: string;
    input_schema: Record<string, unknown>;
    _mcpServer: string; // internal: which server owns this tool
  }> {
    const tools: Array<{
      name: string;
      description: string;
      input_schema: Record<string, unknown>;
      _mcpServer: string;
    }> = [];

    for (const [serverName, client] of this.clients) {
      for (const tool of client.tools) {
        // Prefix tool names to avoid collisions with built-in tools
        const prefixedName = `mcp__${serverName}__${tool.name}`;
        tools.push({
          name: prefixedName,
          description: `[MCP: ${serverName}] ${tool.description || tool.name}`,
          input_schema: tool.inputSchema as Record<string, unknown>,
          _mcpServer: serverName,
        });
      }
    }

    return tools;
  }

  /**
   * Check if a tool name belongs to an MCP server.
   */
  isMCPTool(toolName: string): boolean {
    return toolName.startsWith("mcp__");
  }

  /**
   * Parse an MCP tool name to extract server name and original tool name.
   */
  parseMCPToolName(prefixedName: string): { serverName: string; toolName: string } | null {
    const match = prefixedName.match(/^mcp__(.+?)__(.+)$/);
    if (!match) return null;
    return { serverName: match[1], toolName: match[2] };
  }

  /**
   * Execute a tool call on the appropriate MCP server.
   */
  async callTool(
    prefixedName: string,
    args: Record<string, unknown>
  ): Promise<{ output: string; isError?: boolean }> {
    const parsed = this.parseMCPToolName(prefixedName);
    if (!parsed) {
      return { output: `Invalid MCP tool name: ${prefixedName}`, isError: true };
    }

    const client = this.clients.get(parsed.serverName);
    if (!client || !client.connected) {
      return {
        output: `MCP server "${parsed.serverName}" is not connected`,
        isError: true,
      };
    }

    try {
      const result = await client.callTool(parsed.toolName, args);

      // Convert MCP result to string output
      const textParts = result.content
        .filter((c) => c.type === "text" && c.text)
        .map((c) => c.text!);

      const output = textParts.join("\n") || "(no output)";
      return { output, isError: result.isError };
    } catch (err: any) {
      return {
        output: `MCP tool error: ${err.message}`,
        isError: true,
      };
    }
  }

  /**
   * Disconnect all MCP servers.
   */
  disconnectAll(): void {
    for (const [, client] of this.clients) {
      try {
        client.disconnect();
      } catch {
        // Best effort
      }
    }
    this.clients.clear();
  }

  get connectedServers(): string[] {
    return Array.from(this.clients.keys());
  }
}
