"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import {
  Terminal,
  Square,
  ArrowUp,
  Loader2,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Copy,
  Check,
  X,
  Undo2,
  AlertTriangle,
  Paperclip,
  ImageIcon,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark as oneDarkBase } from "react-syntax-highlighter/dist/esm/styles/prism";
import { MCPPicker } from "./MCPPicker";

// Strip background colors from oneDark tokens to avoid highlight artifacts
const oneDark = Object.fromEntries(
  Object.entries(oneDarkBase).map(([key, value]) => [
    key,
    typeof value === "object" && value !== null
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([k]) => k !== "background" && k !== "backgroundColor"))
      : value,
  ])
);
import { ToolCallGroup, type ToolCallData, getActivityLabel } from "./ToolCallCard";
import { parseModelId } from "@/lib/provider-models";

// ─── Interfaces ────────────────────────────────────────────────────

interface QueuedMessage {
  id: string;
  text: string;
}

/** Ordered content block for chronological rendering of text + tool calls */
type ContentBlock =
  | { type: "text"; content: string }
  | { type: "tools"; ids: string[] };

export interface UsageData {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalCost: number;
}

interface Agent {
  id: string;
  name: string;
  engine: string;
  status: string;
  prNumber: number | null;
  prMerged: boolean;
}

interface RawEventData {
  type: string;
  payload: Record<string, unknown>;
  timestamp: number;
}

interface MessageMeta {
  id: string;
  content: string;
  commitSha: string | null;
  commitShaBefore: string | null;
}

interface AttachedImage {
  id: string;
  data: string; // base64 without data: prefix
  mimeType: string;
  name: string;
}

// ─── Helpers ───────────────────────────────────────────────────────

function formatTokenCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return n.toLocaleString();
}

function formatCost(cost: number): string {
  if (cost >= 1) return `$${cost.toFixed(2)}`;
  if (cost >= 0.01) return `$${cost.toFixed(2)}`;
  if (cost >= 0.001) return `$${cost.toFixed(3)}`;
  return `$${cost.toFixed(4)}`;
}

function formatModelLabel(compoundModel: string): string {
  const { providerName, modelId } = parseModelId(compoundModel);
  // "claude-sonnet-4-20250514" → "Sonnet 4"
  const m = modelId.replace(/-\d{8}$/, "");
  if (m.includes("opus")) return `${providerName} · Opus ${m.match(/\d/)?.[0] || ""}`.trim();
  if (m.includes("sonnet")) return `${providerName} · Sonnet ${m.match(/\d/)?.[0] || ""}`.trim();
  if (m.includes("haiku")) return `${providerName} · Haiku ${m.match(/\d/)?.[0] || ""}`.trim();
  return `${providerName} · ${m}`;
}

// ─── Markdown Components ───────────────────────────────────────────

