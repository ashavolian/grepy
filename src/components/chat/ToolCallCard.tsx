"use client";

import { useState, useEffect, useRef } from "react";
import {
  FileCode,
  Eye,
  Search,
  Wrench,
  Loader2,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronRight,
  Pencil,
  SquareTerminal,
  Users,
} from "lucide-react";

export interface FileChangeInfo {
  filePath: string;
  oldContent: string;
  newContent: string;
}

export interface ToolCallData {
  id: string;
  name: string;
  args: Record<string, unknown>;
  status: "pending" | "running" | "completed" | "failed";
  result?: string;
  fileChange?: FileChangeInfo;
}

type ToolCategory = "file" | "terminal" | "read" | "search" | "subagent" | "generic";

function getToolCategory(name: string): ToolCategory {
  const lower = name.toLowerCase();
  if (lower === "spawn_subagent" || lower === "spawn_explorer")
    return "subagent";
  if (
    lower.includes("write") ||
    lower.includes("edit") ||
    lower.includes("create") ||
    lower.includes("patch") ||
    lower.includes("file_editor") ||
    lower.includes("save")
  )
    return "file";
  if (
    lower.includes("bash") ||
    lower.includes("shell") ||
    lower.includes("exec") ||
    lower.includes("command") ||
    lower.includes("terminal") ||
    lower.includes("run")
  )
    return "terminal";
  if (
    lower.includes("read") ||
    lower.includes("view") ||
    lower.includes("cat") ||
    lower.includes("open")
  )
    return "read";
  if (
    lower.includes("search") ||
    lower.includes("grep") ||
    lower.includes("find") ||
    lower.includes("glob") ||
    lower.includes("list") ||
    lower.includes("ls")
  )
    return "search";
  return "generic";
}

function getCategoryIcon(category: ToolCategory) {
  switch (category) {
    case "file":
      return Pencil;
    case "terminal":
      return SquareTerminal;
    case "read":
      return Eye;
    case "search":
      return Search;
    case "subagent":
      return Users;
    default:
      return Wrench;
  }
}

function getPrimaryArg(
  args: Record<string, unknown>,
  category: ToolCategory
): string | null {
  if (category === "file" || category === "read") {
    const raw = (args.path ||
      args.file_path ||
      args.filePath ||
      args.file ||
      args.filename) as string | undefined;
    if (!raw) return null;
    // Show just filename, not full path
    const parts = raw.split("/");
    return parts[parts.length - 1];
  }
  if (category === "terminal") {
    return (
      (args.command || args.cmd || args.script || args.input) as string
    ) || null;
  }
  if (category === "search") {
    return (
      (args.query || args.pattern || args.search || args.regex) as string
    ) || null;
  }
  if (category === "subagent") {
    return (
      (args.task || args.name || args.subagent_id) as string
    ) || null;
  }
  for (const val of Object.values(args)) {
    if (typeof val === "string" && val.length < 120) return val;
  }
  return null;
}

function getCategoryLabel(category: ToolCategory): string {
  switch (category) {
    case "file":
      return "Edit";
    case "terminal":
      return "Run";
    case "read":
      return "Read";
    case "search":
      return "Search";
    case "subagent":
      return "Subagent";
    default:
      return "Tool";
  }
}

/** Returns an active-voice label like "Reading package.json" for running tools */
export function getActivityLabel(
  name: string,
  args: Record<string, unknown>
): string {
  const category = getToolCategory(name);
  const primaryArg = getPrimaryArg(args, category);
  const verb = (() => {
    switch (category) {
      case "file":
        return "Editing";
      case "terminal":
        return "Running";
      case "read":
        return "Reading";
      case "search":
        return "Searching";
      case "subagent":
        if (name === "spawn_explorer") return "Exploring";
        return "Spawning";
      default:
        return "Running";
    }
  })();

  if (primaryArg) {
    const truncated =
      primaryArg.length > 40 ? primaryArg.slice(0, 40) + "…" : primaryArg;
    return `${verb} ${truncated}`;
  }
  return `${verb}…`;
}

