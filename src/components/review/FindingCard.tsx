"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark as oneDarkBase } from "react-syntax-highlighter/dist/esm/styles/prism";

// Strip background colors from oneDark tokens to avoid highlight artifacts
const oneDark = Object.fromEntries(
  Object.entries(oneDarkBase).map(([key, value]) => [
    key,
    typeof value === "object" && value !== null
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([k]) => k !== "background" && k !== "backgroundColor"))
      : value,
  ])
);
import {
  AlertTriangle,
  AlertCircle,
  Lightbulb,
  Check,
  X,
  Loader2,
  ChevronDown,
  FileCode,
  RotateCcw,
} from "lucide-react";
import type { ReviewFinding, Severity } from "@/lib/review/types";

const severityConfig: Record<
  Severity,
  { icon: typeof AlertCircle; color: string; border: string; bg: string; glow: string; label: string }
> = {
  critical: {
    icon: AlertCircle,
    color: "text-red-400",
    border: "border-l-red-500",
    bg: "bg-red-500/10",
    glow: "",
    label: "Critical",
  },
  warning: {
    icon: AlertTriangle,
    color: "text-yellow-400",
    border: "border-l-yellow-500",
    bg: "bg-yellow-500/10",
    glow: "",
    label: "Warning",
  },
  suggestion: {
    icon: Lightbulb,
    color: "text-blue-400",
    border: "border-l-blue-500",
    bg: "bg-blue-500/10",
    glow: "",
    label: "Suggestion",
  },
};

