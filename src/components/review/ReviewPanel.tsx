"use client";

import { useState, useEffect, useCallback } from "react";
import {
  ShieldCheck,
  Loader2,
  AlertCircle,
  AlertTriangle,
  Lightbulb,
  RotateCcw,
  Check,
  X,
  Square,
  CheckCheck,
} from "lucide-react";
import { LoadingFrog } from "@/components/LoadingFrog";
import { FindingCard } from "./FindingCard";
import type { ReviewSession, ReviewFinding } from "@/lib/review/types";

const loadingMessages = [
  "Searching 4,000+ review prompts",
  "Reading your code with squinted eyes",
  "Judging your variable names",
  "Looking for off-by-one errors",
  "Checking if you remembered error handling",
  "Counting your TODO comments",
  "Wondering why that function is 200 lines",
  "Inspecting the vibes of your code",
  "Making sure you didn't just copy from Stack Overflow",
  "Consulting the style guide spirits",
  "Sniffing out code smells",
  "Double-checking your edge cases",
  "Rehearsing constructive criticism",
];

function RotatingSubtext() {
  const [index, setIndex] = useState(() => Math.floor(Math.random() * loadingMessages.length));
  const [fade, setFade] = useState(true);

  useEffect(() => {
    const interval = setInterval(() => {
      setFade(false);
      setTimeout(() => {
        setIndex((i) => (i + 1) % loadingMessages.length);
        setFade(true);
      }, 200);
    }, 4000);
    return () => clearInterval(interval);
  }, []);

  return (
    <p
      className="text-xs text-zinc-600 mt-1.5 transition-opacity duration-200"
      style={{ opacity: fade ? 1 : 0 }}
    >
      {loadingMessages[index]}
    </p>
  );
}

interface ReviewPanelProps {
  agentId: string;
}