// ─── Diff helpers ─────────────────────────────────────────────────

function computeDiffStats(fc: FileChangeInfo): { added: number; removed: number } {
  const oldL = fc.oldContent.split("\n");
  const newL = fc.newContent.split("\n");
  let added = 0;
  let removed = 0;
  const max = Math.max(oldL.length, newL.length);
  for (let i = 0; i < max; i++) {
    if (oldL[i] !== newL[i]) {
      if (oldL[i] !== undefined) removed++;
      if (newL[i] !== undefined) added++;
    }
  }
  return { added, removed };
}

function renderDiffLines(fc: FileChangeInfo): string[] {
  const oldL = fc.oldContent.split("\n");
  const newL = fc.newContent.split("\n");
  const max = Math.max(oldL.length, newL.length);
  const CONTEXT = 3;

  // Find which lines changed
  const changedLines: number[] = [];
  for (let i = 0; i < max; i++) {
    if (oldL[i] !== newL[i]) changedLines.push(i);
  }

  if (changedLines.length === 0) return ["  (no changes)"];

  // Build hunks: groups of changed lines with context
  const hunks: Array<[number, number]> = [];
  let hunkStart = Math.max(0, changedLines[0] - CONTEXT);
  let hunkEnd = Math.min(max - 1, changedLines[0] + CONTEXT);

  for (let c = 1; c < changedLines.length; c++) {
    const nextStart = Math.max(0, changedLines[c] - CONTEXT);
    if (nextStart <= hunkEnd + 1) {
      // Merge with current hunk
      hunkEnd = Math.min(max - 1, changedLines[c] + CONTEXT);
    } else {
      hunks.push([hunkStart, hunkEnd]);
      hunkStart = nextStart;
      hunkEnd = Math.min(max - 1, changedLines[c] + CONTEXT);
    }
  }
  hunks.push([hunkStart, hunkEnd]);

  const out: string[] = [];
  for (let h = 0; h < hunks.length; h++) {
    if (h > 0) out.push("  ···");
    const [start, end] = hunks[h];
    for (let i = start; i <= end; i++) {
      if (oldL[i] === newL[i]) {
        if (oldL[i] !== undefined) out.push(`  ${oldL[i]}`);
      } else {
        if (oldL[i] !== undefined) out.push(`- ${oldL[i]}`);
        if (newL[i] !== undefined) out.push(`+ ${newL[i]}`);
      }
    }
  }
  return out;
}

// ─── Single Tool Call Row ─────────────────────────────────────────