const mdComponents = {
  h1: ({ children }: { children?: React.ReactNode }) => (
    <h1 className="text-lg font-semibold text-zinc-100 mt-4 mb-2">{children}</h1>
  ),
  h2: ({ children }: { children?: React.ReactNode }) => (
    <h2 className="text-base font-semibold text-zinc-100 mt-3 mb-1.5">{children}</h2>
  ),
  h3: ({ children }: { children?: React.ReactNode }) => (
    <h3 className="text-sm font-semibold text-zinc-200 mt-2 mb-1">{children}</h3>
  ),
  p: ({ children }: { children?: React.ReactNode }) => (
    <p className="mb-2 last:mb-0 leading-relaxed">{children}</p>
  ),
  strong: ({ children }: { children?: React.ReactNode }) => (
    <strong className="font-semibold text-zinc-100">{children}</strong>
  ),
  em: ({ children }: { children?: React.ReactNode }) => (
    <em className="italic text-zinc-300">{children}</em>
  ),
  ul: ({ children }: { children?: React.ReactNode }) => (
    <ul className="list-disc list-inside mb-2 space-y-0.5">{children}</ul>
  ),
  ol: ({ children }: { children?: React.ReactNode }) => (
    <ol className="list-decimal list-inside mb-2 space-y-0.5">{children}</ol>
  ),
  li: ({ children }: { children?: React.ReactNode }) => (
    <li className="text-zinc-300">{children}</li>
  ),
  blockquote: ({ children }: { children?: React.ReactNode }) => (
    <blockquote className="border-l-2 border-zinc-700 pl-3 my-2 text-zinc-400 italic">{children}</blockquote>
  ),
  hr: () => <hr className="border-zinc-800 my-3" />,
  pre({ children }: { children?: React.ReactNode }) {
    if (React.isValidElement(children)) {
      const { className, children: codeChildren } = children.props as { className?: string; children?: React.ReactNode };
      const match = /language-(\w+)/.exec(className || "");
      const content = String(codeChildren ?? "").replace(/\n$/, "");
      if (content) {
        return (
          <SyntaxHighlighter
            style={oneDark}
            language={match?.[1] || "typescript"}
            PreTag="div"
            className="rounded-lg text-[13px] !mt-2 !mb-2 !bg-zinc-900/80"
          >
            {content}
          </SyntaxHighlighter>
        );
      }
    }
    return <pre className="rounded-lg text-[13px] !mt-2 !mb-2 !bg-zinc-900/80 p-3 overflow-x-auto">{children}</pre>;
  },
  code({ children, ...rest }: React.HTMLAttributes<HTMLElement> & { children?: React.ReactNode }) {
    return (
      <code
        className="bg-zinc-800/80 px-1.5 py-0.5 rounded text-[13px] font-mono text-zinc-200"
        {...rest}
      >
        {children}
      </code>
    );
  },
  table: ({ children }: { children?: React.ReactNode }) => (
    <div className="overflow-x-auto my-2">
      <table className="min-w-full text-sm border-collapse">{children}</table>
    </div>
  ),
  thead: ({ children }: { children?: React.ReactNode }) => (
    <thead className="border-b border-zinc-700">{children}</thead>
  ),
  tbody: ({ children }: { children?: React.ReactNode }) => (
    <tbody className="divide-y divide-zinc-800">{children}</tbody>
  ),
  tr: ({ children }: { children?: React.ReactNode }) => (
    <tr>{children}</tr>
  ),
  th: ({ children }: { children?: React.ReactNode }) => (
    <th className="px-3 py-1.5 text-left text-xs font-semibold text-zinc-300">{children}</th>
  ),
  td: ({ children }: { children?: React.ReactNode }) => (
    <td className="px-3 py-1.5 text-zinc-400">{children}</td>
  ),
};

