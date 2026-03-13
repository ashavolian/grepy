"use client";

import { useEffect, useState, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import {
  GitPullRequest,
  GitMerge,
  GitCommit,
  Check,
  ExternalLink,
  Loader2,
  CheckCircle2,
  XCircle,
  Clock,
  FileCode,
  MessageSquare,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  AlertCircle,
  CircleDot,
  Github,
  ArrowDownToLine,
} from "lucide-react";
import { UpdateBranchModal } from "@/components/UpdateBranchModal";

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface Agent {
  id: string;
  name: string;
  branchName: string;
  prNumber: number | null;
  prUrl: string | null;
}

interface PRData {
  number: number;
  title: string;
  body: string;
  state: string;
  draft: boolean;
  html_url: string;
  mergeable: boolean;
  mergeable_state: string;
  additions: number;
  deletions: number;
  changed_files: number;
  head: { ref: string; sha: string };
  base: { ref: string };
  user: { login: string; avatar_url: string };
  created_at: string;
  updated_at: string;
  merged: boolean;
  merged_at: string | null;
}

interface Comment {
  id: number;
  body: string;
  user: { login: string; avatar_url: string };
  created_at: string;
  html_url: string;
}

interface Review {
  id: number;
  body: string;
  state: string;
  user: { login: string; avatar_url: string };
  submitted_at: string;
  html_url: string;
}

interface CheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  details_url: string | null;
  app: { name: string; slug: string } | null;
}

interface PRFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
}

interface ReviewComment {
  id: number;
  body: string;
  path: string;
  line: number | null;
  original_line: number | null;
  diff_hunk: string;
  user: { login: string; avatar_url: string };
  created_at: string;
  html_url: string;
}

interface PRCommit {
  sha: string;
  commit: {
    message: string;
    author: {
      name: string;
      date: string;
    };
  };
  author: { login: string; avatar_url: string } | null;
  html_url: string;
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function timeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const seconds = Math.floor((now - then) / 1000);

  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}

function fileStatusIcon(status: string) {
  switch (status) {
    case "added":
      return <span className="text-green-400 font-mono text-xs font-bold">A</span>;
    case "removed":
      return <span className="text-red-400 font-mono text-xs font-bold">D</span>;
    case "renamed":
      return <span className="text-yellow-400 font-mono text-xs font-bold">R</span>;
    default:
      return <span className="text-blue-400 font-mono text-xs font-bold">M</span>;
  }
}

function checkIcon(status: string, conclusion: string | null) {
  if (status === "completed") {
    if (conclusion === "success") return <CheckCircle2 className="h-4 w-4 text-green-400" />;
    if (conclusion === "failure") return <XCircle className="h-4 w-4 text-red-400" />;
    if (conclusion === "neutral" || conclusion === "skipped")
      return <AlertCircle className="h-4 w-4 text-muted-foreground" />;
    return <AlertCircle className="h-4 w-4 text-yellow-400" />;
  }
  if (status === "in_progress" || status === "queued")
    return <Clock className="h-4 w-4 text-yellow-400 animate-pulse" />;
  return <Clock className="h-4 w-4 text-muted-foreground" />;
}

/* ------------------------------------------------------------------ */
/*  Vercel deployment comment parser & renderer                        */
/* ------------------------------------------------------------------ */

interface VercelDeployment {
  projectName: string;
  projectUrl: string;
  status: string;
  statusUrl: string;
  previewUrl: string;
  commentUrl: string;
  updatedAt: string;
}

function isVercelDeploymentComment(body: string): boolean {
  return body.startsWith("[vc]:") || body.includes("The latest updates on your projects");
}