export function ToolCallCard({ toolCall }: { toolCall: ToolCallData }) {
  const [expanded, setExpanded] = useState(false);
  const category = getToolCategory(toolCall.name);
  const Icon = getCategoryIcon(category);
  const primaryArg = getPrimaryArg(toolCall.args, category);
  const label = getCategoryLabel(category);
  const hasFileChange = !!toolCall.fileChange;
  const diffStats = hasFileChange ? computeDiffStats(toolCall.fileChange!) : null;

  const isComplete = toolCall.status === "completed";
  const isFailed = toolCall.status === "failed";
  const isRunning = toolCall.status === "running";

  // Allow expanding if there's a file diff or a truncated primary arg
  const isTruncated = !!primaryArg && primaryArg.length > 60;
  const canExpand = hasFileChange || isTruncated;

  return (
    <div>
      <button
        onClick={() => canExpand && setExpanded(!expanded)}
        className={`w-full flex items-center gap-2 px-2 py-1 text-xs rounded-md ${
          canExpand ? "hover:bg-zinc-800/40 cursor-pointer" : "cursor-default"
        } transition-colors`}
      >
        {/* Status icon */}
        {isRunning ? (
          <Loader2 className="h-3 w-3 text-blue-400 animate-spin shrink-0" />
        ) : isComplete ? (
          <CheckCircle2 className="h-3 w-3 text-zinc-600 shrink-0" />
        ) : isFailed ? (
          <XCircle className="h-3 w-3 text-red-400 shrink-0" />
        ) : (
          <div className="h-3 w-3 shrink-0" />
        )}

        {/* Expand chevron for expandable items */}
        {canExpand ? (
          expanded ? (
            <ChevronDown className="h-3 w-3 text-zinc-600 shrink-0" />
          ) : (
            <ChevronRight className="h-3 w-3 text-zinc-600 shrink-0" />
          )
        ) : (
          <FileCode className="h-3 w-3 text-zinc-600 shrink-0" />
        )}

        {/* Category icon for edits */}
        {hasFileChange && <Icon className="h-3 w-3 text-zinc-500 shrink-0" />}

        {/* Label + primary arg — shimmer when running */}
        {isRunning ? (
          <span className="font-medium text-zinc-400 animate-shimmer truncate">
            {getActivityLabel(toolCall.name, toolCall.args)}
          </span>
        ) : (
          <>
            <span className="font-medium text-zinc-400">{label}</span>
            {primaryArg && (
              <span className="font-mono text-zinc-500 truncate">
                {primaryArg.length > 60 ? primaryArg.slice(0, 60) + "..." : primaryArg}
              </span>
            )}
          </>
        )}

        <div className="flex-1" />

        {/* Diff stats for file changes */}
        {diffStats && (
          <span className="font-mono text-[11px] shrink-0">
            {diffStats.added > 0 && (
              <span className="text-green-500">+{diffStats.added}</span>
            )}
            {diffStats.added > 0 && diffStats.removed > 0 && (
              <span className="text-zinc-700 mx-0.5"> </span>
            )}
            {diffStats.removed > 0 && (
              <span className="text-red-500">-{diffStats.removed}</span>
            )}
          </span>
        )}
      </button>

      {/* Expanded diff */}
      {expanded && hasFileChange && (
        <div className="ml-6 mr-2 my-1 rounded-lg border border-zinc-800/60 bg-zinc-950/40 overflow-hidden">
          <pre className="text-[11px] px-3 py-2 overflow-x-auto max-h-64 overflow-y-auto font-mono">
            {renderDiffLines(toolCall.fileChange!).map((dl, j) => (
              <div
                key={j}
                className={
                  dl.startsWith("+ ")
                    ? "text-green-500/80 bg-green-500/5"
                    : dl.startsWith("- ")
                    ? "text-red-500/70 bg-red-500/5"
                    : "text-zinc-600"
                }
              >
                {dl}
              </div>
            ))}
          </pre>
        </div>
      )}

      {/* Expanded full command/arg for truncated tool calls */}
      {expanded && !hasFileChange && isTruncated && primaryArg && (
        <div className="ml-6 mr-2 my-1 rounded-lg border border-zinc-800/60 bg-zinc-950/40 overflow-hidden">
          <pre className="text-[11px] px-3 py-2 overflow-x-auto max-h-64 overflow-y-auto font-mono text-zinc-400 whitespace-pre-wrap break-all">
            {primaryArg}
          </pre>
        </div>
      )}
    </div>
  );
}

// ─── Subagent Card ────────────────────────────────────────────────

/** Parse the JSON result from a spawn_subagent/spawn_explorer call */
function parseSubagentResult(result?: string): { name?: string; type?: string; status?: string; response?: string; error?: string; partialResponse?: string } | null {
  if (!result) return null;
  try {
    return JSON.parse(result);
  } catch { /* plain error string */ }
  return null;
}

