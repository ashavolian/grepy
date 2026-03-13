"use client";

import { useState } from "react";
import {
  GitBranch,
  Trash2,
  Menu,
  FolderGit2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useSidebar } from "@/components/DashboardShell";
import type { UsageData } from "@/components/chat/ChatPanel";

interface AgentRepo {
  id: string;
  name: string;
  fullName: string;
}

interface Agent {
  id: string;
  name: string;
  branchName: string;
  status: string;
  prNumber: number | null;
  prUrl: string | null;
  prMerged: boolean;
  autoName?: boolean;
  repo?: AgentRepo | null;
}

function formatCost(cost: number): string {
  if (cost >= 0.01) return `$${cost.toFixed(2)}`;
  if (cost >= 0.001) return `$${cost.toFixed(3)}`;
  if (cost > 0) return `$${cost.toFixed(4)}`;
  return "$0.00";
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return `${n}`;
}

export function AgentHeader({
  agent,
  onRefresh,
  usage,
}: {
  agent: Agent;
  onRefresh: () => void;
  usage?: UsageData | null;
}) {
  const router = useRouter();
  const { toggle } = useSidebar();

  async function handleDelete() {
    if (!confirm(`Delete agent "${agent.name}"? This will remove the worktree and branch.`)) return;
    await fetch(`/api/agents/${agent.id}`, { method: "DELETE" });
    router.push("/agents");
  }

  return (
    <div className="flex items-center gap-2 md:gap-3 shadow-[0_2px_8px_-2px_rgba(0,0,0,0.2)] px-3 md:px-4 h-14 md:h-16 shrink-0 z-10">
      {/* Mobile hamburger */}
      <button
        onClick={toggle}
        className="flex md:hidden h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors shrink-0"
        aria-label="Toggle sidebar"
      >
        <Menu className="h-5 w-5" />
      </button>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <h2 className={`text-sm font-semibold truncate ${agent.autoName ? "animate-shimmer italic" : ""}`}>{agent.name}</h2>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 mt-0.5 text-muted-foreground flex-wrap">
          {agent.repo && (
            <span className="inline-flex items-center gap-1 bg-muted/60 px-1.5 py-0.5 rounded text-[10px] font-mono truncate max-w-full">
              <FolderGit2 className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{agent.repo.fullName || agent.repo.name}</span>
            </span>
          )}
          <span className="hidden sm:inline-flex items-center gap-1 bg-muted/60 px-1.5 py-0.5 rounded text-[10px] font-mono truncate min-w-0">
            <GitBranch className="h-2.5 w-2.5 shrink-0" />
            <span className="truncate">{agent.branchName}</span>
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1 md:gap-1.5 shrink-0">
        {usage && (usage.totalCost > 0 || usage.inputTokens > 0) && (
          <span
            className="inline-flex items-center px-2 py-1 rounded-md bg-muted/60 text-[11px] font-mono text-muted-foreground tabular-nums transition-all"
            title={`${usage.inputTokens.toLocaleString()} in / ${usage.outputTokens.toLocaleString()} out`}
          >
            {usage.totalCost > 0
              ? formatCost(usage.totalCost)
              : `${formatTokens(usage.inputTokens + usage.outputTokens)} tokens`}
          </span>
        )}
        <button
          onClick={handleDelete}
          className="inline-flex items-center rounded-lg border border-border p-1.5 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