// ─── Copy Button ───────────────────────────────────────────────────

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [text]);

  return (
    <button
      onClick={handleCopy}
      className="flex items-center gap-1 text-[11px] text-zinc-600 hover:text-zinc-400 transition-colors"
    >
      {copied ? (
        <Check className="h-3 w-3" />
      ) : (
        <Copy className="h-3 w-3" />
      )}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

// ─── Undo Modal ───────────────────────────────────────────────────

function UndoModal({
  message,
  hasCommit,
  subsequentCount,
  onConfirm,
  onCancel,
}: {
  message: string;
  hasCommit: boolean;
  subsequentCount: number;
  onConfirm: (revert: boolean) => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-zinc-900 border border-zinc-700 rounded-xl max-w-md w-full mx-4 p-5 space-y-4">
        <h3 className="font-semibold text-zinc-100">Undo this message?</h3>

        <div className="text-zinc-400 text-sm truncate">
          &ldquo;{message}&rdquo;
        </div>

        {subsequentCount > 0 && (
          <p className="text-yellow-400/80 text-xs flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {subsequentCount} message{subsequentCount > 1 ? "s" : ""} after this will also be removed.
          </p>
        )}

        <div className="flex flex-col gap-2 pt-1">
          {hasCommit ? (
            <>
              <button
                onClick={() => onConfirm(true)}
                className="w-full rounded-lg bg-black border border-red-500/70 px-4 py-2.5 text-sm text-white hover:bg-red-950/40 transition-colors text-left"
              >
                <span className="font-medium">Undo &amp; revert files</span>
                <span className="text-[11px] text-zinc-500 block mt-0.5">
                  Roll back code to before this message was sent
                </span>
              </button>
              <button
                onClick={() => onConfirm(false)}
                className="w-full rounded-lg bg-black border border-zinc-600 px-4 py-2.5 text-sm text-white hover:bg-zinc-800 transition-colors text-left"
              >
                <span className="font-medium">Undo &amp; keep files</span>
                <span className="text-[11px] text-zinc-500 block mt-0.5">
                  Remove from chat history but don&apos;t touch any files
                </span>
              </button>
            </>
          ) : (
            <button
              onClick={() => onConfirm(false)}
              className="w-full rounded-lg bg-black border border-zinc-600 px-4 py-2.5 text-sm text-white hover:bg-zinc-800 transition-colors"
            >
              Undo
            </button>
          )}
          <button
            onClick={onCancel}
            className="w-full rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── User Message Bubble ───────────────────────────────────────────

function UserMessage({
  text,
  images,
  meta,
  onUndo,
}: {
  text: string;
  images?: AttachedImage[];
  meta?: MessageMeta | null;
  onUndo?: (meta: MessageMeta) => void;
}) {
  return (
    <div className="flex flex-col items-end gap-1 my-3">
      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-green-500/10 border border-green-500/20 px-4 py-2.5 text-sm text-zinc-100">
        {images && images.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2">
            {images.map((img) => (
              <img
                key={img.id}
                src={`data:${img.mimeType};base64,${img.data}`}
                alt={img.name}
                className="max-h-48 max-w-full rounded-lg object-cover"
              />
            ))}
          </div>
        )}
        {text}
      </div>
      <div className="flex items-center gap-2">
        {onUndo && meta && (
          <button
            onClick={() => onUndo(meta)}
            className="flex items-center gap-1 text-[11px] text-zinc-600 hover:text-zinc-400 transition-colors"
            title="Undo this message"
          >
            <Undo2 className="h-3 w-3" />
            Undo
          </button>
        )}
        <CopyButton text={text} />
      </div>
    </div>
  );
}

// ─── Collapsed Previous Turn ───────────────────────────────────────

function CollapsedTurn({
  userMessage,
  responseLines,
  model,
  historicToolCalls,
  blocks,
  meta,
  onUndo,
}: {
  userMessage: string;
  responseLines: string[];
  model?: string;
  historicToolCalls?: ToolCallData[];
  blocks?: ContentBlock[];
  meta?: MessageMeta | null;
  onUndo?: (meta: MessageMeta) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  // Filter out commit messages from display lines
  const contentLines = responseLines.filter((l) => !l.startsWith("✓"));
  const preview =
    contentLines.find((l) => l.trim().length > 0)?.slice(0, 120) || "";

  // Build a tool call lookup from historicToolCalls for block-based rendering
  const toolCallMap = new Map<string, ToolCallData>();
  if (historicToolCalls) {
    for (const tc of historicToolCalls) toolCallMap.set(tc.id, tc);
  }

  const hasBlocks = blocks && blocks.length > 0;

  return (
    <div className="my-2">
      <UserMessage text={userMessage} meta={meta} onUndo={onUndo} />

      {(contentLines.length > 0 || (historicToolCalls && historicToolCalls.length > 0)) && (
        <>
          {expanded ? (
            <div>
              <button
                onClick={() => setExpanded(false)}
                className="flex items-center gap-1 text-zinc-600 hover:text-zinc-400 text-xs py-0.5 transition-colors mb-1"
              >
                <ChevronDown className="h-3 w-3" />
                <span>collapse</span>
              </button>
              {hasBlocks ? (
                <>
                  {blocks.map((block, i) => {
                    if (block.type === "tools") {
                      const blockToolCalls = block.ids
                        .map((id) => toolCallMap.get(id))
                        .filter(Boolean) as ToolCallData[];
                      return blockToolCalls.length > 0 ? (
                        <ToolCallGroup key={`block-${i}`} toolCalls={blockToolCalls} />
                      ) : null;
                    }
                    // text block
                    const isFirstText = blocks.findIndex((b) => b.type === "text") === i;
                    const lines = block.content.split("\n").filter((l) => !l.startsWith("✓"));
                    return (
                      <div key={`block-${i}`}>
                        {isFirstText && model && (
                          <div className="text-[11px] text-zinc-600 mb-1">{formatModelLabel(model)}</div>
                        )}
                        {lines.map((line, j) =>
                          line.startsWith("error:") ? (
                            <div key={j} className="text-red-400 text-sm py-0.5">{line}</div>
                          ) : (
                            <div key={j} className="text-zinc-300 text-sm leading-relaxed prose-invert max-w-none">
                              <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{line}</ReactMarkdown>
                            </div>
                          )
                        )}
                      </div>
                    );
                  })}
                </>
              ) : (
                <>
                  {historicToolCalls && historicToolCalls.length > 0 && (
                    <ToolCallGroup toolCalls={historicToolCalls} />
                  )}
                  {model && (
                    <div className="text-[11px] text-zinc-600 mb-1">{formatModelLabel(model)}</div>
                  )}
                  {contentLines.map((line, i) =>
                    line.startsWith("error:") ? (
                      <div key={i} className="text-red-400 text-sm py-0.5">{line}</div>
                    ) : (
                      <div key={i} className="text-zinc-300 text-sm leading-relaxed prose-invert max-w-none">
                        <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{line}</ReactMarkdown>
                      </div>
                    )
                  )}
                </>
              )}
            </div>
          ) : (
            <button
              onClick={() => setExpanded(true)}
              className="flex items-center gap-1 text-zinc-600 hover:text-zinc-400 text-xs py-0.5 transition-colors w-full text-left"
            >
              <ChevronRight className="h-3 w-3 shrink-0" />
              <span className="truncate opacity-50">{preview}</span>
            </button>
          )}
        </>
      )}
    </div>
  );
}

// ─── Stats Bar ─────────────────────────────────────────────────────

function StatsBar({
  usage,
  toolCalls,
}: {
  usage: UsageData | null;
  toolCalls: ToolCallData[];
}) {
  if (!usage || usage.totalCost === 0) return null;

  // Find files that were edited
  const editedFiles = new Map<string, { added: number; removed: number }>();
  for (const tc of toolCalls) {
    if (tc.fileChange) {
      const fp = tc.fileChange.filePath;
      const existing = editedFiles.get(fp) || { added: 0, removed: 0 };
      const oldL = tc.fileChange.oldContent.split("\n");
      const newL = tc.fileChange.newContent.split("\n");
      const max = Math.max(oldL.length, newL.length);
      for (let i = 0; i < max; i++) {
        if (oldL[i] !== newL[i]) {
          if (newL[i] !== undefined) existing.added++;
          if (oldL[i] !== undefined) existing.removed++;
        }
      }
      editedFiles.set(fp, existing);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-600 font-mono mt-2 mb-3">
      <span>{formatCost(usage.totalCost)}</span>
      <span className="text-zinc-800">·</span>
      <span>
        {formatTokenCount(usage.inputTokens)} in / {formatTokenCount(usage.outputTokens)} out
      </span>
      {usage.cacheReadTokens > 0 && usage.inputTokens > 0 && (
        <>
          <span className="text-zinc-800">·</span>
          <span>{Math.round((usage.cacheReadTokens / usage.inputTokens) * 100)}% cache</span>
        </>
      )}

      {/* Edited file badges */}
      {Array.from(editedFiles.entries()).map(([fp, stats]) => (
        <span
          key={fp}
          className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900 border border-zinc-800 px-2 py-0.5"
        >
          <span className="text-zinc-500 truncate max-w-[200px]">{fp}</span>
          {stats.added > 0 && <span className="text-green-500">+{stats.added}</span>}
          {stats.removed > 0 && <span className="text-red-500">-{stats.removed}</span>}
        </span>
      ))}
    </div>
  );
}

// ─── Main Component ────────────────────────────────────────────────

export interface ExternalMessage {
  displayText: string;
  actualText: string;
  key: number;
}

export function ChatPanel({
  agentId,
  agent,
  selectedModel,
  initialMessage,
  externalMessage,
  mode,
  onGeneratingChange,
  onReady,
  onUsageChange,
}: {
  agentId: string;
  agent: Agent;
  selectedModel: string;
  initialMessage?: string;
  externalMessage?: ExternalMessage;
  mode: "plan" | "build";
  onGeneratingChange?: (generating: boolean) => void;
  onReady?: () => void;
  onUsageChange?: (usage: UsageData) => void;
}) {
  const [lines, setLines] = useState<string[]>([]);
  const [, setRawEvents] = useState<RawEventData[]>([]);
  const [input, setInput] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingContent, setStreamingContent] = useState("");
  const [thinkingContent, setThinkingContent] = useState("");
  const [, setCompletedThinking] = useState<string[]>([]);
  const [toolCalls, setToolCalls] = useState<Map<string, ToolCallData>>(
    new Map()
  );
  const [contentBlocks, setContentBlocks] = useState<ContentBlock[]>([]);
  const [responseModel, setResponseModel] = useState<string | null>(null);
  const [enabledMcps, setEnabledMcps] = useState<string[]>([]);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [sseReady, setSseReady] = useState(false);
  const [messageQueue, setMessageQueue] = useState<QueuedMessage[]>([]);
  const [messageMetas, setMessageMetas] = useState<MessageMeta[]>([]);
  const [undoTarget, setUndoTarget] = useState<MessageMeta | null>(null);
  const [sseGeneration, setSseGeneration] = useState(0);
  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const mcpInitializedRef = useRef(false);
  const wasGeneratingRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const processImageFile = useCallback((file: File) => {
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result as string;
      const parts = result?.split(",");
      if (!parts || parts.length < 2 || !parts[1]) {
        console.error("Unexpected FileReader result for", file.name);
        return;
      }
      const base64 = parts[1];
      setAttachedImages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          data: base64,
          mimeType: file.type,
          name: file.name,
        },
      ]);
    };
    reader.readAsDataURL(file);
  }, []);

  // Global drag-and-drop for images
  useEffect(() => {
    function onDragOver(e: DragEvent) {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        setIsDragOver(true);
      }
    }
    function onDragLeave(e: DragEvent) {
      // Only clear if leaving the window
      if (!e.relatedTarget) setIsDragOver(false);
    }
    function onDrop(e: DragEvent) {
      e.preventDefault();
      setIsDragOver(false);
      const files = Array.from(e.dataTransfer?.files || []);
      files.forEach(processImageFile);
    }
    function onPaste(e: ClipboardEvent) {
      const items = Array.from(e.clipboardData?.items || []);
      items.forEach((item) => {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) processImageFile(file);
        }
      });
    }

    document.addEventListener("dragover", onDragOver);
    document.addEventListener("dragleave", onDragLeave);
    document.addEventListener("drop", onDrop);
    document.addEventListener("paste", onPaste);
    return () => {
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("dragleave", onDragLeave);
      document.removeEventListener("drop", onDrop);
      document.removeEventListener("paste", onPaste);
    };
  }, [processImageFile]);

  // Fetch message metadata (commit tracking) for undo support
  const fetchMessageMetas = useCallback(async () => {
    try {
      const res = await fetch(`/api/agents/${agentId}/chat/messages`);
      if (res.ok) {
        const data = await res.json();
        setMessageMetas(data.messages || []);
      }
    } catch { /* non-critical */ }
  }, [agentId]);

  // Refresh metas when generation completes
  useEffect(() => {
    if (wasGeneratingRef.current && !isGenerating) {
      fetchMessageMetas();
    }
  }, [isGenerating, fetchMessageMetas]);

  // Initial fetch
  useEffect(() => {
    fetchMessageMetas();
  }, [fetchMessageMetas]);

  const isAtBottom = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return true;
    return container.scrollHeight - container.scrollTop - container.clientHeight < 50;
  }, []);

  // Notify parent when SSE is ready
  useEffect(() => {
    if (sseReady) onReady?.();
  }, [sseReady, onReady]);

  // Load persisted MCP selections
  useEffect(() => {
    if (mcpInitializedRef.current) return;
    mcpInitializedRef.current = true;

    (async () => {
      try {
        const agentRes = await fetch(`/api/agents/${agentId}`);
        if (!agentRes.ok) return;
        const agentData = await agentRes.json();
        const persisted = agentData.agent?.mcpConfig;

        if (persisted) {
          try {
            const parsed = JSON.parse(persisted);
            if (Array.isArray(parsed)) {
              setEnabledMcps(parsed);
              return;
            }
          } catch { /* fall through */ }
        }

        const defaultsRes = await fetch("/api/settings/mcp");
        if (!defaultsRes.ok) return;
        const defaultsData = await defaultsRes.json();
        const defaults: string[] = defaultsData.defaults || [];
        if (defaults.length > 0) setEnabledMcps(defaults);