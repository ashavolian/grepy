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
      // result is like "data:image/png;base64,ABC123"
      const base64 = result.split(",")[1];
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
      } catch { /* non-critical */ }
    })();
  }, [agentId]);

  useEffect(() => {
    onGeneratingChange?.(isGenerating);
  }, [isGenerating, onGeneratingChange]);

  useEffect(() => {
    if (usage) onUsageChange?.(usage);
  }, [usage, onUsageChange]);

  // SSE connection
  useEffect(() => {
    setSseReady(false);
    const es = new EventSource(`/api/agents/${agentId}/chat/stream`);
    eventSourceRef.current = es;

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);

        switch (data.type) {
          case "init": {
            const initLines: string[] = data.outputLines || [];
            setLines(initLines);
            setRawEvents([]);

            // Restore responseModel and tool calls from meta lines in the last turn
            const allRestoredToolCalls = new Map<string, ToolCallData>();
            for (let i = initLines.length - 1; i >= 0; i--) {
              const line = initLines[i];
              if (line.startsWith("> ")) break;
              if (line.startsWith("<!--meta:") && line.endsWith("-->")) {
                try {
                  const meta = JSON.parse(line.slice(9, -3));
                  if (meta.model) setResponseModel(meta.model);
                  if (meta.toolCalls?.length) {
                    for (const tc of meta.toolCalls) allRestoredToolCalls.set(tc.id, tc);
                  }
                } catch { /* ignore */ }
              }
            }
            if (allRestoredToolCalls.size > 0 && !data.toolCalls?.length) {
              setToolCalls(allRestoredToolCalls);
            }

            if (data.message?.content && !data.done) {
              setStreamingContent(data.message.content);
              setIsGenerating(true);
            } else {
              setIsGenerating(false);
              setStreamingContent("");

              // Rebuild interleaved content blocks from persisted lines.
              // Lines after the last user message follow this pattern:
              //   <!--meta:{model, toolCalls?}--> → tools block (if toolCalls present)
              //   text line                       → text block
              const restoredBlocks: ContentBlock[] = [];
              const lastUserIdx = initLines.reduce(
                (acc: number, l: string, i: number) => (l.startsWith("> ") ? i : acc),
                -1
              );

              if (lastUserIdx >= 0) {
                const afterUser = initLines.slice(lastUserIdx + 1);
                for (const line of afterUser) {
                  if (line.startsWith("<!--meta:") && line.endsWith("-->")) {
                    try {
                      const meta = JSON.parse(line.slice(9, -3));
                      if (meta.toolCalls?.length) {
                        const ids = meta.toolCalls.map((tc: any) => tc.id as string);
                        restoredBlocks.push({ type: "tools", ids });
                      }
                    } catch { /* ignore */ }
                  } else if (line.startsWith("error:") || line.startsWith("✓")) {
                    // Skip error and commit lines (rendered separately)
                  } else {
                    // Text content — new text block per line (each was a separate LLM turn)
                    restoredBlocks.push({ type: "text", content: line });
                  }
                }
              }

              setContentBlocks(restoredBlocks);
            }
            if (data.toolCalls?.length) {
              const map = new Map<string, ToolCallData>();
              for (const tc of data.toolCalls) {
                map.set(tc.id, tc);
              }
              if (data.fileChanges?.length) {
                for (const fc of data.fileChanges) {
                  const tc = map.get(fc.changeId);
                  if (tc) {
                    tc.fileChange = {
                      filePath: fc.filePath,
                      oldContent: fc.oldContent,
                      newContent: fc.newContent,
                    };
                  }
                }
              }
              setToolCalls(map);
            }
            if (data.usage) setUsage(data.usage as UsageData);
            setSseReady(true);
            break;
          }

          case "usage":
            setUsage((prev) => ({
              inputTokens: data.inputTokens ?? prev?.inputTokens ?? 0,
              outputTokens: data.outputTokens ?? prev?.outputTokens ?? 0,
              cacheReadTokens: data.cacheReadTokens ?? prev?.cacheReadTokens ?? 0,
              cacheWriteTokens: data.cacheWriteTokens ?? prev?.cacheWriteTokens ?? 0,
              totalCost: data.totalCost ?? prev?.totalCost ?? 0,
            }));
            break;

          case "message":
            if (data.isGenerating) {
              setStreamingContent(data.content || "");
              setIsGenerating(true);
            } else {
              const finalContent = data.content || "";
              setStreamingContent("");
              setIsGenerating(false);
              // Add meta line (tool calls + model) to lines BEFORE text so
              // collapsed previous turns can reconstruct tool call history.
              if (data.metaLine) {
                setLines((prev) => [...prev, data.metaLine]);
              }
              if (finalContent) {
                setContentBlocks((prev) => [...prev, { type: "text", content: finalContent }]);
                setLines((prev) => [...prev, finalContent]);
              }
              setThinkingContent((prev) => {
                if (prev) setCompletedThinking((ct) => [...ct, prev]);
                return "";
              });
            }
            break;

          case "thinking":
            if (data.isThinking) {
              setThinkingContent(data.content || "");
            } else {
              setCompletedThinking((prev) => [...prev, data.content || ""]);
              setThinkingContent("");
            }
            break;

          case "output":
            setLines((prev) => [...prev, data.line]);
            break;

          case "file_change":
            setToolCalls((prev) => {
              const tc = prev.get(data.changeId);
              if (tc) {
                const next = new Map(prev);
                next.set(data.changeId, {
                  ...tc,
                  fileChange: {
                    filePath: data.filePath,
                    oldContent: data.oldContent,
                    newContent: data.newContent,
                  },
                });
                return next;
              }
              return prev;
            });
            break;

          case "error":
            setLines((prev) => [...prev, `error: ${data.message || "Unknown error"}`]);
            break;

          case "exit":
            setIsGenerating(false);
            setStreamingContent("");
            setThinkingContent((prev) => {
              if (prev) setCompletedThinking((ct) => [...ct, prev]);
              return "";
            });
            break;

          case "tool_call":
            if (data.id) {
              const toolId = data.id as string;
              setToolCalls((prev) => {
                const next = new Map(prev);
                const existing = prev.get(toolId);
                next.set(toolId, {
                  id: toolId,
                  name: (data.name || existing?.name || "") as string,
                  args: (data.args || existing?.args || {}) as Record<string, unknown>,
                  status: (data.status || "running") as ToolCallData["status"],
                  result: data.result as string | undefined,
                  fileChange: data.fileChange || existing?.fileChange,
                });
                return next;
              });
              // Add tool to the current tool group in contentBlocks,
              // or start a new tool group if the last block isn't one
              if (data.status === "running") {
                setContentBlocks((prev) => {
                  const last = prev[prev.length - 1];
                  if (last?.type === "tools") {
                    if (last.ids.includes(toolId)) return prev;
                    const updated = [...prev];
                    updated[updated.length - 1] = { type: "tools", ids: [...last.ids, toolId] };
                    return updated;
                  }
                  return [...prev, { type: "tools", ids: [toolId] }];
                });
              }
            }
            break;

          case "raw_event":
            if (data.eventType && data.payload) {
              setRawEvents((prev) => [
                ...prev,
                {
                  type: data.eventType as string,
                  payload: data.payload as Record<string, unknown>,
                  timestamp: (data.timestamp as number) || Date.now(),
                },
              ]);
            }
            break;
        }
      } catch { /* ignore malformed */ }
    };

    es.onerror = () => {};

    return () => {
      es.close();
      eventSourceRef.current = null;
    };
  }, [agentId, sseGeneration]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll management
  const hasScrolledInitially = useRef(false);
  useEffect(() => {
    if (sseReady && !hasScrolledInitially.current) {
      hasScrolledInitially.current = true;
      bottomRef.current?.scrollIntoView({ behavior: "auto" });
    }
  }, [sseReady, lines]);

  useEffect(() => {
    hasScrolledInitially.current = false;
  }, [agentId]);

  useEffect(() => {
    if (isAtBottom()) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [lines, streamingContent, thinkingContent, toolCalls, isAtBottom]);

  // Auto-send initial message when SSE is ready and chat is empty
  const initialMessageSent = useRef(false);
  useEffect(() => {
    if (
      !initialMessage ||
      initialMessageSent.current ||
      !sseReady ||
      isGenerating
    ) return;

    // Only auto-send if this is a fresh conversation (no existing messages)
    if (lines.length > 0) return;

    initialMessageSent.current = true;
    const msg = initialMessage.trim();
    if (!msg) return;

    // Check for any pending images stored by CreateAgentDialog
    let pendingImages: Array<{ data: string; media_type: string }> | undefined;
    try {
      const stored = sessionStorage.getItem(`grepy:pendingImages:${agentId}`);
      if (stored) {
        pendingImages = JSON.parse(stored);
        sessionStorage.removeItem(`grepy:pendingImages:${agentId}`);
      }
    } catch {
      // ignore
    }

    setLines((prev) => [...prev, `> ${msg}`]);
    setIsGenerating(true);
    setResponseModel(selectedModel || null);

    fetch(`/api/agents/${agentId}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: msg,
        ...(selectedModel ? { model: selectedModel } : {}),
        ...(enabledMcps.length > 0 ? { enabledMcps } : {}),
        mode,
        ...(pendingImages && pendingImages.length > 0 ? { images: pendingImages } : {}),
      }),
    })
      .then((res) => {
        if (!res.ok) {
          return res.json().then((data) => {
            setLines((prev) => [...prev, `error: ${data.error || "Failed to send message"}`]);
            setIsGenerating(false);
          });
        }
      })
      .catch(() => {
        setLines((prev) => [...prev, "error: Failed to communicate with agent"]);
        setIsGenerating(false);
      });
  }, [initialMessage, sseReady, isGenerating, lines.length, agentId, selectedModel, enabledMcps, mode]);

  // Handle external messages (e.g. "Address review comments" from PR panel)
  const lastExternalKeyRef = useRef<number>(0);
  useEffect(() => {
    if (!externalMessage || !sseReady) return;
    if (externalMessage.key === lastExternalKeyRef.current) return;
    lastExternalKeyRef.current = externalMessage.key;

    // Show italicized display text as the user message, send the actual text
    setLines((prev) => [...prev, `> *${externalMessage.displayText}*`]);
    setIsGenerating(true);
    setResponseModel(selectedModel || null);
    setThinkingContent("");
    setCompletedThinking([]);
    setToolCalls(new Map());
    setContentBlocks([]);
    setUsage(null);

    fetch(`/api/agents/${agentId}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: externalMessage.actualText,
        ...(selectedModel ? { model: selectedModel } : {}),
        ...(enabledMcps.length > 0 ? { enabledMcps } : {}),
        mode,
      }),
    })
      .then((res) => {
        if (!res.ok) {
          return res.json().then((data) => {
            setLines((prev) => [...prev, `error: ${data.error || "Failed to send message"}`]);
            setIsGenerating(false);
          });
        }
      })
      .catch(() => {
        setLines((prev) => [...prev, "error: Failed to communicate with agent"]);
        setIsGenerating(false);
      });
  }, [externalMessage, sseReady, agentId, selectedModel, enabledMcps, mode]);

  const dispatchMessage = useCallback(async (msg: string, imgs?: AttachedImage[]) => {
    setIsGenerating(true);
    setResponseModel(selectedModel || null);
    setThinkingContent("");
    setCompletedThinking([]);
    setToolCalls(new Map());
    setContentBlocks([]);
    setUsage(null);
    setLines((prev) => [...prev, `> ${msg}`]);

    try {
      const res = await fetch(`/api/agents/${agentId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: msg,
          ...(selectedModel ? { model: selectedModel } : {}),
          ...(enabledMcps.length > 0 ? { enabledMcps } : {}),
          mode,
          ...(imgs && imgs.length > 0 ? { images: imgs.map(i => ({ data: i.data, media_type: i.mimeType })) } : {}),
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        setLines((prev) => [...prev, `error: ${data.error || "Failed to send message"}`]);
        setIsGenerating(false);
      }
    } catch {
      setLines((prev) => [...prev, "error: Failed to communicate with agent"]);
      setIsGenerating(false);
    }
  }, [agentId, selectedModel, enabledMcps, mode]);

  const sendMessage = useCallback(async () => {
    if (!input.trim() && attachedImages.length === 0) return;

    const msg = input.trim();
    const imgs = [...attachedImages];
    setInput("");
    setAttachedImages([]);

    if (isGenerating) {
      setMessageQueue((prev) => [...prev, { id: crypto.randomUUID(), text: msg }]);
      return;
    }

    dispatchMessage(msg, imgs);
  }, [input, attachedImages, isGenerating, dispatchMessage]);

  // Drain queue when generation completes
  useEffect(() => {
    if (wasGeneratingRef.current && !isGenerating) {
      setMessageQueue((prev) => {
        if (prev.length === 0) return prev;
        const [first, ...rest] = prev;
        // Use setTimeout to avoid dispatching during render
        setTimeout(() => dispatchMessage(first.text), 0);
        return rest;
      });
    }
    wasGeneratingRef.current = isGenerating;
  }, [isGenerating, dispatchMessage]);

  const stopGeneration = useCallback(async () => {
    setIsGenerating(false);
    setStreamingContent("");
    try {
      await fetch(`/api/agents/${agentId}/chat/interrupt`, { method: "POST" });
    } catch { /* best-effort */ }
  }, [agentId]);

  const removeFromQueue = useCallback((id: string) => {
    setMessageQueue((prev) => prev.filter((m) => m.id !== id));
  }, []);

  const moveQueueItemUp = useCallback((id: string) => {
    setMessageQueue((prev) => {
      const idx = prev.findIndex((m) => m.id === id);
      if (idx <= 0) return prev;
      const next = [...prev];
      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
      return next;
    });
  }, []);

  const moveQueueItemDown = useCallback((id: string) => {
    setMessageQueue((prev) => {
      const idx = prev.findIndex((m) => m.id === id);
      if (idx < 0 || idx >= prev.length - 1) return prev;
      const next = [...prev];
      [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
      return next;
    });
  }, []);

  const sendImmediately = useCallback(async (id: string) => {
    const item = messageQueue.find((m) => m.id === id);
    if (!item) return;
    setMessageQueue((prev) => prev.filter((m) => m.id !== id));
    // Interrupt current generation first
    try {
      await fetch(`/api/agents/${agentId}/chat/interrupt`, { method: "POST" });
    } catch { /* best-effort */ }
    setIsGenerating(false);
    setStreamingContent("");
    // Small delay to let interrupt propagate
    setTimeout(() => dispatchMessage(item.text), 100);
  }, [agentId, messageQueue, dispatchMessage]);

  const handleUndo = useCallback(async (meta: MessageMeta, revert: boolean) => {
    setUndoTarget(null);
    try {
      const res = await fetch(`/api/agents/${agentId}/chat/undo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId: meta.id, revert }),
      });
      if (res.ok) {
        const data = await res.json();
        // Reload the buffer from the server
        const bufRes = await fetch(`/api/agents/${agentId}/chat/stream`);
        if (bufRes.ok) {
          // The buffer was rebuilt server-side; we need to refresh the page state
          // Simplest: reload lines from the SSE reconnection
        }
        // Reset UI state and reconnect SSE to reload from server
        await fetchMessageMetas();
        setLines([]);
        setStreamingContent("");
        setContentBlocks([]);
        setToolCalls(new Map());
        // Bump generation to trigger SSE effect cleanup + reconnect
        setSseGeneration((g) => g + 1);
        // Re-fill input with original message for editing
        if (data.originalMessage) {
          setInput(data.originalMessage);
          setTimeout(() => inputRef.current?.focus(), 100);
        }
      }
    } catch {
      // best-effort
    }
  }, [agentId, fetchMessageMetas]);

  // Always show modal for confirmation, but only show revert option when there are file changes
  const handleUndoRequest = useCallback((meta: MessageMeta) => {
    setUndoTarget(meta);
  }, []);

  // ── Group lines into turns ──
  interface Turn {
    userMessage: string;
    responseLines: string[];
    model?: string;
    historicToolCalls?: ToolCallData[];
    blocks?: ContentBlock[];
  }
  const turns: Turn[] = [];
  let currentTurn: Turn | null = null;

  for (const line of lines) {
    if (line.startsWith("> ")) {
      if (currentTurn) turns.push(currentTurn);
      currentTurn = { userMessage: line.slice(2), responseLines: [], blocks: [] };
    } else if (line.startsWith("<!--meta:") && line.endsWith("-->")) {
      // Parse turn metadata (model, tool calls)
      try {
        const json = line.slice(9, -3);
        const meta = JSON.parse(json);
        if (currentTurn) {
          if (meta.model) currentTurn.model = meta.model;
          if (meta.toolCalls) {
            currentTurn.historicToolCalls = [
              ...(currentTurn.historicToolCalls || []),
              ...meta.toolCalls,
            ];
            const ids = meta.toolCalls.map((tc: ToolCallData) => tc.id as string);
            // Merge consecutive tool blocks
            const lastBlock = currentTurn.blocks![currentTurn.blocks!.length - 1];
            if (lastBlock && lastBlock.type === "tools") {
              lastBlock.ids.push(...ids);
            } else {
              currentTurn.blocks!.push({ type: "tools", ids });
            }
          }
        }
      } catch { /* ignore malformed meta */ }
    } else if (currentTurn) {
      currentTurn.responseLines.push(line);
      // Add text to blocks, merging consecutive text lines
      if (line.trim().length > 0) {
        const lastBlock = currentTurn.blocks![currentTurn.blocks!.length - 1];
        if (lastBlock && lastBlock.type === "text") {
          lastBlock.content += "\n" + line;
        } else {
          currentTurn.blocks!.push({ type: "text", content: line });
        }
      }
    } else {
      turns.push({ userMessage: "", responseLines: [line] });
    }
  }
  if (currentTurn) turns.push(currentTurn);

  const lastUserTurnIdx = turns.reduce((acc, t, i) => (t.userMessage ? i : acc), -1);
  const toolCallArray = Array.from(toolCalls.values());

  return (
    <div className={`flex h-full flex-col bg-[#09090b] ${sseReady ? "animate-chat-enter" : "opacity-0"}`}>
      {/* ── Chat Output ───────────────────────────────── */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto overflow-x-hidden"
      >
        <div className="max-w-3xl mx-auto px-4 py-4">
          {/* Empty state */}
          {sseReady && lines.length === 0 && !isGenerating && (
            <div className="flex flex-col items-center justify-center text-center py-20 text-zinc-500">
              <Terminal className="h-8 w-8 mb-4 text-zinc-600" />
              <p className="text-sm">Send a message to get started.</p>
            </div>
          )}

          {/* Conversation turns */}
          {sseReady &&
            turns.map((turn, idx) => {
              const isLastUserTurn = idx === lastUserTurnIdx;
              // Match meta by content — DB stores "> message", turns store "message"
              const meta = turn.userMessage
                ? messageMetas.find((m) => m.content === turn.userMessage) || null
                : null;

              // System output before any user message
              if (!turn.userMessage) {
                return (
                  <div key={idx}>
                    {turn.responseLines.map((line, i) => (
                      <div
                        key={i}
                        className="whitespace-pre-wrap break-words py-0.5 text-sm text-zinc-500"
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                );
              }

              // Previous turns: collapsed
              if (!isLastUserTurn) {
                return (
                  <CollapsedTurn
                    key={idx}
                    userMessage={turn.userMessage}
                    responseLines={turn.responseLines}
                    model={turn.model}
                    historicToolCalls={turn.historicToolCalls}
                    blocks={turn.blocks}
                    meta={meta}
                    onUndo={isGenerating ? undefined : handleUndoRequest}
                  />
                );
              }

              // Current turn: render user bubble + response.
              // When contentBlocks or streamingContent is active, they handle
              // the main response below this block, so we only show auxiliary lines here.
              // When neither is set (e.g. page reload), fall back to turn.responseLines.
              const hasLiveResponse = !!(contentBlocks.length > 0 || streamingContent || isGenerating);
              // Filter out commit messages from response lines — shown as a badge instead
              const contentLines = turn.responseLines.filter((l) => !l.startsWith("✓"));
              const hasCommit = turn.responseLines.some((l) => l.startsWith("✓"));
              return (
                <div key={idx}>
                  <UserMessage text={turn.userMessage} meta={meta} onUndo={isGenerating ? undefined : handleUndoRequest} />
                  {hasLiveResponse ? (
                    // Only show error lines while streaming
                    contentLines
                      .filter((line) => line.startsWith("error:"))
                      .map((line, i) => (
                        <div key={i} className="text-red-400 text-sm py-0.5">{line}</div>
                      ))
                  ) : (
                    // Fallback: render all response lines (page reload, no active response)
                    <>
                      {turn.blocks && turn.blocks.length > 0 ? (
                        // Render with chronological interleaving
                        turn.blocks.map((block, i) => {
                          if (block.type === "tools") {
                            const tcMap = new Map<string, ToolCallData>();
                            if (turn.historicToolCalls) {
                              for (const tc of turn.historicToolCalls) tcMap.set(tc.id, tc);
                            }
                            const blockToolCalls = block.ids
                              .map((id) => tcMap.get(id))
                              .filter(Boolean) as ToolCallData[];
                            return blockToolCalls.length > 0 ? (
                              <ToolCallGroup key={`block-${i}`} toolCalls={blockToolCalls} />
                            ) : null;
                          }
                          const isFirstText = turn.blocks!.findIndex((b) => b.type === "text") === i;
                          const bLines = block.content.split("\n").filter((l) => !l.startsWith("✓"));
                          return (
                            <div key={`block-${i}`}>
                              {isFirstText && (turn.model || selectedModel) && (
                                <div className="text-[11px] text-zinc-600 mt-2 mb-1">
                                  {formatModelLabel(turn.model || selectedModel)}
                                </div>
                              )}
                              {bLines.map((line, j) =>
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
                        })
                      ) : (
                        // Legacy fallback: no blocks available
                        <>
                          {turn.historicToolCalls && turn.historicToolCalls.length > 0 && (
                            <ToolCallGroup toolCalls={turn.historicToolCalls} />
                          )}
                          {contentLines.length > 0 && (turn.model || selectedModel) && (
                            <div className="text-[11px] text-zinc-600 mt-2 mb-1">
                              {formatModelLabel(turn.model || selectedModel)}
                            </div>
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
                      {contentLines.length > 0 && (
                        <CopyButton text={contentLines.filter((l) => !l.startsWith("error:")).join("\n")} />
                      )}
                    </>
                  )}
                  {hasCommit && (
                    <div className="text-zinc-600 text-[11px] mt-1">✓ changes committed</div>
                  )}
                </div>
              );
            })}

          {/* Interleaved content blocks: text segments + tool call groups in chronological order */}
          {/* Merge adjacent tool blocks into single groups for cleaner display */}
          {sseReady && (() => {
            const merged: ContentBlock[] = [];
            for (const block of contentBlocks) {
              const last = merged[merged.length - 1];
              if (block.type === "tools" && last?.type === "tools") {
                merged[merged.length - 1] = { type: "tools", ids: [...last.ids, ...block.ids] };
              } else {
                merged.push(block);
              }
            }
            return merged;
          })().map((block, i) => {
            if (block.type === "tools") {
              const blockToolCalls = block.ids
                .map((id) => toolCalls.get(id))
                .filter(Boolean) as ToolCallData[];
              return blockToolCalls.length > 0 ? (
                <ToolCallGroup key={`block-${i}`} toolCalls={blockToolCalls} />
              ) : null;
            }
            // text block
            const isFirstText = contentBlocks.findIndex((b) => b.type === "text") === i;
            return (
              <div key={`block-${i}`}>
                {isFirstText && (responseModel || selectedModel) && (
                  <div className="text-[11px] text-zinc-600 mt-3 mb-1">
                    {formatModelLabel(responseModel || selectedModel)}
                  </div>
                )}
                <div className="text-zinc-300 text-sm leading-relaxed prose-invert max-w-none">
                  <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
                    {block.content}
                  </ReactMarkdown>
                </div>
              </div>
            );
          })}

          {/* Streaming content (current turn, appended after content blocks) */}
          {sseReady && isGenerating && streamingContent && (
            <div>
              {contentBlocks.every((b) => b.type !== "text") && (responseModel || selectedModel) && (
                <div className="text-[11px] text-zinc-600 mt-3 mb-1">
                  {formatModelLabel(responseModel || selectedModel)}
                </div>
              )}
              <div className="text-zinc-200 text-sm leading-relaxed prose-invert max-w-none">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
                  {streamingContent}
                </ReactMarkdown>
                <span className="inline-block w-2 h-4 ml-0.5 bg-zinc-400 animate-pulse rounded-sm align-text-bottom" />
              </div>
            </div>
          )}

          {/* Copy button for all text content */}
          {sseReady && !isGenerating && contentBlocks.some((b) => b.type === "text") && (
            <CopyButton text={contentBlocks.filter((b): b is ContentBlock & { type: "text" } => b.type === "text").map((b) => b.content).join("\n")} />
          )}

          {/* Stats bar */}
          {sseReady && !isGenerating && (
            <StatsBar usage={usage} toolCalls={toolCallArray} />
          )}

          {/* Generating indicator (no content yet) */}
          {sseReady && isGenerating && !streamingContent && !contentBlocks.some((b) => b.type === "tools") && (
            <div className="flex items-center gap-2 text-zinc-500 py-4">
              <div className="flex gap-1">
                <span className="h-2 w-2 rounded-full bg-zinc-600 animate-bounce [animation-delay:0ms]" />
                <span className="h-2 w-2 rounded-full bg-zinc-600 animate-bounce [animation-delay:150ms]" />
                <span className="h-2 w-2 rounded-full bg-zinc-600 animate-bounce [animation-delay:300ms]" />
              </div>
            </div>
          )}

          {/* Spacer so floating controls don't cover content */}
          <div className="h-12" />
          <div ref={bottomRef} />
        </div>
      </div>

      {/* ── Message Queue Panel ─────────────────────────── */}
      {messageQueue.length > 0 && (
        <div className="relative z-30 border-t border-zinc-800/50 bg-zinc-900 px-2 sm:px-3 py-2">
          <div className="max-w-3xl mx-auto">
            <div className="text-[11px] font-medium text-zinc-500 mb-1.5">
              Queued ({messageQueue.length})
            </div>
            <div className="flex flex-col gap-1">
              {messageQueue.map((item, idx) => (
                <div
                  key={item.id}
                  className="group flex items-center gap-2 rounded-lg bg-zinc-800/60 border border-zinc-700/30 px-2.5 py-1.5 text-sm"
                >
                  <span className="text-[11px] text-zinc-600 font-mono w-4 shrink-0 text-center">
                    {idx + 1}
                  </span>
                  <span className="flex-1 text-zinc-300 truncate text-[13px]">
                    {item.text}
                  </span>
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                    <button
                      onClick={() => moveQueueItemUp(item.id)}
                      disabled={idx === 0}
                      className="p-0.5 text-zinc-500 hover:text-zinc-300 disabled:opacity-20 transition-colors"
                      title="Move up"
                    >
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => moveQueueItemDown(item.id)}
                      disabled={idx === messageQueue.length - 1}
                      className="p-0.5 text-zinc-500 hover:text-zinc-300 disabled:opacity-20 transition-colors"
                      title="Move down"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => sendImmediately(item.id)}
                      className="p-0.5 text-blue-400 hover:text-blue-300 transition-colors ml-0.5"
                      title="Send now"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => removeFromQueue(item.id)}
                      className="p-0.5 text-zinc-500 hover:text-red-400 transition-colors"
                      title="Remove"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── Input Area ──────────────────────────────────── */}
      <div className="p-2.5 sm:p-4">
        <div className="max-w-3xl mx-auto flex flex-col gap-1.5">
          {/* Image preview strip */}
          {attachedImages.length > 0 && (
            <div className="flex flex-wrap gap-2 px-1">
              {attachedImages.map((img) => (
                <div key={img.id} className="relative group">
                  <img
                    src={`data:${img.mimeType};base64,${img.data}`}
                    alt={img.name}
                    className="h-16 w-16 rounded-lg object-cover border border-zinc-700"
                  />
                  <button
                    onClick={() => setAttachedImages((prev) => prev.filter((i) => i.id !== img.id))}
                    className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-zinc-800 border border-zinc-600 text-zinc-300 hover:text-white hover:bg-zinc-700 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-center gap-2.5">
            <div className="flex-1 flex items-center rounded-2xl bg-zinc-900/80 border border-zinc-700/40 px-4 py-2.5 sm:py-3 focus-within:border-primary/40 focus-within:bg-zinc-900 focus-within:shadow-[0_0_0_1px_rgba(34,197,94,0.1),0_0_20px_-4px_rgba(34,197,94,0.12)] transition-all duration-200">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder="Type your message..."
                className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-zinc-500 disabled:opacity-30"
              />
              {/* Mobile-only paperclip button */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="sm:hidden mr-1.5 p-1.5 text-zinc-500 hover:text-zinc-300 transition-colors rounded-lg hover:bg-zinc-800"
                title="Attach image"
              >
                <Paperclip className="h-4 w-4" />
              </button>
              <MCPPicker
                agentId={agentId}
                enabledMcps={enabledMcps}
                onEnabledChange={setEnabledMcps}
              />
            </div>

            {isGenerating && !input.trim() && attachedImages.length === 0 ? (
              <button
                onClick={stopGeneration}
                className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 hover:text-red-300 hover:scale-105 active:scale-95 transition-all duration-150 shrink-0"
                title="Stop generating"
              >
                <Square className="h-4 w-4 fill-current" />
              </button>
            ) : isGenerating && (input.trim() || attachedImages.length > 0) ? (
              <button
                onClick={sendMessage}
                className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-400 hover:bg-blue-500/20 hover:text-blue-300 hover:scale-105 active:scale-95 transition-all duration-150 shrink-0"
                title="Add to queue"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            ) : (
              <button
                onClick={sendMessage}
                disabled={!input.trim() && attachedImages.length === 0}
                className="flex h-10 w-10 sm:h-11 sm:w-11 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-[0_0_16px_-2px_rgba(34,197,94,0.3)] hover:shadow-[0_0_24px_-2px_rgba(34,197,94,0.45)] hover:scale-105 active:scale-95 disabled:opacity-15 disabled:shadow-none disabled:hover:scale-100 transition-all duration-150 shrink-0"
                title="Send message"
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Hidden file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              Array.from(e.target.files || []).forEach(processImageFile);
              e.target.value = "";
            }}
          />
        </div>
      </div>

      {/* Drag-over overlay */}
      {isDragOver && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm pointer-events-none">
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="h-16 w-16 rounded-2xl bg-primary/20 border-2 border-primary/50 border-dashed flex items-center justify-center">
              <ImageIcon className="h-8 w-8 text-primary" />
            </div>
            <p className="text-white font-medium">Drop image to attach</p>
          </div>
        </div>
      )}

      {/* ── Undo Modal ─────────────────────────────────── */}
      {undoTarget && (
        <UndoModal
          message={undoTarget.content}
          hasCommit={!!undoTarget.commitSha}
          subsequentCount={
            undoTarget.id
              ? Math.max(0, messageMetas.length - 1 - messageMetas.findIndex((m) => m.id === undoTarget.id))
              : 0
          }
          onConfirm={(revert) => handleUndo(undoTarget, revert)}
          onCancel={() => setUndoTarget(null)}
        />
      )}
    </div>
  );
}
