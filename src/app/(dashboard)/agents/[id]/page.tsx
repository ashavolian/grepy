"use client";

import { useEffect, useState, useCallback, useDeferredValue } from "react";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import {
  MessageCircle,
  FileDiff,
  GitPullRequest,
  GitMerge,
  Upload,
  Loader2,
  ArrowDownToLine,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  Settings,
} from "lucide-react";
import { AgentHeader } from "@/components/agents/AgentHeader";
import { ModelSwitcher } from "@/components/chat/ModelSwitcher";
import { ChatPanel, type ExternalMessage, type UsageData } from "@/components/chat/ChatPanel";
import { UpdateBranchModal } from "@/components/UpdateBranchModal";
import { LoadingFrog } from "@/components/LoadingFrog";

const PanelLoader = () => (
  <div className="flex h-full items-center justify-center">
    <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
  </div>
);

const PRPanel = dynamic(
  () => import("@/components/pr/PRPanel").then((m) => ({ default: m.PRPanel })),
  { loading: PanelLoader }
);

const DiffPanel = dynamic(
  () => import("@/components/diff/DiffPanel").then((m) => ({ default: m.DiffPanel })),
  { loading: PanelLoader }
);

const ReviewPanel = dynamic(
  () => import("@/components/review/ReviewPanel").then((m) => ({ default: m.ReviewPanel })),
  { loading: PanelLoader }
);

const PUBLISH_STEPS = [
  "Analyzing changes...",
  "Reading commit history...",
  "Generating PR description...",
  "Pushing branch to GitHub...",
  "Creating pull request...",
];

type Tab = "chat" | "review" | "diff" | "pr";

interface AgentRepo {
  id: string;
  name: string;
  fullName: string;
}

interface Agent {
  id: string;
  name: string;
  engine: string;
  branchName: string;
  status: string;
  prNumber: number | null;
  prUrl: string | null;
  prMerged: boolean;
  autoName?: boolean;
  repo?: AgentRepo | null;
}