const mdComponents = {
  p: ({ children }: { children?: React.ReactNode }) => (
    <p className="mb-2 last:mb-0 leading-relaxed">{children}</p>
  ),
  strong: ({ children }: { children?: React.ReactNode }) => (
    <strong className="font-semibold text-zinc-200">{children}</strong>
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
    <li className="text-zinc-400">{children}</li>
  ),
  blockquote: ({ children }: { children?: React.ReactNode }) => (
    <blockquote className="border-l-2 border-zinc-700 pl-3 my-2 text-zinc-500 italic">{children}</blockquote>
  ),
  pre({ children }: { children?: React.ReactNode }) {
    // In react-markdown v9, fenced code blocks render as <pre><code>…</code></pre>.
    // Extract language and content from the child <code> element.
    if (React.isValidElement(children)) {
      const { className, children: codeChildren } = children.props as { className?: string; children?: React.ReactNode };
      const match = /language-(\w+)/.exec(className || "");
      const content = String(codeChildren ?? "").replace(/\n$/, "");
      if (content) {
        return (
          <SyntaxHighlighter
            style={oneDark}
            language={match?.[1] || "text"}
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
};

interface FindingCardProps {
  finding: ReviewFinding;
  agentId: string;
  onUpdate: (finding: ReviewFinding) => void;
}

export function FindingCard({ finding, agentId, onUpdate }: FindingCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [acting, setActing] = useState(false);
  const [fixThinking, setFixThinking] = useState("");
  const [fixText, setFixText] = useState("");
  const [fixDiff, setFixDiff] = useState(finding.fixDiff ?? "");
  const [isStreaming, setIsStreaming] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState(0);
  const streamScrollRef = useRef<HTMLPreElement>(null);

  const config = severityConfig[finding.severity];
  const Icon = config.icon;

  useEffect(() => {
    if (expanded && contentRef.current) {
      requestAnimationFrame(() => {
        if (contentRef.current) {
          setContentHeight(contentRef.current.scrollHeight);
        }
      });
    }
  }, [expanded, finding.description, finding.fixError, fixDiff, fixThinking, fixText]);

  // Sync fixDiff from persisted finding data (e.g. on revisit)
  useEffect(() => {
    if (finding.fixDiff && !fixDiff) {
      setFixDiff(finding.fixDiff);
    }
  }, [finding.fixDiff]);

  // Always scroll stream output to bottom
  useEffect(() => {
    const el = streamScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [fixThinking, fixText]);

  const handleApproveAndFix = useCallback(async () => {
    setActing(true);
    setExpanded(true);
    setIsStreaming(true);
    setFixThinking("");
    setFixText("");
    setFixDiff("");

    onUpdate({ ...finding, status: "fixing", fixError: undefined });

    try {
      const res = await fetch(`/api/agents/${agentId}/review/${finding.id}/fix`, {
        method: "POST",
      });

      if (!res.ok) {
        const err = await res.text();
        onUpdate({ ...finding, status: "error", fixError: err });
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        onUpdate({ ...finding, status: "error", fixError: "No response body" });
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const payload = line.slice(6);
          if (payload === "[DONE]") {
            // status already updated by the diff event; skip
            continue;
          }
          try {
            const parsed = JSON.parse(payload);
            if (parsed.type === "thinking") {
              setFixThinking((prev) => prev + parsed.text);
            } else if (parsed.type === "text") {
              setFixText((prev) => prev + parsed.text);
            } else if (parsed.type === "diff") {
              setFixDiff(parsed.diff);
              onUpdate({ ...finding, status: "fixed", fixDiff: parsed.diff });
            } else if (parsed.error) {
              onUpdate({ ...finding, status: "error", fixError: parsed.error });
            }
            // ignore model metadata event
          } catch {
            // ignore parse errors
          }
        }
      }
    } catch {
      onUpdate({ ...finding, status: "error", fixError: "Connection failed" });
    } finally {
      setActing(false);
      setIsStreaming(false);
    }
  }, [agentId, finding, onUpdate]);

  async function handleDismiss() {
    setActing(true);
    try {
      const res = await fetch(`/api/agents/${agentId}/review/${finding.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deny" }),
      });
      if (res.ok) {
        const data = await res.json();
        onUpdate(data.finding);
      }
    } catch {
      // ignore
    } finally {
      setActing(false);
    }
  }

  const isFixing = finding.status === "fixing";

  return (
    <div
      className={`border-l-2 ${config.border} rounded-r-lg border border-zinc-700/50 ${config.bg} ${config.glow} transition-all duration-300`}
    >
      {/* Header */}
      <div
        className="flex items-start gap-3 px-4 py-3 min-h-[48px] cursor-pointer active:bg-white/[0.02] transition-colors"
        onClick={() => setExpanded(!expanded)}
      >
        <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${config.color}`} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-zinc-200 break-words">
              {finding.title}
            </span>
            {finding.status === "fixed" && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-green-400 bg-green-500/10 px-1.5 py-0.5 rounded-md">
                <Check className="h-3 w-3" /> Fixed
              </span>
            )}
            {finding.status === "denied" && (
              <span className="text-[10px] font-medium text-zinc-500 bg-zinc-800/80 px-1.5 py-0.5 rounded-md">
                Dismissed
              </span>
            )}
            {isFixing && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-yellow-400 bg-yellow-500/10 px-1.5 py-0.5 rounded-md">
                <Loader2 className="h-3 w-3 animate-spin" /> Fixing
              </span>
            )}
            {finding.status === "error" && (
              <span className="inline-flex items-center gap-1.5">
                <span className="text-[10px] font-semibold text-red-400 bg-red-500/10 px-1.5 py-0.5 rounded-md">
                  Error
                </span>
                <button
                  onClick={(e) => { e.stopPropagation(); handleApproveAndFix(); }}
                  disabled={acting}
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-zinc-400 hover:text-zinc-200 transition-colors disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  Retry
                </button>
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-1.5 text-xs text-zinc-500">
            <span className="flex items-center gap-1 min-w-0 truncate">
              <FileCode className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {finding.file}
                {finding.lineRange && `:${finding.lineRange[0]}-${finding.lineRange[1]}`}
              </span>
            </span>
            <span className="text-zinc-700 shrink-0">&middot;</span>
            <span className="truncate">{finding.promptTitle}</span>
          </div>
        </div>
        {finding.status === "pending" && (
          <div className="hidden sm:flex items-center gap-1.5 shrink-0 mr-2" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={handleDismiss}
              disabled={acting}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/60 transition-all duration-200 active:scale-[0.97] disabled:opacity-50"
            >
              <X className="h-3 w-3" />
              Dismiss
            </button>
            <button
              onClick={handleApproveAndFix}
              disabled={acting}
              className="inline-flex items-center gap-1 rounded-md bg-green-500/[0.08] border border-green-500/20 px-2.5 py-1 text-xs font-semibold text-green-400 hover:bg-green-500/[0.14] hover:border-green-500/30 transition-all duration-200 active:scale-[0.97] disabled:opacity-50"
            >
              {acting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
              Approve & Fix
            </button>
          </div>
        )}
        <ChevronDown
          className={`h-4 w-4 text-zinc-600 mt-0.5 shrink-0 transition-transform duration-200 ${
            expanded ? "rotate-0" : "-rotate-90"
          }`}
        />
      </div>

      {/* Mobile actions */}
      {finding.status === "pending" && (
        <div className="flex sm:hidden items-center justify-end gap-1.5 px-4 pb-2 -mt-1">
          <button
            onClick={handleDismiss}
            disabled={acting}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/60 transition-all duration-200 active:scale-[0.97] disabled:opacity-50"
          >
            <X className="h-3 w-3" />
            Dismiss
          </button>
          <button
            onClick={handleApproveAndFix}
            disabled={acting}
            className="inline-flex items-center gap-1 rounded-md bg-green-500/[0.08] border border-green-500/20 px-2.5 py-1 text-xs font-semibold text-green-400 hover:bg-green-500/[0.14] hover:border-green-500/30 transition-all duration-200 active:scale-[0.97] disabled:opacity-50"
          >
            {acting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            Approve & Fix
          </button>
        </div>
      )}

      {/* Expandable content */}
      <div
        className="overflow-hidden transition-all duration-300 ease-out"
        style={{ maxHeight: expanded ? `${contentHeight + 16}px` : "0px", opacity: expanded ? 1 : 0 }}
      >
        <div ref={contentRef} className="px-4 pb-3 border-t border-zinc-800/40">
          <div className="pt-3 text-sm text-zinc-400 leading-relaxed">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{finding.description}</ReactMarkdown>
          </div>

          {/* Streaming thinking/text output */}
          {isStreaming && (fixThinking || fixText) && (
            <div className="mt-3 rounded-lg bg-zinc-900/80 border border-zinc-800/60 overflow-hidden">
              <div className="flex items-center gap-2 px-3 py-2 border-b border-zinc-800/40 text-xs text-zinc-500">
                <Loader2 className="h-3 w-3 animate-spin text-yellow-400" />
                <span>Generating fix...</span>
              </div>
              {fixThinking && (
                <pre className="px-3 pt-3 pb-1 text-[13px] font-mono text-zinc-500 italic overflow-x-auto max-h-32 overflow-y-auto whitespace-pre-wrap break-words">
                  {fixThinking}
                </pre>
              )}
              <pre
                ref={streamScrollRef}
                className="p-3 text-[13px] font-mono text-zinc-300 overflow-x-auto max-h-64 overflow-y-auto whitespace-pre-wrap break-words"
              >
                {fixText}
                <span className="animate-pulse text-yellow-400">▍</span>
              </pre>
            </div>
          )}

          {/* Persisted diff (shown after fix or on revisit) */}
          {fixDiff && (
            <div className="mt-3 rounded-lg bg-zinc-900/80 border border-zinc-800/60 overflow-hidden">
              <div className="flex items-center gap-2 px-3 py-2 border-b border-zinc-800/40 text-xs text-zinc-500">
                <Check className="h-3 w-3 text-green-400" />
                <span>Changes applied</span>
              </div>
              <pre className="p-3 text-[13px] font-mono overflow-x-auto max-h-80 overflow-y-auto whitespace-pre-wrap break-words">
                {fixDiff.split("\n").map((line, i) => (
                  <span
                    key={i}
                    className={
                      line.startsWith("+") && !line.startsWith("+++")
                        ? "text-green-400"
                        : line.startsWith("-") && !line.startsWith("---")
                        ? "text-red-400"
                        : line.startsWith("@@")
                        ? "text-blue-400"
                        : "text-zinc-500"
                    }
                  >
                    {line}
                    {"\n"}
                  </span>
                ))}
              </pre>
            </div>
          )}

          {finding.fixError && (
            <div className="mt-2 text-xs text-red-400 bg-red-500/[0.06] border border-red-500/10 rounded-lg p-2.5 break-words">
              {finding.fixError}
            </div>
          )}
        </div>
      </div>

    </div>
  );
}