/** Extract subagent info from a spawn tool call */
function toSubagentInfo(tc: ToolCallData): {
  isSubagent: true;
  name: string;
  type: "task" | "explorer";
  status: "running" | "completed" | "failed";
  task: string;
  response?: string;
  error?: string;
} {
  const parsed = parseSubagentResult(tc.result);
  const isExplorer = tc.name === "spawn_explorer";

  if (tc.status === "running") {
    const parsed = parseSubagentResult(tc.result);
    return {
      isSubagent: true,
      name: (tc.args.name as string) || (isExplorer ? "explorer" : "subagent"),
      type: isExplorer ? "explorer" : "task",
      status: "running",
      task: (tc.args.task as string) || "",
      response: parsed?.partialResponse,
    };
  }

  if (parsed?.status === "completed") {
    return {
      isSubagent: true,
      name: parsed.name || (tc.args.name as string) || (isExplorer ? "explorer" : "subagent"),
      type: (parsed.type as "task" | "explorer") || (isExplorer ? "explorer" : "task"),
      status: "completed",
      task: (tc.args.task as string) || "",
      response: parsed.response,
    };
  }

  if (parsed?.status === "failed") {
    return {
      isSubagent: true,
      name: parsed.name || (tc.args.name as string) || (isExplorer ? "explorer" : "subagent"),
      type: (parsed.type as "task" | "explorer") || (isExplorer ? "explorer" : "task"),
      status: "failed",
      task: (tc.args.task as string) || "",
      error: parsed.error,
      response: parsed.partialResponse,
    };
  }

  // Non-JSON result (plain error from validation)
  if (tc.status === "completed" || tc.status === "failed") {
    const isError = tc.result?.startsWith("Error:") || tc.status === "failed";
    return {
      isSubagent: true,
      name: (tc.args.name as string) || (isExplorer ? "explorer" : "subagent"),
      type: isExplorer ? "explorer" : "task",
      status: isError ? "failed" : "completed",
      task: (tc.args.task as string) || "",
      error: isError ? tc.result : undefined,
      response: isError ? undefined : tc.result,
    };
  }

  return {
    isSubagent: true,
    name: (tc.args.name as string) || (isExplorer ? "explorer" : "subagent"),
    type: isExplorer ? "explorer" : "task",
    status: "running",
    task: (tc.args.task as string) || "",
  };
}