export default function AgentPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const agentId = params.id as string;
  // Capture initial search params in state so they survive URL cleanup
  const [initialModel] = useState(() => searchParams.get("model") || "");
  const [initialMessage] = useState(() => searchParams.get("message") || "");
  const [agent, setAgent] = useState<Agent | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("chat");
  const [selectedModel, setSelectedModel] = useState(initialModel);
  const [mode, setMode] = useState<"plan" | "build">("build");
  const deferredMode = useDeferredValue(mode);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishStep, setPublishStep] = useState(0);
  const [isGenerating, setIsGenerating] = useState(false);
  const [chatReady, setChatReady] = useState(false);
  const [publishError, setPublishError] = useState("");
  const [toastExiting, setToastExiting] = useState(false);
  const [behindCount, setBehindCount] = useState(0);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [externalMessage, setExternalMessage] = useState<ExternalMessage | undefined>();
  const [branchUpdate, setBranchUpdate] = useState<{
    status: "updating" | "success" | "error";
    phase?: "merging" | "resolving" | "pushing";
    error?: string;
    conflictsResolved?: number;
  } | null>(null);
  const [encryptionBroken, setEncryptionBroken] = useState(false);
  const [usage, setUsage] = useState<UsageData | null>(null);

  // Reset state and fetch agent when switching — guards against stale responses
  useEffect(() => {
    setAgent(null);
    setLoadError(false);
    setChatReady(false);
    setActiveTab("chat");
    setBehindCount(0);
    setBranchUpdate(null);
    setPublishError("");
    setIsPublishing(false);
    setShowUpdateModal(false);
    setUsage(null);

    let stale = false;
    fetch(`/api/agents/${agentId}`)
      .then((r) => r.json())
      .then((data) => { if (!stale) setAgent(data.agent); })
      .catch(() => { if (!stale) setLoadError(true); });
    return () => { stale = true; };
  }, [agentId]);

  const refreshAgent = useCallback(() => {
    fetch(`/api/agents/${agentId}`)
      .then((r) => r.json())
      .then((data) => setAgent(data.agent))
      .catch(() => {});
  }, [agentId]);

  // Listen for background rename from CreateAgentDialog
  useEffect(() => {
    function onRenamed(e: Event) {
      const { agentId: id, name } = (e as CustomEvent).detail;
      if (id === agentId) {
        setAgent((prev) => prev ? { ...prev, name, autoName: false } : prev);
      }
    }
    window.addEventListener("agent-renamed", onRenamed);
    return () => window.removeEventListener("agent-renamed", onRenamed);
  }, [agentId]);

  // Auto-generate branch name when the agent page loads with autoName + initial message.
  // This is more reliable than firing from CreateAgentDialog which races with navigation.
  useEffect(() => {
    if (!agent?.autoName || !initialMessage) return;
    let stale = false;
    fetch("/api/agents/name-branch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agentId,
        message: initialMessage,
        repoName: agent.repo?.fullName,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!stale && data?.branchName) {
          setAgent((prev) =>
            prev ? { ...prev, name: data.branchName, autoName: false } : prev
          );
          // Notify sidebar so it updates instantly too
          window.dispatchEvent(new CustomEvent("agent-renamed", {
            detail: { agentId, name: data.branchName },
          }));
        }
      })
      .catch(() => {});
    return () => { stale = true; };
  }, [agent?.autoName, agentId, initialMessage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fetch behind count on mount + periodic refresh
  const fetchBehindCount = useCallback(() => {
    fetch(`/api/agents/${agentId}/branch`)
      .then((r) => r.json())
      .then((data) => {
        if (typeof data.behindCount === "number") setBehindCount(data.behindCount);
      })
      .catch(() => {});
  }, [agentId]);

  useEffect(() => {
    fetchBehindCount();
    const interval = setInterval(fetchBehindCount, 60_000);
    return () => clearInterval(interval);
  }, [fetchBehindCount]);

  // Check if API key encryption is healthy on mount
  useEffect(() => {
    fetch("/api/settings/check-keys")
      .then((r) => r.json())
      .then((data) => { if (!data.ok) setEncryptionBroken(true); })
      .catch(() => {});
  }, []);

  // Clean up URL search params (message, model) after a short delay.
  useEffect(() => {
    if (!initialMessage && !initialModel) return;
    const timer = setTimeout(() => {
      router.replace(`/agents/${agentId}`, { scroll: false });
    }, 500);
    return () => clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // initialMessage is passed to ChatPanel which auto-sends it

  // Cycle publish step messages while publishing
  useEffect(() => {
    if (!isPublishing) {
      setPublishStep(0);
      return;
    }
    const interval = setInterval(() => {
      setPublishStep((s) => (s + 1) % PUBLISH_STEPS.length);
    }, 2500);
    return () => clearInterval(interval);
  }, [isPublishing]);

  // Auto-dismiss publish error toast after 10 seconds
  useEffect(() => {
    if (!publishError) return;
    setToastExiting(false);
    let clearId: ReturnType<typeof setTimeout> | undefined;
    const dismissId = setTimeout(() => {
      setToastExiting(true);
      clearId = setTimeout(() => {
        setPublishError("");
        setToastExiting(false);
      }, 200);
    }, 10000);
    return () => {
      clearTimeout(dismissId);
      if (clearId !== undefined) clearTimeout(clearId);
    };
  }, [publishError]);

  const handleGeneratingChange = useCallback((generating: boolean) => {
    setIsGenerating(generating);
  }, []);

  // Auto-dismiss branch update toast after 8 seconds
  useEffect(() => {
    if (!branchUpdate || branchUpdate.status === "updating") return;
    const timer = setTimeout(() => setBranchUpdate(null), 8000);
    return () => clearTimeout(timer);
  }, [branchUpdate]);

  const handleBranchUpdate = useCallback(async (push: boolean) => {
    setBranchUpdate({ status: "updating", phase: "merging" });
    try {
      const res = await fetch(`/api/agents/${agentId}/pr`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", push }),
      });

      if (!res.ok || !res.body) {
        setBranchUpdate({ status: "error", error: "Update failed" });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        // Parse SSE events from buffer
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          try {
            const data = JSON.parse(line.slice(6));
            if (data.phase === "done") {
              if (data.success) {
                setBranchUpdate({
                  status: "success",
                  conflictsResolved: data.conflictsResolved || 0,
                });
                fetchBehindCount();
                refreshAgent();
              } else {
                setBranchUpdate({ status: "error", error: data.error || "Update failed" });
              }
            } else {
              setBranchUpdate({ status: "updating", phase: data.phase });
            }
          } catch { /* skip malformed events */ }
        }
      }
    } catch {
      setBranchUpdate({ status: "error", error: "Update failed" });
    }
  }, [agentId, fetchBehindCount, refreshAgent]);

  const handleAddressReview = useCallback(async (reviewComments: Array<{ path: string; line: number | null; original_line: number | null; body: string; diff_hunk?: string; user: { login: string } }>) => {
    // Fetch the addressReview action prompt from settings
    let actionPrompt = "";
    try {
      const res = await fetch("/api/settings");
      if (res.ok) {
        const data = await res.json();
        actionPrompt = data.actionPrompts?.addressReview || "";
      }
    } catch { /* use default */ }

    // Fall back to default prompt if none configured
    if (!actionPrompt) {
      actionPrompt = `You are addressing code review feedback on a pull request.

For each review comment:
1. Evaluate whether the concern is valid and the suggested change improves the code
2. If valid, make the requested code change
3. If the concern is based on a misunderstanding or would make the code worse, skip it

Rules:
- Only make changes that genuinely improve the code
- Make minimal, targeted fixes — don't refactor unrelated code
- If a comment is ambiguous, interpret it in the way that best improves code quality
- Do not post replies on the PR — just fix the code`;
    }

    // Build structured context with file paths, line numbers, code context, and comment
    const commentsContext = reviewComments
      .map((rc) => {
        const location = `${rc.path}${rc.line || rc.original_line ? `:${rc.line || rc.original_line}` : ""}`;
        const hunk = rc.diff_hunk
          ? `\`\`\`\n${rc.diff_hunk.split("\n").slice(-6).join("\n")}\n\`\`\``
          : "";
        return `### ${location}\n${hunk}\n**@${rc.user.login}:** ${rc.body}`;
      })
      .join("\n\n---\n\n");

    const actualText = `${actionPrompt}\n\nBelow are the review comments with their exact file locations and surrounding code context. Address each one directly — do NOT use tools to look up the PR or its comments, everything you need is here.\n\n${commentsContext}`;

    setActiveTab("chat");
    setExternalMessage({
      displayText: "Address the feedback on my PR",
      actualText,
      key: Date.now(),
    });
  }, []);

  async function handlePublish() {
    if (!agent || isPublishing || agent.prNumber) return;
    setPublishError("");
    setIsPublishing(true);

    try {
      const res = await fetch(`/api/agents/${agentId}/pr`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "publish" }),
      });

      if (res.ok) {
        refreshAgent();
        setActiveTab("pr");
      } else {
        const data = await res.json().catch(() => ({}));
        setPublishError(data.error || "Failed to publish branch as a pull request.");
      }
    } catch {
      setPublishError("Failed to publish branch as a pull request.");
    } finally {
      setIsPublishing(false);
    }
  }

  const canPublish = agent
    ? !isPublishing && !isGenerating && !agent.prNumber
    : false;

  const showLoader = !loadError && (!agent || (activeTab === "chat" && !chatReady));

  return (
    <div className="flex h-full flex-col relative">
      {/* Full-page overlay — loading frog or error state */}
      <div
        className={`absolute inset-0 z-20 flex items-center justify-center bg-[#09090b] transition-opacity duration-300 ${
          showLoader || loadError ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        {loadError ? (
          <div className="flex flex-col items-center gap-3 text-center px-6">
            <p className="text-sm text-zinc-400">Failed to load agent.</p>
            <button
              onClick={() => { setLoadError(false); setAgent(null); fetch(`/api/agents/${agentId}`).then((r) => r.json()).then((data) => setAgent(data.agent)).catch(() => setLoadError(true)); }}
              className="rounded-lg bg-zinc-800 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-700 transition-colors"
            >
              Retry
            </button>
          </div>
        ) : (
          <LoadingFrog size={56} />
        )}
      </div>
      {agent && <>
      <AgentHeader agent={agent} onRefresh={refreshAgent} usage={usage} />

      {/* Tab content */}
      <div className="flex-1 overflow-hidden relative">
        <div className={activeTab === "chat" ? "h-full" : "hidden"}>
          <ChatPanel
            agentId={agentId}
            agent={agent}
            selectedModel={selectedModel}
            initialMessage={initialMessage}
            externalMessage={externalMessage}
            mode={deferredMode}
            onGeneratingChange={handleGeneratingChange}
            onReady={() => setChatReady(true)}
            onUsageChange={setUsage}
          />
        </div>
        <div className={activeTab === "review" ? "h-full" : "hidden"}>
          <ReviewPanel agentId={agentId} />
        </div>
        <div className={activeTab === "diff" ? "h-full" : "hidden"}>
          <DiffPanel
            agentId={agentId}
            branchName={agent.branchName}
            prNumber={agent.prNumber}
            onAddressReview={handleAddressReview}
            visible={activeTab === "diff"}
          />
        </div>
        {agent.prNumber && (
          <div className={activeTab === "pr" ? "h-full" : "hidden"}>
            <PRPanel
              agentId={agentId}
              agent={agent}
              onUpdate={refreshAgent}
              onAddressReview={handleAddressReview}
            />
          </div>
        )}

        {/* Publishing overlay */}
        {isPublishing && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-3">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <p className="text-sm text-zinc-300 transition-opacity duration-300">
                {PUBLISH_STEPS[publishStep]}
              </p>
            </div>
          </div>
        )}

        {/* Floating Controls */}
        <div className={`absolute right-3 flex flex-col items-end gap-2 z-20 transition-all ${
          activeTab === "chat" ? "bottom-16 sm:bottom-[4.7rem]" : "bottom-3"
        } ${chatReady ? "animate-chat-enter" : "opacity-0"}`}>
          {/* Encryption key mismatch warning */}
          {encryptionBroken && (
            <div className="rounded-lg bg-[#0c0c0f] border border-amber-500/30 px-3 py-2 text-xs text-amber-400 shadow-lg flex items-center gap-2 animate-toast-enter max-w-xs">
              <KeyRound className="h-3.5 w-3.5 shrink-0" />
              <span>API key needs to be re-saved</span>
              <button
                onClick={() => router.push("/settings")}
                className="ml-1 shrink-0 inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25 transition-colors"
              >
                <Settings className="h-3 w-3" />
                Settings
              </button>
              <button
                onClick={() => setEncryptionBroken(false)}
                className="ml-0.5 shrink-0 text-amber-500/50 hover:text-amber-400 transition-colors"
                title="Dismiss"
              >
                &times;
              </button>
            </div>
          )}
          {/* Branch update indicator */}
          {branchUpdate?.status === "updating" && (
            <div className="rounded-lg bg-[#0c0c0f] border border-yellow-500/30 px-3 py-2 text-xs text-yellow-400 shadow-lg flex items-center gap-2 animate-toast-enter">
              <Loader2 className="h-3 w-3 animate-spin" />
              {branchUpdate.phase === "resolving"
                ? "Resolving conflicts..."
                : branchUpdate.phase === "pushing"
                  ? "Pushing branch..."
                  : "Updating branch..."}
            </div>
          )}
          {branchUpdate?.status === "success" && (
            <div className="rounded-lg bg-[#0c0c0f] border border-green-500/30 px-3 py-2 text-xs text-green-400 shadow-lg flex items-center gap-2 animate-toast-enter">
              <CheckCircle2 className="h-3 w-3" />
              Branch updated
              {branchUpdate.conflictsResolved
                ? ` · ${branchUpdate.conflictsResolved} conflict${branchUpdate.conflictsResolved !== 1 ? "s" : ""} resolved`
                : ""}
            </div>
          )}
          {branchUpdate?.status === "error" && (
            <div className="rounded-lg bg-[#0c0c0f] border border-red-500/20 px-3 py-2 text-xs text-red-400 shadow-lg flex items-center gap-2 animate-toast-enter">
              <AlertTriangle className="h-3 w-3" />
              {branchUpdate.error || "Branch update failed"}
            </div>
          )}
          {publishError && (
            <div
              className={`rounded-lg bg-[#0c0c0f] border border-red-500/20 px-3 py-2 text-xs text-red-400 shadow-lg max-w-xs ${
                toastExiting ? "animate-toast-exit" : "animate-toast-enter"
              }`}
            >
              {publishError}
            </div>
          )}
          <div className="flex items-center gap-1.5">
            {activeTab === "chat" && (
              <ModelSwitcher
                selectedModel={selectedModel}
                onModelChange={setSelectedModel}
              />
            )}
            {/* Mode button */}
            {activeTab === "chat" && (
              <button
                type="button"
                onClick={() => setMode((m) => (m === "build" ? "plan" : "build"))}
                className="rounded-lg bg-[#0c0c0f] border border-zinc-800 px-2.5 py-1 text-xs font-medium shadow-lg transition-colors text-zinc-400 hover:text-zinc-200"
                title={mode === "build" ? "Build mode: full tool access" : "Plan mode: read-only, no file edits"}
              >
                {mode === "build" ? "Build" : "Plan"}
              </button>
            )}
            {/* Update branch button */}
            {behindCount > 0 && branchUpdate?.status !== "updating" && (
              <button
                type="button"
                onClick={() => setShowUpdateModal(true)}
                className="relative rounded-lg bg-[#0c0c0f] border border-yellow-500/30 p-1 shadow-lg transition-colors text-yellow-400 hover:bg-yellow-500/10"
                title={`Branch is ${behindCount} commit${behindCount !== 1 ? "s" : ""} behind`}
              >
                <ArrowDownToLine className="h-4 w-4" />
                <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-yellow-500 text-[10px] font-bold text-black px-0.5">
                  {behindCount}
                </span>
              </button>
            )}
            {/* Tab pills + publish */}
            <div className="inline-flex items-center gap-0.5 rounded-lg bg-[#0c0c0f] border border-zinc-800 px-1 py-0.5 shadow-lg">
              {(
                [
                  { id: "chat" as const, icon: MessageCircle, color: "text-blue-400" },
                  { id: "review" as const, icon: ShieldCheck, color: "text-yellow-400" },
                  { id: "diff" as const, icon: FileDiff, color: "text-orange-400" },
                  ...(agent.prNumber
                    ? [{ id: "pr" as const, icon: agent.prMerged ? GitMerge : GitPullRequest, color: agent.prMerged ? "text-purple-400" : "text-green-400" }]
                    : []),
                ]
              ).map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`rounded-md p-1 transition-colors ${
                      activeTab === tab.id
                        ? `bg-zinc-800 ${tab.color}`
                        : "text-zinc-600 hover:text-zinc-400"
                    }`}
                    title={tab.id.charAt(0).toUpperCase() + tab.id.slice(1)}
                  >
                    <Icon className="h-4 w-4" />
                  </button>
                );
              })}
              {!agent.prNumber && (
                <button
                  onClick={handlePublish}
                  disabled={!canPublish}
                  title="Publish as PR"
                  className="rounded-md p-1 transition-colors text-zinc-600 hover:text-green-400 disabled:opacity-30"
                >
                  {isPublishing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {showUpdateModal && (
        <UpdateBranchModal
          behindCount={behindCount}
          hasPR={!!agent.prNumber}
          onClose={() => setShowUpdateModal(false)}
          onUpdate={handleBranchUpdate}
        />
      )}
      </>}
    </div>
  );
}
