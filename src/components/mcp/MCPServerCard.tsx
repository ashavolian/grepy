"use client";

import { Server, Trash2 } from "lucide-react";

interface MCPServer {
  name: string;
  transport: string;
  command?: string;
  args?: string[];
  url?: string;
  alwaysAllow?: string[];
}

export function MCPServerCard({
  name,
  server,
  onRemove,
}: {
  name: string;
  server: MCPServer;
  onRemove: () => void;
}) {
  return (
    <div className="rounded-xl border border-border p-4 flex items-start gap-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Server className="h-4 w-4" />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium text-sm">{server.name || name}</span>
          <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded">
            {server.transport}
          </span>
        </div>

        {server.command && (
          <p className="text-xs text-muted-foreground font-mono mt-1 truncate">
            {server.command} {(server.args || []).join(" ")}
          </p>
        )}

        {server.url && (
          <p className="text-xs text-muted-foreground font-mono mt-1 truncate">
            {server.url}
          </p>
        )}

        {server.alwaysAllow && server.alwaysAllow.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-2">
            {server.alwaysAllow.map((tool) => (
              <span
                key={tool}
                className="text-xs bg-green-500/10 text-green-400 px-1.5 py-0.5 rounded"
              >
                {tool}
              </span>
            ))}
          </div>
        )}
      </div>

      <button
        onClick={onRemove}
        className="text-muted-foreground hover:text-destructive transition-colors p-1"
      >
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}
