"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2, Server, Wrench } from "lucide-react";
import { MCPServerCard } from "./MCPServerCard";

interface MCPServer {
  name: string;
  transport: string;
  command?: string;
  args?: string[];
  url?: string;
  alwaysAllow?: string[];
}

const TEMPLATES = [
  {
    key: "filesystem",
    name: "Filesystem",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "./"],
  },
  {
    key: "github",
    name: "GitHub",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
  },
  {
    key: "context7",
    name: "Context7",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@upstash/context7-mcp@latest"],
  },
  {
    key: "brave-search",
    name: "Brave Search",
    transport: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-brave-search"],
  },
];

export function MCPManager({ agentId }: { agentId: string }) {
  const [servers, setServers] = useState<Record<string, MCPServer>>({});
  const [loading, setLoading] = useState(true);

  const fetchConfig = () => {
    fetch(`/api/agents/${agentId}/mcp`)
      .then((r) => r.json())
      .then((data) => {
        setServers(data.mcpServers || {});
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    fetchConfig();
  }, [agentId]);

  async function addTemplate(template: (typeof TEMPLATES)[0]) {
    const { key, ...config } = template;
    await fetch(`/api/agents/${agentId}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: key, server: config }),
    });
    fetchConfig();
  }

  async function removeServer(name: string) {
    await fetch(`/api/agents/${agentId}/mcp`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    fetchConfig();
  }

  const serverEntries = Object.entries(servers);

  return (
    <div className="p-6 space-y-6 max-w-2xl">
      <div>
        <h3 className="text-lg font-semibold">MCP Servers</h3>
        <p className="text-sm text-muted-foreground mt-1">
          Extend agent capabilities with Model Context Protocol servers.
        </p>
      </div>

      {/* Active servers */}
      {serverEntries.length > 0 ? (
        <div className="space-y-3">
          {serverEntries.map(([name, server]) => (
            <MCPServerCard
              key={name}
              name={name}
              server={server}
              onRemove={() => removeServer(name)}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <Server className="h-8 w-8 mx-auto text-muted-foreground/40 mb-3" />
          <p className="text-sm text-muted-foreground">
            No MCP servers configured for this agent.
          </p>
        </div>
      )}

      {/* Templates */}
      <div>
        <h4 className="text-sm font-medium mb-3">Add from template</h4>
        <div className="grid grid-cols-2 gap-2">
          {TEMPLATES.filter((t) => !servers[t.key]).map((template) => (
            <button
              key={template.key}
              onClick={() => addTemplate(template)}
              className="flex items-center gap-2 rounded-lg border border-border px-3 py-2.5 text-sm hover:bg-accent transition-colors text-left"
            >
              <Plus className="h-3.5 w-3.5 text-primary shrink-0" />
              <div>
                <p className="font-medium text-xs">{template.name}</p>
                <p className="text-xs text-muted-foreground">
                  {template.transport}
                </p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