export function ReviewPanel({ agentId }: ReviewPanelProps) {
  const [session, setSession] = useState<ReviewSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");

  const fetchSession = useCallback(async () => {
    try {
      const res = await fetch(`/api/agents/${agentId}/review`);
      if (res.ok) {
        const data: ReviewSession = await res.json();
        setSession(data);
        return data;
      }
    } catch {
      // ignore
    }
    return null;
  }, [agentId]);

  useEffect(() => {
    fetchSession().finally(() => setLoading(false));
  }, [fetchSession]);

  useEffect(() => {
    if (!session || (session.status !== "selecting-prompts" && session.status !== "reviewing")) return;
    const interval = setInterval(fetchSession, 2000);
    return () => clearInterval(interval);
  }, [session?.status, fetchSession]);

  async function handleStartReview() {
    setStarting(true);
    setError("");
    // Optimistically show loading frog immediately
    setSession((prev) => ({
      agentId: prev?.agentId ?? agentId,
      status: "selecting-prompts" as const,
      findings: [],
      promptsSelected: [],
      reviewers: [],
      progress: { completed: 0, total: 0 },
    }));
    try {
      const res = await fetch(`/api/agents/${agentId}/review`, { method: "POST" });
      if (res.ok) {
        const data: ReviewSession = await res.json();
        setSession(data);
      } else {
        const d = await res.json().catch(() => ({}));
        setError(d.error || "Failed to start review");
        setSession(null);
      }
    } catch {
      setError("Failed to start review");
      setSession(null);
    } finally {
      setStarting(false);
    }
  }

  async function handleCancel() {
    setCancelling(true);
    try {
      await fetch(`/api/agents/${agentId}/review`, { method: "DELETE" });
      setSession(null);
    } catch {
      // ignore
    } finally {
      setCancelling(false);
    }
  }

  async function handleApproveAll() {
    const pending = session?.findings.filter((f) => f.status === "pending") ?? [];
    if (pending.length === 0) return;

    setSession((prev) =>
      prev
        ? {
            ...prev,
            findings: prev.findings.map((f) =>
              f.status === "pending" ? { ...f, status: "fixing" as const } : f
            ),
          }
        : prev
    );

    await Promise.allSettled(
      pending.map(async (finding) => {
        try {
          const fixUrl = `/api/agents/${agentId}/review/${finding.id}/fix`;
          const res = await fetch(fixUrl, { method: "POST" });
          if (!res.body) return;
          const reader = res.body.getReader();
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
                // status already updated by diff event
              } else {
                try {
                  const parsed = JSON.parse(payload);
                  if (parsed.type === "diff") {
                    handleFindingUpdate({ ...finding, status: "fixed", fixDiff: parsed.diff });
                  } else if (parsed.error) {
                    handleFindingUpdate({ ...finding, status: "error", fixError: parsed.error });
                  }
                } catch {}
              }
            }
          }
        } catch {
          handleFindingUpdate({ ...finding, status: "error", fixError: "Connection failed" });
        }
      })
    );
  }

  function handleFindingUpdate(updated: ReviewFinding) {
    setSession((prev) =>
      prev
        ? { ...prev, findings: prev.findings.map((f) => (f.id === updated.id ? updated : f)) }
        : prev
    );
  }

  const isIdle = !loading && (!session || session.status === "idle");
  const isRunning = session?.status === "selecting-prompts" || session?.status === "reviewing";
  const isDone = session?.status === "done";
  const isError = session?.status === "error";

  const criticalCount = session?.findings.filter((f) => f.severity === "critical").length ?? 0;
  const warningCount = session?.findings.filter((f) => f.severity === "warning").length ?? 0;
  const suggestionCount = session?.findings.filter((f) => f.severity === "suggestion").length ?? 0;
  const progressPct = session?.progress.total
    ? Math.round((session.progress.completed / session.progress.total) * 100)
    : 0;

  return (
    <div className="flex h-full flex-col">
      {/* ── Idle state ── */}
      {isIdle && (
        <div className="flex-1 flex flex-col items-center justify-center gap-5 px-6 sm:px-4">
          {/* Shield icon with ambient glow */}
          <div
            className="animate-review-scale-in animate-review-glow rounded-full bg-yellow-400/[0.06] p-5 ring-1 ring-yellow-400/10"
          >
            <ShieldCheck className="h-9 w-9 text-yellow-400" />
          </div>

          {/* Text content */}
          <div className="text-center animate-review-fade-up" style={{ animationDelay: "100ms" }}>
            <h3 className="text-xl font-semibold tracking-tight text-zinc-100">
              Code Review
            </h3>
            <p className="text-sm text-zinc-500 mt-2 max-w-xs mx-auto leading-relaxed">
              Run AI-powered reviewers against your changes.
            </p>
          </div>

          {/* CTA button */}
          <div className="animate-review-fade-up" style={{ animationDelay: "200ms" }}>
            <button
              onClick={handleStartReview}
              disabled={starting}
              className="group relative inline-flex items-center gap-2.5 rounded-xl bg-yellow-500/[0.08] border border-yellow-500/20 px-6 py-3 text-sm font-semibold text-yellow-400 transition-all duration-200 hover:bg-yellow-500/[0.14] hover:border-yellow-500/30 hover:shadow-[0_0_24px_-4px_rgba(250,204,21,0.15)] active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none min-h-[48px]"
            >
              {/* Shimmer overlay */}
              <span className="animate-review-shimmer pointer-events-none absolute inset-0 rounded-xl" />
              {starting ? (
                <Loader2 className="h-4.5 w-4.5 animate-spin" />
              ) : (
                <ShieldCheck className="h-4.5 w-4.5 transition-transform duration-200 group-hover:scale-110" />
              )}
              <span className="relative">Review Code</span>
            </button>
          </div>

          {error && (
            <p className="text-sm text-red-400 animate-review-fade-up">{error}</p>
          )}
        </div>
      )}

      {/* ── Running state ── */}
      {isRunning && (
        <div className="flex-1 flex flex-col overflow-y-auto overscroll-contain">
          {session?.status === "selecting-prompts" && (
            <div className="flex-1 flex flex-col items-center justify-center gap-5 px-6">
              {/* Scanning animation */}
              <div className="animate-review-scale-in">
                <LoadingFrog size={64} />
              </div>

              <div className="text-center animate-review-fade-up" style={{ animationDelay: "100ms" }}>
                <p className="text-sm font-medium text-zinc-300">
                  Finding relevant reviewers
                  <span className="animate-review-dot-1 ml-0.5">.</span>
                  <span className="animate-review-dot-2">.</span>
                  <span className="animate-review-dot-3">.</span>
                </p>
                <RotatingSubtext />
              </div>
              <button
                onClick={handleCancel}
                disabled={cancelling}
                className="animate-review-fade-up inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/60 transition-colors min-h-[36px]"
                style={{ animationDelay: "200ms" }}
              >
                {cancelling ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3" />}
                Cancel
              </button>
            </div>
          )}

          {session?.status === "reviewing" && session.reviewers.length > 0 && (
            <>
              {/* Reviewer progress — pinned to top */}
              <div className="sticky top-0 z-[1] bg-[#0a0a0f]/90 backdrop-blur-md border-b border-zinc-800/60 px-4 sm:px-3 py-4">
                <div className="max-w-md mx-auto w-full space-y-4">
                  <div className="flex items-start justify-between mb-1">
                    <button
                      onClick={handleCancel}
                      disabled={cancelling}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/60 transition-colors"
                    >
                      {cancelling ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3" />}
                      Cancel
                    </button>
                    <div className="text-right">
                      <p className="text-sm font-medium text-zinc-300">
                        Running {session.reviewers.length} reviewers
                      </p>
                      <p className="text-xs text-zinc-600 mt-1">
                        {session.progress.completed}/{session.progress.total} complete
                      </p>
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div className="h-1 rounded-full bg-zinc-800 overflow-hidden mx-4">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-yellow-500 to-yellow-400 transition-all duration-700 ease-out origin-left"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>

                  {/* Reviewer list */}
                  <div className="space-y-1.5">
                    {session.reviewers.map((r, i) => (
                      <div
                        key={r.slug}
                        className="animate-review-slide-in"
                        style={{ animationDelay: `${i * 50}ms` }}
                      >
                        <div
                          className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 min-h-[44px] transition-all duration-300 ${
                            r.status === "running"
                              ? "border-yellow-500/25 bg-yellow-500/[0.04] shadow-[0_0_12px_-4px_rgba(250,204,21,0.1)]"
                              : r.status === "done"
                              ? "border-zinc-800/60 bg-zinc-900/40 opacity-60"
                              : r.status === "error"
                              ? "border-red-500/20 bg-red-500/[0.03] opacity-60"
                              : "border-zinc-800/40 bg-zinc-900/20 opacity-40"
                          }`}
                        >
                          <div className="shrink-0">
                            {r.status === "running" && (
                              <Loader2 className="h-4 w-4 animate-spin text-yellow-400" />
                            )}
                            {r.status === "done" && (
                              <Check className="h-4 w-4 text-green-400" />
                            )}
                            {r.status === "error" && (
                              <X className="h-4 w-4 text-red-400" />
                            )}
                            {r.status === "queued" && (
                              <div className="h-4 w-4 rounded-full border border-zinc-700/60" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className={`text-sm truncate ${
                              r.status === "running" ? "text-zinc-200" : "text-zinc-500"
                            }`}>
                              {r.title}
                            </p>
                          </div>
                          {r.status === "done" && r.findingCount > 0 && (
                            <span className="text-[10px] font-semibold text-yellow-400 bg-yellow-500/10 px-1.5 py-0.5 rounded-md shrink-0">
                              {r.findingCount}
                            </span>
                          )}
                          {r.status === "done" && r.findingCount === 0 && (
                            <span className="text-[10px] font-medium text-green-400/50 shrink-0">
                              clean
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Findings streamed so far */}
              {session.findings.length > 0 && (
                <div className="p-4 sm:p-3 pb-40 space-y-2">
                  <p className="text-xs font-medium text-zinc-500 mb-2 px-1">
                    {session.findings.length} finding{session.findings.length !== 1 ? "s" : ""} so far
                  </p>
                  {session.findings.map((finding, i) => (
                    <div
                      key={finding.id}
                      className="animate-review-slide-in"
                      style={{ animationDelay: `${i * 60}ms` }}
                    >
                      <FindingCard
                        finding={finding}
                        agentId={agentId}
                        onUpdate={handleFindingUpdate}
                      />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── Error state ── */}
      {isError && (
        <div className="flex-1 flex flex-col items-center justify-center gap-5 px-6">
          <div className="animate-review-shake rounded-full bg-red-500/[0.06] p-5 ring-1 ring-red-500/10">
            <AlertCircle className="h-8 w-8 text-red-400" />
          </div>
          <div className="text-center animate-review-fade-up" style={{ animationDelay: "100ms" }}>
            <p className="text-sm font-medium text-red-400">
              {session?.error || "Review failed"}
            </p>
          </div>
          <button
            onClick={handleStartReview}
            disabled={starting}
            className="animate-review-fade-up inline-flex items-center gap-2 rounded-xl bg-zinc-800/80 border border-zinc-700/60 px-5 py-2.5 text-sm font-medium text-zinc-300 hover:bg-zinc-700/80 hover:text-zinc-100 transition-all duration-200 active:scale-[0.97] disabled:opacity-50 min-h-[44px]"
            style={{ animationDelay: "200ms" }}
          >
            <RotateCcw className="h-4 w-4" />
            Retry
          </button>
        </div>
      )}

      {/* ── Results state ── */}
      {isDone && (
        <div className="flex-1 overflow-y-auto overscroll-contain">
          {/* Summary header */}
          <div className="sticky top-0 z-[1] bg-[#0a0a0f]/90 backdrop-blur-md border-b border-zinc-800/60 px-4 sm:px-3 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <h3 className="text-sm font-semibold text-zinc-200 shrink-0">
                  {session!.findings.length} Finding{session!.findings.length !== 1 ? "s" : ""}
                </h3>
                {criticalCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs text-red-400 bg-red-500/10 px-1.5 py-0.5 rounded-md font-medium">
                    <AlertCircle className="h-3 w-3" /> {criticalCount}
                  </span>
                )}
                {warningCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs text-yellow-400 bg-yellow-500/10 px-1.5 py-0.5 rounded-md font-medium">
                    <AlertTriangle className="h-3 w-3" /> {warningCount}
                  </span>
                )}
                {suggestionCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs text-blue-400 bg-blue-500/10 px-1.5 py-0.5 rounded-md font-medium">
                    <Lightbulb className="h-3 w-3" /> {suggestionCount}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {session!.findings.some((f) => f.status === "pending") && (
                  <button
                    onClick={handleApproveAll}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-green-400 hover:text-green-300 hover:bg-green-500/10 transition-colors"
                  >
                    <CheckCheck className="h-3 w-3" />
                    <span className="hidden sm:inline">Approve all</span>
                  </button>
                )}
                <button
                  onClick={handleStartReview}
                  disabled={starting}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/80 transition-colors"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span className="hidden sm:inline">Re-run</span>
                </button>
              </div>
            </div>
          </div>

          {/* Findings list */}
          {session!.findings.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-4 px-6">
              <div className="animate-review-scale-in rounded-full bg-green-500/[0.06] p-5 ring-1 ring-green-500/10">
                <ShieldCheck className="h-8 w-8 text-green-400" />
              </div>
              <p className="text-sm text-zinc-400 animate-review-fade-up" style={{ animationDelay: "100ms" }}>
                No issues found. Looking good!
              </p>
            </div>
          ) : (
            <div className="p-4 sm:px-3 sm:pt-3 pb-40 space-y-2">
              {session!.findings.map((finding, i) => (
                <div
                  key={finding.id}
                  className="animate-review-slide-in"
                  style={{ animationDelay: `${i * 60}ms` }}
                >
                  <FindingCard
                    finding={finding}
                    agentId={agentId}
                    onUpdate={handleFindingUpdate}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
