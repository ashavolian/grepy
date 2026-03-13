"use client";

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import {
  Loader2,
  RefreshCw,
  FileCode,
  ChevronDown,
  ChevronRight,
  Plus,
  Minus,
  GitBranch,
  Copy,
  Check,
  MessageSquare,
  ExternalLink,
} from "lucide-react";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface DiffFile {
  header: string;
  filename: string;
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  isBinary: boolean;
  isNew: boolean;
  isDeleted: boolean;
  isRenamed: boolean;
}

interface DiffHunk {
  header: string;
  lines: DiffLine[];
}

interface DiffLine {
  type: "add" | "del" | "ctx" | "hunk-header";
  content: string;
  oldNum?: number;
  newNum?: number;
}

interface ReviewComment {
  id: number;
  body: string;
  path: string;
  line: number | null;
  original_line: number | null;
  diff_hunk?: string;
  side: string;
  user: { login: string; avatar_url: string };
  created_at: string;
  html_url: string;
}

/* ------------------------------------------------------------------ */
/*  Parser                                                             */
/* ------------------------------------------------------------------ */

function parseDiff(raw: string): DiffFile[] {
  if (!raw || raw === "No changes detected.") return [];

  const files: DiffFile[] = [];
  // Split on diff headers
  const fileSections = raw.split(/^diff --git /m).filter(Boolean);

  for (const section of fileSections) {
    const lines = section.split("\n");
    const headerLine = lines[0] || "";

    // Extract filename from the diff header
    const match = headerLine.match(/a\/(.+?) b\/(.+)/);
    const filename = match ? match[2] : headerLine;

    const isNew = section.includes("new file mode");
    const isDeleted = section.includes("deleted file mode");
    const isRenamed = section.includes("rename from");
    const isBinary = section.includes("Binary files");

    const hunks: DiffHunk[] = [];
    let currentHunk: DiffHunk | null = null;
    let oldNum = 0;
    let newNum = 0;
    let additions = 0;
    let deletions = 0;

    for (const line of lines) {
      // Hunk header
      const hunkMatch = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)/);
      if (hunkMatch) {
        currentHunk = {
          header: line,
          lines: [
            {
              type: "hunk-header",
              content: hunkMatch[3] ? hunkMatch[3].trimStart() : "",
            },
          ],
        };
        hunks.push(currentHunk);
        oldNum = parseInt(hunkMatch[1], 10);
        newNum = parseInt(hunkMatch[2], 10);
        continue;
      }

      if (!currentHunk) continue;

      if (line.startsWith("+")) {
        currentHunk.lines.push({ type: "add", content: line.slice(1), newNum });
        newNum++;
        additions++;
      } else if (line.startsWith("-")) {
        currentHunk.lines.push({ type: "del", content: line.slice(1), oldNum });
        oldNum++;
        deletions++;
      } else if (line.startsWith(" ") || line === "") {
        // Context line (only if we're inside a hunk)
        if (currentHunk.lines.length > 1 || line.startsWith(" ")) {
          currentHunk.lines.push({
            type: "ctx",
            content: line.startsWith(" ") ? line.slice(1) : line,
            oldNum,
            newNum,
          });
          oldNum++;
          newNum++;
        }
      }
    }

    files.push({
      header: `diff --git ${headerLine}`,
      filename,
      hunks,
      additions,
      deletions,
      isBinary,
      isNew,
      isDeleted,
      isRenamed,
    });
  }

  return files;
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function timeAgo(dateStr: string): string {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

/* ------------------------------------------------------------------ */
/*  Sub-components                                                     */
/* ------------------------------------------------------------------ */

function FileStatusBadge({ file }: { file: DiffFile }) {
  if (file.isNew)
    return (
      <span className="text-[10px] bg-green-500/15 text-green-400 px-1.5 py-0.5 rounded font-medium">
        NEW
      </span>
    );
  if (file.isDeleted)
    return (
      <span className="text-[10px] bg-red-500/15 text-red-400 px-1.5 py-0.5 rounded font-medium">
        DEL
      </span>
    );
  if (file.isRenamed)
    return (
      <span className="text-[10px] bg-yellow-500/15 text-yellow-400 px-1.5 py-0.5 rounded font-medium">
        REN
      </span>
    );
  return null;
}

function DiffFileStat({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  const total = additions + deletions;
  if (total === 0) return null;
  const maxBlocks = 5;
  const addBlocks = total > 0 ? Math.round((additions / total) * maxBlocks) : 0;
  const delBlocks = maxBlocks - addBlocks;

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {additions > 0 && (
        <span className="text-green-400 text-xs font-mono">+{additions}</span>
      )}
      {deletions > 0 && (
        <span className="text-red-400 text-xs font-mono">-{deletions}</span>
      )}
      <div className="flex gap-px ml-1">
        {Array.from({ length: addBlocks }).map((_, i) => (
          <div key={`a${i}`} className="w-1.5 h-1.5 rounded-sm bg-green-500" />
        ))}
        {Array.from({ length: delBlocks }).map((_, i) => (
          <div key={`d${i}`} className="w-1.5 h-1.5 rounded-sm bg-red-500" />
        ))}
      </div>
    </div>
  );
}

const LARGE_DIFF_LINE_THRESHOLD = 500;

function DiffFileView({ file, comments }: { file: DiffFile; comments: ReviewComment[] }) {
  const totalLines = file.hunks.reduce((sum, h) => sum + h.lines.length, 0);
  const isLargeDiff = totalLines > LARGE_DIFF_LINE_THRESHOLD;
  const [expanded, setExpanded] = useState(!isLargeDiff);

  if (file.isBinary) {
    return (
      <div className="rounded-xl border border-border overflow-hidden">
        <button
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-2 w-full px-4 py-3 text-left hover:bg-accent/50 transition-colors"
        >
          <FileCode className="h-4 w-4 text-muted-foreground shrink-0" />
          <span className="text-sm font-mono flex-1 truncate">
            {file.filename}
          </span>
          <FileStatusBadge file={file} />
          <span className="text-xs text-muted-foreground">Binary file</span>
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border overflow-hidden">
      {/* File header */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 w-full px-4 py-2.5 text-left hover:bg-accent/50 transition-colors bg-muted/30"
      >
        {expanded ? (
          <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
        )}
        <FileCode className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span className="text-sm font-mono flex-1 truncate min-w-0">
          {file.filename}
        </span>
        {comments.length > 0 && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <MessageSquare className="h-3 w-3" />
            {comments.length}
          </span>
        )}
        <FileStatusBadge file={file} />
        <DiffFileStat additions={file.additions} deletions={file.deletions} />
      </button>

      {/* Large diff notice */}
      {!expanded && isLargeDiff && (
        <div className="px-4 py-3 border-t border-border bg-muted/20 flex items-center justify-between">
          <span className="text-xs text-muted-foreground">
            Large diff not rendered — {totalLines.toLocaleString()} lines changed
          </span>
          <button
            onClick={(e) => { e.stopPropagation(); setExpanded(true); }}
            className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
          >
            Load diff
          </button>
        </div>
      )}

      {/* Diff hunks */}
      {expanded && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs font-mono border-collapse">
            <tbody>
              {file.hunks.map((hunk, hi) => (
                <HunkView key={hi} hunk={hunk} isFirst={hi === 0} comments={comments} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ReviewCommentRow({ comment }: { comment: ReviewComment }) {
  return (
    <tr>
      <td colSpan={3} className="px-0 py-0">
        <div className="ml-3 mr-0 my-1.5 sticky left-3 w-[calc(100vw-5rem)] rounded-lg border border-blue-500/20 bg-blue-500/5 overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-1.5 border-b border-blue-500/10 bg-blue-500/5">
            {comment.user?.avatar_url && (
              <img
                src={comment.user.avatar_url}
                alt=""
                className="h-4 w-4 rounded-full shrink-0"
              />
            )}
            <span className="text-[11px] font-medium font-sans text-foreground truncate">
              {comment.user?.login}
            </span>
            <span className="text-[10px] text-muted-foreground font-sans shrink-0">
              {timeAgo(comment.created_at)}
            </span>
            {comment.html_url && (
              <a
                href={comment.html_url}
                target="_blank"
                rel="noreferrer"
                className="ml-auto shrink-0 text-muted-foreground hover:text-foreground transition-colors"
              >
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
          </div>
          <div className="px-3 py-2 text-xs font-sans text-foreground/80 whitespace-pre-wrap break-words leading-relaxed overflow-hidden">
            {comment.body}
          </div>
        </div>
      </td>
    </tr>
  );
}

function HunkView({ hunk, isFirst, comments }: { hunk: DiffHunk; isFirst: boolean; comments: ReviewComment[] }) {
  return (
    <>
      {/* Hunk separator */}
      {!isFirst && (
        <tr>
          <td
            colSpan={3}
            className="bg-muted/20 border-y border-border text-center text-muted-foreground py-1 text-[11px]"
          >
            ···
          </td>
        </tr>
      )}
      {hunk.lines.map((line, li) => {
        if (line.type === "hunk-header") {
          return (
            <tr key={li} className="bg-blue-500/5">
              <td
                colSpan={3}
                className="px-3 py-1 text-blue-400/70 text-[11px] border-b border-border"
              >
                {hunk.header}
              </td>
            </tr>
          );
        }

        const bgClass =
          line.type === "add"
            ? "bg-green-500/8"
            : line.type === "del"
            ? "bg-red-500/8"
            : "";
        const textClass =
          line.type === "add"
            ? "text-green-400"
            : line.type === "del"
            ? "text-red-400"
            : "text-foreground/70";
        const gutterClass =
          line.type === "add"
            ? "bg-green-500/10 text-green-500/50"
            : line.type === "del"
            ? "bg-red-500/10 text-red-500/50"
            : "text-muted-foreground/30";
        const prefix =
          line.type === "add" ? "+" : line.type === "del" ? "-" : " ";

        // Find review comments targeting this line
        const lineNum = line.type === "del" ? line.oldNum : line.newNum;
        const lineComments = lineNum
          ? comments.filter((c) => {
              const commentLine = c.line || c.original_line;
              return commentLine === lineNum;
            })
          : [];

        return (
          <React.Fragment key={li}>
            <tr className={`${bgClass} group hover:brightness-125`}>
              {/* Old line number */}
              <td
                className={`select-none w-[1px] whitespace-nowrap text-right px-2 py-0 leading-5 border-r border-border/50 ${gutterClass}`}
              >
                {line.type !== "add" ? line.oldNum : ""}
              </td>
              {/* New line number */}
              <td
                className={`select-none w-[1px] whitespace-nowrap text-right px-2 py-0 leading-5 border-r border-border/50 ${gutterClass}`}
              >
                {line.type !== "del" ? line.newNum : ""}
              </td>
              {/* Content */}
              <td className={`whitespace-pre px-3 py-0 leading-5 ${textClass}`}>
                <span className="select-none opacity-50">{prefix}</span>
                {line.content}
              </td>
            </tr>
            {lineComments.map((rc) => (
              <ReviewCommentRow key={rc.id} comment={rc} />
            ))}
          </React.Fragment>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------------ */
/*  Main component                                                     */
/* ------------------------------------------------------------------ */

export function DiffPanel({
  agentId,
  branchName,
  prNumber,
  onAddressReview,
  visible,
}: {
  agentId: string;
  branchName: string;
  prNumber?: number | null;
  onAddressReview?: (reviewComments: ReviewComment[]) => void;
  visible?: boolean;
}) {
  const [rawDiff, setRawDiff] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [reviewComments, setReviewComments] = useState<ReviewComment[]>([]);

  const fetchDiff = useCallback(async () => {
    try {
      const res = await fetch(`/api/agents/${agentId}/diff`);
      const data = await res.json();
      if (res.ok) {
        setRawDiff(data.diff);
        setError("");
      } else {
        setError(data.error || "Failed to load diff");
      }
    } catch {
      setError("Failed to load diff");
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  // Fetch review comments when a PR exists
  const fetchReviewComments = useCallback(async () => {
    if (!prNumber) return;
    try {
      const res = await fetch(`/api/agents/${agentId}/pr`);
      if (res.ok) {
        const data = await res.json();
        if (data.reviewComments) setReviewComments(data.reviewComments);
      }
    } catch { /* non-critical */ }
  }, [agentId, prNumber]);

  useEffect(() => {
    fetchDiff();
    fetchReviewComments();
  }, [fetchDiff, fetchReviewComments]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([fetchDiff(), fetchReviewComments()]);
    setRefreshing(false);
  }, [fetchDiff, fetchReviewComments]);

  // Auto-refresh when the tab becomes visible (skip initial mount)
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    if (visible) {
      handleRefresh();
    }
  }, [visible, handleRefresh]);

  function handleCopyDiff() {
    navigator.clipboard.writeText(rawDiff).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  const files = useMemo(() => parseDiff(rawDiff), [rawDiff]);

  const totalAdditions = files.reduce((sum, f) => sum + f.additions, 0);
  const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0);

  /* ---------- Loading state ---------- */
  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  /* ---------- Error state ---------- */
  if (error) {
    return (
      <div className="flex h-full items-center justify-center animate-diff-fade-up">
        <div className="text-center max-w-sm">
          <p className="text-sm text-red-400">{error}</p>
          <button
            onClick={handleRefresh}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-accent transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  /* ---------- Empty state ---------- */
  if (files.length === 0) {
    return (
      <div className="flex h-full items-center justify-center animate-diff-fade-up px-6">
        <div className="text-center max-w-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <GitBranch className="h-6 w-6 text-muted-foreground" />
          </div>
          <h3 className="text-base font-semibold">No Changes Yet</h3>
          <p className="text-sm text-muted-foreground mt-1.5 mb-4">
            Branch{" "}
            <code className="text-foreground font-mono text-xs bg-muted px-1 py-0.5 rounded">
              {branchName}
            </code>{" "}
            has no changes compared to the base branch.
          </p>
          <button
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-accent transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>
    );
  }

  /* ---------- Diff view ---------- */
  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-4xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4">
        {/* Summary header */}
        <div className="flex flex-wrap items-center gap-2 justify-between animate-diff-slide-down">
          <div className="flex items-center gap-1.5 min-w-0">
            <GitBranch className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="text-sm font-mono text-muted-foreground truncate">
              {branchName}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">
              {files.length} {files.length === 1 ? "file" : "files"}
            </span>
            <span className="text-green-400 font-medium flex items-center gap-0.5">
              <Plus className="h-3 w-3" />
              {totalAdditions}
            </span>
            <span className="text-red-400 font-medium flex items-center gap-0.5">
              <Minus className="h-3 w-3" />
              {totalDeletions}
            </span>
            <button
              onClick={handleCopyDiff}
              className="shrink-0 rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              title="Copy raw diff"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-green-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              className="shrink-0 rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-50 transition-colors"
              title="Refresh diff"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
            </button>
          </div>
          {reviewComments.length > 0 && onAddressReview && (
            <button
              onClick={() => onAddressReview(reviewComments)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-black border border-green-500 px-4 py-3 sm:py-2 text-base sm:text-sm font-medium text-white hover:border-green-400 hover:shadow-[0_0_8px_rgba(34,197,94,0.3)] transition-all sm:w-auto"
              title="Address review comments"
            >
              <MessageSquare className="h-3.5 w-3.5 text-green-400" />
              Address Comments ({reviewComments.length})
            </button>
          )}
        </div>

        {/* File list */}
        <div className="space-y-3">
          {files.map((file, i) => (
            <div
              key={`${file.filename}-${i}`}
              className="animate-diff-fade-up"
              style={{ animationDelay: `${80 + i * 60}ms` }}
            >
              <DiffFileView
                file={file}
                comments={reviewComments.filter((rc) => rc.path === file.filename)}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