function SubagentCard({ toolCall }: { toolCall: ToolCallData }) {
  const [expanded, setExpanded] = useState(true);
  const info = toSubagentInfo(toolCall);

  const responseRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (info.status !== "running") {
      setExpanded(false);
    }
  }, [info.status]);

  // Auto-scroll response to bottom while streaming
  useEffect(() => {
    if (info.status === "running" && responseRef.current) {
      responseRef.current.scrollTop = responseRef.current.scrollHeight;
    }
  }, [info.response, info.status]);

  const statusColor = info.status === "completed"
    ? "text-zinc-600"
    : info.status === "failed"
    ? "text-red-400"
    : "text-blue-400";

  const truncatedTask = info.task.length > 80
    ? info.task.slice(0, 80) + "..."
    : info.task;

  const hasContent = !!(info.response || info.error);

  return (
    <div className="my-1">
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center gap-2 px-3 py-3 text-xs rounded-lg border border-zinc-800/60 bg-zinc-900/40 hover:bg-zinc-800/40 cursor-pointer transition-colors"
      >
        {info.status === "running" ? (
          <Loader2 className={`h-3.5 w-3.5 ${statusColor} animate-spin shrink-0`} />
        ) : info.status === "completed" ? (
          <CheckCircle2 className={`h-3.5 w-3.5 ${statusColor} shrink-0`} />
        ) : (
          <XCircle className={`h-3.5 w-3.5 ${statusColor} shrink-0`} />
        )}

        {info.type === "explorer" ? (
          <Search className="h-3 w-3 text-zinc-500 shrink-0" />
        ) : (
          <Users className="h-3 w-3 text-zinc-500 shrink-0" />
        )}

        <span className="font-medium text-zinc-300 shrink-0">{info.name}</span>
        <span className="text-zinc-600 truncate">{truncatedTask}</span>

        <div className="flex-1" />

        {expanded ? (
          <ChevronDown className="h-3 w-3 text-zinc-600 shrink-0" />
        ) : (
          <ChevronRight className="h-3 w-3 text-zinc-600 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="ml-3 mr-1 mt-1 mb-2 rounded-lg border border-zinc-800/60 bg-zinc-950/40 overflow-hidden">
          <div className="px-3 py-3 border-b border-zinc-800/40">
            <div className="text-[10px] uppercase tracking-wider text-zinc-600 mb-1.5">Task</div>
            <div className="text-xs text-zinc-400 whitespace-pre-wrap">{info.task}</div>
          </div>

          {hasContent && (
            <div className="px-3 py-3">
              <div className="text-[10px] uppercase tracking-wider text-zinc-600 mb-1.5">
                {info.error ? "Error" : "Response"}
              </div>
              <pre ref={responseRef} className="text-xs text-zinc-400 whitespace-pre-wrap break-words max-h-40 overflow-y-auto font-mono">
                {info.error || info.response}
              </pre>
            </div>
          )}

          {info.status === "running" && !hasContent && (
            <div className="px-3 py-3 text-xs text-zinc-600 italic">
              Working...
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function isSubagentTool(name: string): boolean {
  return name === "spawn_subagent" || name === "spawn_explorer";
}

// ─── Tool Call Group (collapsible) ────────────────────────────────

export function ToolCallGroup({
  toolCalls,
}: {
  toolCalls: ToolCallData[];
}) {
  const [expanded, setExpanded] = useState(true);

  const subagentCalls = toolCalls.filter((tc) => isSubagentTool(tc.name));
  const regularCalls = toolCalls.filter((tc) => !isSubagentTool(tc.name));

  const completedCount = regularCalls.filter((tc) => tc.status === "completed").length;
  const allRegularDone = completedCount === regularCalls.length && regularCalls.length > 0;
  const allSubagentsDone = subagentCalls.every((tc) => tc.status !== "running");
  const allDone = (regularCalls.length === 0 || allRegularDone) && (subagentCalls.length === 0 || allSubagentsDone) && toolCalls.length > 0;
  const isRunning = regularCalls.some((tc) => tc.status === "running") || subagentCalls.some((tc) => tc.status === "running");

  const editCount = regularCalls.filter((tc) => tc.fileChange).length;

  // Only subagent calls — render cards directly
  if (regularCalls.length === 0 && subagentCalls.length > 0) {
    return (
      <div className="my-2">
        {subagentCalls.map((tc) => (
          <SubagentCard key={tc.id} toolCall={tc} />
        ))}
      </div>
    );
  }

  const regularCount = regularCalls.length;
  const summary = regularCount > 0
    ? `${regularCount} tool call${regularCount !== 1 ? "s" : ""}`
    : "";

  return (
    <div className="my-2">
      {/* Subagent cards */}
      {subagentCalls.map((tc) => (
        <SubagentCard key={tc.id} toolCall={tc} />
      ))}

      {/* Regular tool calls group */}
      {regularCalls.length > 0 && (
        <>
          <button
            onClick={() => setExpanded(!expanded)}
            className="flex items-center gap-2 text-xs text-zinc-500 hover:text-zinc-300 transition-colors py-1"
          >
            {isRunning ? (
              <Loader2 className="h-3 w-3 text-blue-400 animate-spin shrink-0" />
            ) : allDone ? (
              <CheckCircle2 className="h-3 w-3 text-zinc-600 shrink-0" />
            ) : (
              <div className="h-3 w-3 shrink-0" />
            )}
            <span>{summary}</span>
            {editCount > 0 && (
              <>
                <span className="text-zinc-700">,</span>
                <span>{editCount} edit{editCount !== 1 ? "s" : ""}</span>
              </>
            )}
            {expanded ? (
              <ChevronDown className="h-3 w-3 text-zinc-600" />
            ) : (
              <ChevronRight className="h-3 w-3 text-zinc-600" />
            )}
          </button>

          {expanded && (
            <div className="ml-2 border-l border-zinc-800/40 pl-2">
              {regularCalls.map((tc) => (
                <ToolCallCard key={tc.id} toolCall={tc} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