function parseVercelDeployments(body: string): VercelDeployment[] {
  const deployments: VercelDeployment[] = [];
  const lines = body.split("\n");

  // Find table rows (skip header row and separator row)
  let inTable = false;
  let headerSeen = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;

    if (!inTable) {
      // First table row is the header
      inTable = true;
      continue;
    }

    if (!headerSeen) {
      // Second row is the separator (:--- | :--- ...)
      if (trimmed.includes("---")) {
        headerSeen = true;
        continue;
      }
    }

    // Data row — parse cells
    const cells = trimmed
      .split("|")
      .map((c) => c.trim())
      .filter(Boolean);

    if (cells.length < 4) continue;

    // Cell 0: [ProjectName](url)
    const projectMatch = cells[0].match(/\[([^\]]+)\]\(([^)]+)\)/);
    // Cell 1: ![Status](img) [Status](url)
    const statusMatch = cells[1].match(/\[([^\]]+)\]\(([^)]+)\)/g);
    // Cell 2: [Preview](url), [Comment](url)
    const actionMatches = [...cells[2].matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)];
    // Cell 3: date string
    const updatedAt = cells[3] || "";

    const statusLinks = (statusMatch || []).map((m) => {
      const sm = m.match(/\[([^\]]+)\]\(([^)]+)\)/);
      return sm ? { text: sm[1], url: sm[2] } : null;
    }).filter(Boolean) as { text: string; url: string }[];

    // The last link text in the status cell is the human-readable status
    const statusText = statusLinks.length > 0 ? statusLinks[statusLinks.length - 1].text : "Unknown";
    const statusUrl = statusLinks.length > 0 ? statusLinks[statusLinks.length - 1].url : "";

    const previewAction = actionMatches.find(m => m[1] === "Preview");
    const commentAction = actionMatches.find(m => m[1] === "Comment");

    deployments.push({
      projectName: projectMatch ? projectMatch[1] : "Project",
      projectUrl: projectMatch ? projectMatch[2] : "",
      status: statusText,
      statusUrl,
      previewUrl: previewAction ? previewAction[2] : "",
      commentUrl: commentAction ? commentAction[2] : "",
      updatedAt: updatedAt.trim(),
    });
  }

  return deployments;
}

function statusColor(status: string) {
  const s = status.toLowerCase();
  if (s === "ready" || s === "deployed") return { bg: "bg-green-500/15", text: "text-green-400", icon: <CheckCircle2 className="h-3.5 w-3.5" /> };
  if (s === "building" || s === "queued") return { bg: "bg-yellow-500/15", text: "text-yellow-400", icon: <Clock className="h-3.5 w-3.5 animate-pulse" /> };
  if (s === "error" || s === "failed" || s === "canceled") return { bg: "bg-red-500/15", text: "text-red-400", icon: <XCircle className="h-3.5 w-3.5" /> };
  return { bg: "bg-muted", text: "text-muted-foreground", icon: <Clock className="h-3.5 w-3.5" /> };
}

