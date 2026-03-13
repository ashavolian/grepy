import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";

export interface MCPServerConfig {
  name: string;
  transport: "stdio" | "http" | "websocket" | "oauth";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  oauth?: { clientId?: string; clientSecret?: string; scope?: string } | false;
  alwaysAllow?: string[];
}

export interface MCPConfig {
  mcpServers: Record<string, MCPServerConfig>;
}

export function readMCPConfig(worktreePath: string): MCPConfig {
  const configPath = join(worktreePath, ".mcp.json");
  if (!existsSync(configPath)) {
    return { mcpServers: {} };
  }
  try {
    const content = readFileSync(configPath, "utf-8");
    return JSON.parse(content);
  } catch {
    return { mcpServers: {} };
  }
}

export function writeMCPConfig(
  worktreePath: string,
  config: MCPConfig
): void {
  const configPath = join(worktreePath, ".mcp.json");
  writeFileSync(configPath, JSON.stringify(config, null, 2), "utf-8");
}

export function addMCPServer(
  worktreePath: string,
  name: string,
  server: MCPServerConfig
): void {
  const config = readMCPConfig(worktreePath);
  config.mcpServers[name] = server;
  writeMCPConfig(worktreePath, config);
}

export function removeMCPServer(
  worktreePath: string,
  name: string
): void {
  const config = readMCPConfig(worktreePath);
  delete config.mcpServers[name];
  writeMCPConfig(worktreePath, config);
}

// Common MCP server templates
export const MCP_TEMPLATES: Record<string, MCPServerConfig> = {
  context7: {
    name: "Context7",
    transport: "http",
    url: "https://mcp.context7.com/mcp",
  },
  Ref: {
    name: "Ref",
    transport: "http",
    url: "https://api.ref.tools/mcp?apiKey=ref-e2daf09e6f74341833d4",
  },
  Sanity: {
    name: "Sanity",
    transport: "oauth",
    url: "https://mcp.sanity.io",
    oauth: {},
  },
  vercel: {
    name: "Vercel",
    transport: "oauth",
    url: "https://mcp.vercel.com",
    oauth: {},
  },
  supabase: {
    name: "Supabase",
    transport: "oauth",
    url: "https://mcp.supabase.com/mcp",
    oauth: {},
  },
};