function VercelDeploymentComment({ body }: { body: string }) {
  const deployments = parseVercelDeployments(body);

  if (deployments.length === 0) {
    return <SimpleMarkdown text={body} />;
  }

  return (
    <div className="space-y-2">
      {deployments.map((dep, i) => {
        const sc = statusColor(dep.status);
        return (
          <div key={i} className="rounded-lg border border-border bg-muted/20 overflow-hidden">
            {/* Status banner */}
            <div className="flex items-center gap-2.5 px-3 py-2.5">
              <div className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${sc.bg} ${sc.text}`}>
                {sc.icon}
                {dep.status}
              </div>
              <a
                href={dep.projectUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sm font-medium hover:underline"
              >
                {dep.projectName}
              </a>
              <span className="text-xs text-muted-foreground ml-auto">
                {dep.updatedAt}
              </span>
            </div>

            {/* Action links */}
            <div className="flex items-center gap-2 px-3 py-2 border-t border-border bg-muted/10">
              {dep.previewUrl && (
                <a
                  href={dep.previewUrl.startsWith("http") ? dep.previewUrl : `https://${dep.previewUrl}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  Preview
                </a>
              )}
              {dep.statusUrl && (
                <a
                  href={dep.statusUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <FileCode className="h-3 w-3" />
                  Inspect
                </a>
              )}
              {dep.commentUrl && (
                <a
                  href={dep.commentUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <MessageSquare className="h-3 w-3" />
                  Comment
                </a>
              )}
            </div>
          </div>
        );
      })}
      <p className="text-[11px] text-muted-foreground/60">
        Deployed with{" "}
        <a
          href="https://vercel.com"
          target="_blank"
          rel="noreferrer"
          className="hover:underline"
        >
          Vercel
        </a>
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Inline text renderer (bold, code, links)                           */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/*  Markdown body renderer                                             */
/* ------------------------------------------------------------------ */

const mdComponents: Record<string, React.ComponentType<React.HTMLAttributes<HTMLElement> & { href?: string; src?: string; alt?: string }>> = {
  h1: (props) => <h1 className="text-base font-bold text-foreground mt-4 mb-1.5" {...props} />,
  h2: (props) => <h2 className="text-sm font-semibold text-foreground mt-3 mb-1" {...props} />,
  h3: (props) => <h3 className="text-sm font-semibold text-foreground mt-2.5 mb-1" {...props} />,
  h4: (props) => <h4 className="text-sm font-medium text-foreground mt-2 mb-0.5" {...props} />,
  p: (props) => <p className="mb-2 last:mb-0 leading-relaxed" {...props} />,
  strong: (props) => <strong className="font-semibold text-foreground" {...props} />,
  em: (props) => <em className="italic" {...props} />,
  a: (props) => <a className="text-primary hover:underline" target="_blank" rel="noreferrer" {...props} />,
  code: (props) => <code className="bg-muted text-foreground px-1 py-0.5 rounded text-xs font-mono" {...props} />,
  pre: (props) => <pre className="bg-muted rounded-lg px-3 py-2 my-2 overflow-x-auto text-xs font-mono" {...props} />,
  blockquote: (props) => <blockquote className="border-l-2 border-border pl-3 text-muted-foreground italic my-2" {...props} />,
  ul: (props) => <ul className="list-disc list-inside space-y-0.5 mb-2" {...props} />,
  ol: (props) => <ol className="list-decimal list-inside space-y-0.5 mb-2" {...props} />,
  li: (props) => <li className="leading-relaxed" {...props} />,
  hr: () => <hr className="border-border my-3" />,
  img: (props) => <img className="inline-block h-4 w-4 align-text-bottom" alt="" {...props} />,
  table: (props) => (
    <div className="overflow-x-auto my-2">
      <table className="w-full text-xs border-collapse" {...props} />
    </div>
  ),
  thead: (props) => <thead {...props} />,
  tbody: (props) => <tbody {...props} />,
  tr: (props) => <tr className="border-b border-border last:border-0" {...props} />,
  th: (props) => <th className="text-left px-2 py-1.5 font-medium text-muted-foreground" {...props} />,
  td: (props) => <td className="px-2 py-1.5" {...props} />,
  details: (props) => <details className="my-2 rounded-lg border border-border overflow-hidden" {...props} />,
  summary: (props) => <summary className="px-3 py-2 cursor-pointer text-sm font-medium hover:bg-accent/50 transition-colors" {...props} />,
};

function stripHiddenComments(text: string): string {
  return text
    .replace(/^\[[\w-]+\]:\s*#.*$/gm, "")
    .replace(/<!--[\s\S]*?-->/g, "");
}

function SimpleMarkdown({ text }: { text: string }) {
  if (!text) return null;
  return (
    <div className="text-sm text-foreground/80 leading-relaxed break-words">
      <ReactMarkdown
        rehypePlugins={[rehypeRaw]}
        components={mdComponents as any}
      >
        {stripHiddenComments(text)}
      </ReactMarkdown>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main component                                                     */
/* ------------------------------------------------------------------ */

export function PRPanel({
  agentId,
  agent,
  onUpdate,
  onAddressReview,
}: {
  agentId: string;
  agent: Agent;
  onUpdate: () => void;
  onAddressReview?: (reviewComments: ReviewComment[]) => void;
}) {
  const [pr, setPr] = useState<PRData | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [checks, setChecks] = useState<CheckRun[]>([]);
  const [files, setFiles] = useState<PRFile[]>([]);
  const [reviewComments, setReviewComments] = useState<ReviewComment[]>([]);
  const [commits, setCommits] = useState<PRCommit[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState("");
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [filesExpanded, setFilesExpanded] = useState(false);
  const [commitsExpanded, setCommitsExpanded] = useState(false);
  const [checksExpanded, setChecksExpanded] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [toastExiting, setToastExiting] = useState(false);
  const [behindCount, setBehindCount] = useState(0);
  const [showUpdateModal, setShowUpdateModal] = useState(false);

  const clearError = useCallback(() => {
    if (!error) return;
    const toDismiss = error;
    setToastExiting(true);
    setTimeout(() => {
      setError((prev) => (prev === toDismiss ? "" : prev));
      setToastExiting(false);
    }, 200);
  }, [error]);

  const fetchPRData = useCallback(async () => {
    if (!agent.prNumber) {
      setLoading(false);
      return;
    }

    try {
      const res = await fetch(`/api/agents/${agentId}/pr`);
      const data = await res.json();

      if (data.pr) setPr(data.pr);
      if (data.comments) setComments(data.comments);
      if (data.reviews) setReviews(data.reviews);
      if (data.checks) setChecks(data.checks);
      if (data.files) setFiles(data.files);
      if (data.reviewComments) setReviewComments(data.reviewComments);
      if (data.commits) setCommits(data.commits);
      if (typeof data.behindCount === "number") setBehindCount(data.behindCount);
    } catch {
      // silently fail
    } finally {
      setLoading(false);
    }
  }, [agentId, agent.prNumber]);

  useEffect(() => {
    fetchPRData();
  }, [fetchPRData]);

  // Auto-refresh every 30s
  useEffect(() => {
    if (!agent.prNumber) return;
    const interval = setInterval(fetchPRData, 30_000);
    return () => clearInterval(interval);
  }, [agent.prNumber, fetchPRData]);

  async function handleRefresh() {
    setRefreshing(true);
    await fetchPRData();
    setRefreshing(false);
  }

  async function handleAction(actionName: string) {
    setActionLoading(actionName);
    clearError();

    try {
      const res = await fetch(`/api/agents/${agentId}/pr`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: actionName }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setToastExiting(false);
        setError(data.error || "PR action failed.");
        return;
      }

      await fetchPRData();
      onUpdate();
    } catch {
      setToastExiting(false);
      setError("PR action failed.");
    } finally {
      setActionLoading("");
    }
  }

  async function handleCreatePR() {
    setActionLoading("create");
    clearError();
    try {
      const res = await fetch(`/api/agents/${agentId}/pr`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "publish" }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setToastExiting(false);
        setError(data.error || "Failed to create pull request.");
        return;
      }

      onUpdate();
      await fetchPRData();
    } catch {
      setToastExiting(false);
      setError("Failed to create pull request.");
    } finally {
      setActionLoading("");
    }
  }

  /* ---------- Loading state ---------- */
  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  /* ---------- No PR state ---------- */
  if (!pr) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-center max-w-sm">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
            <GitPullRequest className="h-6 w-6 text-muted-foreground" />
          </div>
          <h3 className="text-base font-semibold">No Pull Request Yet</h3>
          <p className="text-sm text-muted-foreground mt-1.5 mb-4">
            Branch{" "}
            <code className="text-foreground font-mono text-xs bg-muted px-1 py-0.5 rounded">
              {agent.branchName}
            </code>{" "}
            hasn&apos;t been published. Use the <strong>Publish</strong> button in the
            chat to push your changes and create a PR.
          </p>
          <button
            onClick={handleCreatePR}
            disabled={!!actionLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50 transition-colors"
          >
            {actionLoading === "create" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <GitPullRequest className="h-3.5 w-3.5" />
            )}
            Create PR Manually
          </button>
          {error && (
            <p
              className={`mt-3 text-xs text-red-400 ${
                toastExiting ? "animate-toast-exit" : "animate-toast-enter"
              }`}
            >
              {error}
            </p>
          )}
        </div>
      </div>
    );
  }

  /* ---------- Build the timeline ---------- */
  const timeline: Array<{
    type: "comment" | "review";
    date: string;
    data: Comment | Review;
  }> = [];

  comments.forEach((c) =>
    timeline.push({ type: "comment", date: c.created_at, data: c })
  );
  reviews
    .filter((r) => r.body && r.body.trim())
    .forEach((r) =>
      timeline.push({ type: "review", date: r.submitted_at, data: r })
    );

  timeline.sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
  );

  /* ---------- PR state badge ---------- */
  const stateBadge = () => {
    if (pr.merged)
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/15 px-2.5 py-0.5 text-xs font-medium text-purple-400">
          <GitMerge className="h-3 w-3" />
          Merged
        </span>
      );
    if (pr.state === "closed")
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-medium text-red-400">
          <XCircle className="h-3 w-3" />
          Closed
        </span>
      );
    if (pr.draft)
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
          <CircleDot className="h-3 w-3" />
          Draft
        </span>
      );
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-500/15 px-2.5 py-0.5 text-xs font-medium text-green-400">
        <CircleDot className="h-3 w-3" />
        Open
      </span>
    );
  };

  const checksPass = checks.filter(
    (c) => c.conclusion === "success"
  ).length;
  const checksFail = checks.filter(
    (c) => c.conclusion === "failure"
  ).length;
  const checksPending = checks.filter(
    (c) => c.status !== "completed"
  ).length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* ============ PR Header ============ */}
        <div>
          <div className="flex items-start gap-2 sm:gap-3">
            <div className="flex-1 min-w-0">
              <h2 className="text-lg sm:text-xl font-semibold leading-tight">
                {pr.title}{" "}
                <span className="text-muted-foreground font-normal">
                  #{pr.number}
                </span>
              </h2>
              <div className="flex items-center gap-1.5 sm:gap-2 mt-2 flex-wrap">
                {stateBadge()}
                <span className="text-xs text-muted-foreground">
                  {pr.user?.login} opened {timeAgo(pr.created_at)}
                </span>
                <span className="text-xs text-muted-foreground hidden sm:inline">·</span>
                <span className="text-xs font-mono text-muted-foreground hidden sm:inline">
                  {pr.head?.ref}{" "}
                  <span className="text-muted-foreground/50">→</span>{" "}
                  {pr.base?.ref}
                </span>
              </div>
            </div>
            <a
              href={pr.html_url}
              target="_blank"
              rel="noreferrer"
              title="View on GitHub"
              className="shrink-0 rounded-lg border border-border p-2 text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
            >
              <Github className="h-4 w-4" />
            </a>
            <button
              onClick={handleRefresh}
              disabled={refreshing}
              className="shrink-0 rounded-lg border border-border p-2 text-muted-foreground hover:text-foreground hover:bg-accent disabled:opacity-50 transition-colors"
              title="Refresh"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              />
            </button>
          </div>

          {/* Stats bar */}
          <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
            <span className="text-green-400 font-medium">+{pr.additions}</span>
            <span className="text-red-400 font-medium">-{pr.deletions}</span>
            <span>{pr.changed_files} files changed</span>
          </div>
        </div>

        {/* ============ Description ============ */}
        {pr.body && (
          <div className="rounded-xl border border-border">
            <div className="px-4 py-3 border-b border-border bg-muted/30 rounded-t-xl">
              <div className="flex items-center gap-2">
                {pr.user?.avatar_url && (
                  <img
                    src={pr.user.avatar_url}
                    alt=""
                    className="h-5 w-5 rounded-full"
                  />
                )}
                <span className="text-xs font-medium">{pr.user?.login}</span>
                <span className="text-xs text-muted-foreground">
                  commented {timeAgo(pr.created_at)}
                </span>
              </div>
            </div>
            <div className="px-4 py-3">
              <SimpleMarkdown text={pr.body} />
            </div>
          </div>
        )}

        {/* ============ Commits ============ */}
        {commits.length > 0 && (
          <div className="rounded-xl border border-border">
            <button
              onClick={() => setCommitsExpanded(!commitsExpanded)}
              className="flex items-center gap-2 w-full px-4 py-3 text-left hover:bg-accent/50 transition-colors rounded-xl"
            >
              {commitsExpanded ? (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              )}
              <GitCommit className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm font-medium">
                Commits ({commits.length})
              </span>
            </button>

            {commitsExpanded && (
              <div className="border-t border-border divide-y divide-border">
                {commits.map((commit) => {
                  const messageParts = commit.commit.message.split("\n");
                  const title = messageParts[0];
                  return (
                    <div
                      key={commit.sha}
                      className="flex items-center gap-3 px-4 py-2.5"
                    >
                      {commit.author?.avatar_url ? (
                        <img
                          src={commit.author.avatar_url}
                          alt=""
                          className="h-5 w-5 rounded-full shrink-0"
                        />
                      ) : (
                        <div className="h-5 w-5 rounded-full bg-muted shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm truncate">{title}</p>
                        <p className="text-xs text-muted-foreground">
                          {commit.author?.login || commit.commit.author.name}{" "}
                          committed {timeAgo(commit.commit.author.date)}
                        </p>
                      </div>
                      <a
                        href={commit.html_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-mono text-muted-foreground hover:text-primary transition-colors shrink-0"
                        title={commit.sha}
                      >
                        {commit.sha.slice(0, 7)}
                      </a>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ============ Checks ============ */}
        {checks.length > 0 && (
          <div className="rounded-xl border border-border">
            <button
              onClick={() => setChecksExpanded(!checksExpanded)}
              className="flex items-center gap-2 w-full px-4 py-3 text-left hover:bg-accent/50 transition-colors rounded-xl"
            >
              {checksExpanded ? (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              )}
              <span className="text-sm font-medium">Checks</span>
              <div className="flex items-center gap-2 ml-auto text-xs">
                {checksPass > 0 && (
                  <span className="text-green-400">{checksPass} passed</span>
                )}
                {checksFail > 0 && (
                  <span className="text-red-400">{checksFail} failed</span>
                )}
                {checksPending > 0 && (
                  <span className="text-yellow-400">
                    {checksPending} pending
                  </span>
                )}
              </div>
            </button>

            {checksExpanded && (
              <div className="border-t border-border divide-y divide-border">
                {checks.map((check) => (
                  <div
                    key={check.id}
                    className="flex items-center gap-3 px-4 py-2.5"
                  >
                    {checkIcon(check.status, check.conclusion)}
                    <span className="text-sm flex-1 truncate">
                      {check.name}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {check.app?.name || ""}
                    </span>
                    {check.details_url && (
                      <a
                        href={check.details_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-primary hover:underline"
                      >
                        Details
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ============ Files changed ============ */}
        {files.length > 0 && (
          <div className="rounded-xl border border-border">
            <button
              onClick={() => setFilesExpanded(!filesExpanded)}
              className="flex items-center gap-2 w-full px-4 py-3 text-left hover:bg-accent/50 transition-colors rounded-xl"
            >
              {filesExpanded ? (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              )}
              <FileCode className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm font-medium">
                Files Changed ({files.length})
              </span>
              {reviewComments.length > 0 && (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <MessageSquare className="h-3 w-3" />
                  {reviewComments.length}
                </span>
              )}
              <div className="flex items-center gap-2 ml-auto text-xs">
                <span className="text-green-400">
                  +
                  {files.reduce((sum, f) => sum + f.additions, 0)}
                </span>
                <span className="text-red-400">
                  -
                  {files.reduce((sum, f) => sum + f.deletions, 0)}
                </span>
              </div>
            </button>

            {filesExpanded && (
              <div className="border-t border-border divide-y divide-border">
                {files.map((file) => {
                  const fileComments = reviewComments.filter(
                    (rc) => rc.path === file.filename
                  );
                  return (
                    <div key={file.filename}>
                      <div className="flex items-center gap-3 px-4 py-2">
                        {fileStatusIcon(file.status)}
                        <span className="text-sm font-mono flex-1 truncate">
                          {file.filename}
                        </span>
                        {fileComments.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <MessageSquare className="h-3 w-3" />
                            {fileComments.length}
                          </span>
                        )}
                        <div className="flex items-center gap-2 text-xs shrink-0">
                          {file.additions > 0 && (
                            <span className="text-green-400">
                              +{file.additions}
                            </span>
                          )}
                          {file.deletions > 0 && (
                            <span className="text-red-400">
                              -{file.deletions}
                            </span>
                          )}
                        </div>
                        {/* Diff bar */}
                        <div className="flex gap-px shrink-0">
                          {Array.from({ length: Math.min(5, file.additions) }).map(
                            (_, i) => (
                              <div
                                key={`a${i}`}
                                className="w-2 h-2 rounded-sm bg-green-500"
                              />
                            )
                          )}
                          {Array.from({ length: Math.min(5, file.deletions) }).map(
                            (_, i) => (
                              <div
                                key={`d${i}`}
                                className="w-2 h-2 rounded-sm bg-red-500"
                              />
                            )
                          )}
                          {file.additions + file.deletions < 10 &&
                            Array.from({
                              length:
                                10 -
                                Math.min(5, file.additions) -
                                Math.min(5, file.deletions),
                            }).map((_, i) => (
                              <div
                                key={`n${i}`}
                                className="w-2 h-2 rounded-sm bg-muted"
                              />
                            ))}
                        </div>
                      </div>
                      {/* Inline review comments for this file */}
                      {fileComments.length > 0 && (
                        <div className="border-t border-border/50 bg-muted/20">
                          {fileComments.map((rc) => (
                            <div
                              key={rc.id}
                              className="px-4 py-2.5 border-b border-border/30 last:border-b-0"
                            >
                              {/* Diff hunk context */}
                              {rc.diff_hunk && (
                                <pre className="text-[11px] font-mono bg-muted/50 rounded-md px-3 py-2 mb-2 overflow-x-auto text-muted-foreground leading-relaxed max-h-32 overflow-y-auto">
                                  {rc.diff_hunk.split("\n").slice(-4).join("\n")}
                                </pre>
                              )}
                              <div className="flex items-start gap-2">
                                {rc.user?.avatar_url && (
                                  <img
                                    src={rc.user.avatar_url}
                                    alt=""
                                    className="h-4 w-4 rounded-full mt-0.5 shrink-0"
                                  />
                                )}
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5 mb-0.5">
                                    <span className="text-xs font-medium">
                                      {rc.user?.login}
                                    </span>
                                    {(rc.line || rc.original_line) && (
                                      <span className="text-[10px] text-muted-foreground font-mono">
                                        L{rc.line || rc.original_line}
                                      </span>
                                    )}
                                    <span className="text-[10px] text-muted-foreground">
                                      {timeAgo(rc.created_at)}
                                    </span>
                                    {rc.html_url && (
                                      <a
                                        href={rc.html_url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="text-muted-foreground hover:text-foreground transition-colors ml-auto"
                                      >
                                        <ExternalLink className="h-2.5 w-2.5" />
                                      </a>
                                    )}
                                  </div>
                                  <div className="text-xs text-foreground/80">
                                    <SimpleMarkdown text={rc.body} />
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ============ Timeline (Comments & Reviews) ============ */}
        {timeline.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-muted-foreground" />
              <h3 className="text-sm font-medium">
                Activity ({timeline.length})
              </h3>
            </div>

            <div className="space-y-3">
              {timeline.map((item) => {
                const isComment = item.type === "comment";
                const entry = item.data as any;
                const isBot =
                  entry.user?.login?.includes("[bot]") ||
                  entry.user?.login?.includes("bot") ||
                  entry.user?.type === "Bot";

                return (
                  <div
                    key={`${item.type}-${entry.id}`}
                    className="rounded-xl border border-border"
                  >
                    {/* Comment header */}
                    <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border bg-muted/30 rounded-t-xl">
                      {entry.user?.avatar_url && (
                        <img
                          src={entry.user.avatar_url}
                          alt=""
                          className="h-5 w-5 rounded-full"
                        />
                      )}
                      <span className="text-xs font-medium">
                        {entry.user?.login}
                      </span>
                      {isBot && (
                        <span className="text-[10px] bg-muted text-muted-foreground px-1.5 py-0.5 rounded font-medium">
                          bot
                        </span>
                      )}
                      {!isComment && (
                        <ReviewStateBadge
                          state={(entry as Review).state}
                        />
                      )}
                      <span className="text-xs text-muted-foreground">
                        {timeAgo(item.date)}
                      </span>
                      {entry.html_url && (
                        <a
                          href={entry.html_url}
                          target="_blank"
                          rel="noreferrer"
                          className="ml-auto text-muted-foreground hover:text-foreground transition-colors"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>

                    {/* Comment body */}
                    <div className="px-4 py-3">
                      {isBot && isVercelDeploymentComment(entry.body || "") ? (
                        <VercelDeploymentComment body={entry.body} />
                      ) : (
                        <SimpleMarkdown text={entry.body} />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Show empty timeline message if no activity */}
        {timeline.length === 0 && pr && (
          <div className="rounded-xl border border-border border-dashed p-6 text-center">
            <MessageSquare className="h-5 w-5 text-muted-foreground mx-auto mb-2" />
            <p className="text-sm text-muted-foreground">
              No comments yet. Deployment bots and reviewers will show up here.
            </p>
          </div>
        )}

        {/* ============ Action bar ============ */}
        {error && (
          <div
            className={`rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-400 ${
              toastExiting ? "animate-toast-exit" : "animate-toast-enter"
            }`}
          >
            {error}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-2 pb-16 border-t border-border">

          {behindCount > 0 && pr.state === "open" && (
            <button
              onClick={() => setShowUpdateModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-sm font-medium text-yellow-400 hover:bg-yellow-500/20 transition-colors"
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Update Branch</span>
              <span className="sm:hidden">Update</span>
              <span className="text-xs opacity-75">({behindCount})</span>
            </button>
          )}

          {pr.draft && pr.state === "open" && (
            <button
              onClick={() => handleAction("ready")}
              disabled={!!actionLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-green-500/10 border border-green-500/20 px-3 sm:px-4 py-2 text-sm font-semibold text-green-400 hover:bg-green-500/[0.14] hover:border-green-500/30 disabled:opacity-50 transition-colors"
            >
              {actionLoading === "ready" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Mark Ready for Review</span>
              <span className="sm:hidden">Ready</span>
            </button>
          )}

          {pr.state === "open" && !pr.draft && (
            <button
              onClick={() => {
                if (confirmMerge) {
                  setConfirmMerge(false);
                  handleAction("merge");
                } else {
                  setConfirmMerge(true);
                }
              }}
              onBlur={() => setConfirmMerge(false)}
              disabled={!!actionLoading}
              className={`inline-flex flex-1 sm:flex-initial min-w-0 items-center justify-center gap-1.5 rounded-lg px-4 py-3 sm:px-4 sm:py-2 text-base sm:text-sm font-semibold disabled:opacity-50 border transition-all duration-300 ${
                confirmMerge
                  ? "bg-red-500/10 border-red-500/20 text-red-400 hover:bg-red-500/[0.14] hover:border-red-500/30"
                  : "bg-green-500/10 border-green-500/20 text-green-400 hover:bg-green-500/[0.14] hover:border-green-500/30"
              }`}
            >
              {actionLoading === "merge" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitMerge className={`h-3.5 w-3.5 ${confirmMerge ? "text-red-400" : "text-green-400"}`} />
              )}
              {confirmMerge ? (
                "Are you sure?"
              ) : (
                <>
                  <span className="hidden sm:inline">Merge Pull Request</span>
                  <span className="sm:hidden">Merge</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {showUpdateModal && (
        <UpdateBranchModal
          agentId={agentId}
          behindCount={behindCount}
          hasPR={!!agent.prNumber}
          onClose={() => setShowUpdateModal(false)}
          onSuccess={() => {
            fetchPRData();
            onUpdate();
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Small sub-components                                               */
/* ------------------------------------------------------------------ */

function ReviewStateBadge({ state }: { state: string }) {
  switch (state) {
    case "APPROVED":
      return (
        <span className="inline-flex items-center gap-0.5 text-[10px] bg-green-500/15 text-green-400 px-1.5 py-0.5 rounded font-medium">
          <CheckCircle2 className="h-2.5 w-2.5" />
          Approved
        </span>
      );
    case "CHANGES_REQUESTED":
      return (
        <span className="inline-flex items-center gap-0.5 text-[10px] bg-red-500/15 text-red-400 px-1.5 py-0.5 rounded font-medium">
          <XCircle className="h-2.5 w-2.5" />
          Changes requested
        </span>
      );
    case "COMMENTED":
      return (
        <span className="inline-flex items-center gap-0.5 text-[10px] bg-muted text-muted-foreground px-1.5 py-0.5 rounded font-medium">
          Reviewed
        </span>
      );
    default:
      return null;
  }
}
