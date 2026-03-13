"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  Loader2,
  Check,
  Menu,
  Minus,
  Plus,
} from "lucide-react";
import { ModelSelector } from "@/components/settings/ModelSelector";
import { MCPSettings } from "@/components/settings/MCPSettings";
import { RepoSettings } from "@/components/settings/RepoSettings";
import { ProviderSettings } from "@/components/settings/ProviderSettings";
import { ActionBehaviorSettings } from "@/components/settings/ActionBehaviorSettings";
import { useSidebar } from "@/components/DashboardShell";
import { SUBAGENT_DEFAULTS } from "@/lib/constants/subagent-settings";
import type { ActionModelsMap, ActionPromptsMap } from "@/lib/action-models";

interface SettingsData {
  apiKeySet: boolean;
  models: string[];
  defaultModel?: string;
  agentsSortBy?: string;
  agentsMaxConcurrent?: number;
  agentsLimitStopBy?: string;
  actionModels?: ActionModelsMap;
  actionPrompts?: ActionPromptsMap;
  prPrompt?: string;
  providers?: Array<{ name: string; type: string; baseUrl?: string }>;
  providerKeys?: Record<string, boolean>;
  reviewOrchestratorModel?: string;
  reviewSubagentModel?: string;
  reviewMaxSubagents?: number;
  subagentsMaxConcurrent?: number;
  subagentsEnabled?: boolean;
  subagentsTaskEnabled?: boolean;
  subagentsExplorerEnabled?: boolean;
  subagentsModel?: string;
}

export default function SettingsPage() {
  const [data, setData] = useState<SettingsData | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [defaultModel, setDefaultModel] = useState("");
  const [agentsSortBy, setAgentsSortBy] = useState("created");
  const [agentsMaxConcurrent, setAgentsMaxConcurrent] = useState(0);
  const [agentsLimitStopBy, setAgentsLimitStopBy] = useState("lastUsed");
  const [actionModels, setActionModels] = useState<ActionModelsMap>({});
  const [actionPrompts, setActionPrompts] = useState<ActionPromptsMap>({});
  const [prPrompt, setPrPrompt] = useState("");
  const [reviewOrchestratorModel, setReviewOrchestratorModel] = useState("");
  const [reviewSubagentModel, setReviewSubagentModel] = useState("");
  const [reviewMaxSubagents, setReviewMaxSubagents] = useState(5);
  const [subagentsMaxConcurrent, setSubagentsMaxConcurrent] = useState(SUBAGENT_DEFAULTS.maxConcurrent);
  const [subagentsEnabled, setSubagentsEnabled] = useState(SUBAGENT_DEFAULTS.enabled);
  const [subagentsTaskEnabled, setSubagentsTaskEnabled] = useState(SUBAGENT_DEFAULTS.taskEnabled);
  const [subagentsExplorerEnabled, setSubagentsExplorerEnabled] = useState(SUBAGENT_DEFAULTS.explorerEnabled);
  const [subagentsModel, setSubagentsModel] = useState(SUBAGENT_DEFAULTS.model);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const { toggle } = useSidebar();
  const initialized = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d: SettingsData) => {
        setData(d);
        setModels(d.models);
        setDefaultModel(d.defaultModel ?? d.models[0] ?? "");
        setAgentsSortBy(d.agentsSortBy ?? "created");
        setAgentsMaxConcurrent(d.agentsMaxConcurrent ?? 0);
        setAgentsLimitStopBy(d.agentsLimitStopBy ?? "lastUsed");
        setActionModels(d.actionModels ?? {});
        setActionPrompts(d.actionPrompts ?? {});
        setPrPrompt(d.prPrompt ?? "");
        setReviewOrchestratorModel(d.reviewOrchestratorModel ?? "");
        setReviewSubagentModel(d.reviewSubagentModel ?? "");
        setReviewMaxSubagents(d.reviewMaxSubagents ?? 5);
        setSubagentsMaxConcurrent(d.subagentsMaxConcurrent ?? SUBAGENT_DEFAULTS.maxConcurrent);
        setSubagentsEnabled(d.subagentsEnabled ?? SUBAGENT_DEFAULTS.enabled);
        setSubagentsTaskEnabled(d.subagentsTaskEnabled ?? SUBAGENT_DEFAULTS.taskEnabled);
        setSubagentsExplorerEnabled(d.subagentsExplorerEnabled ?? SUBAGENT_DEFAULTS.explorerEnabled);
        setSubagentsModel(d.subagentsModel ?? SUBAGENT_DEFAULTS.model);
      })
      .catch(() => setError("Failed to load settings"));

    fetch("/api/models")
      .then((r) => r.json())
      .then((d) => setAvailableModels(d.models || []))
      .catch(() => {});
  }, []);

  const handleModelsChange = useCallback(
    (newModels: string[], newDefault: string) => {
      setModels(newModels);
      setDefaultModel(newDefault);
    },
    []
  );

  // Auto-save on changes (debounced)
  useEffect(() => {
    if (!initialized.current) {
      // Skip the first render after data loads
      if (data) initialized.current = true;
      return;
    }

    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      setSaving(true);
      setError("");
      setSaved(false);

      try {
        const res = await fetch("/api/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            models,
            defaultModel,
            agentsSortBy,
            agentsMaxConcurrent,
            agentsLimitStopBy,
            actionModels,
            actionPrompts,
            prPrompt,
            reviewOrchestratorModel,
            reviewSubagentModel,
            reviewMaxSubagents,
            subagentsMaxConcurrent,
            subagentsEnabled,
            subagentsTaskEnabled,
            subagentsExplorerEnabled,
            subagentsModel,
          }),
        });

        if (!res.ok) {
          const d = await res.json();
          setError(d.error || "Failed to save");
        } else {
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        }
      } catch {
        setError("Something went wrong");
      } finally {
        setSaving(false);
      }
    }, 500);

    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [models, defaultModel, agentsSortBy, agentsMaxConcurrent, agentsLimitStopBy, actionModels, actionPrompts, prPrompt, reviewOrchestratorModel, reviewSubagentModel, reviewMaxSubagents, subagentsMaxConcurrent, subagentsEnabled, subagentsTaskEnabled, subagentsExplorerEnabled, subagentsModel]);

  if (!data) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      {/* Mobile header */}
      <div className="flex md:hidden items-center gap-3 border-b border-border px-3 py-2.5 bg-card sticky top-0 z-10">
        <button
          onClick={toggle}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
          aria-label="Toggle sidebar"
        >
          <Menu className="h-5 w-5" />
        </button>
        <span className="text-sm font-bold text-primary tracking-tight">
          Settings
        </span>
      </div>

      <div className="max-w-2xl mx-auto px-4 sm:px-6 md:px-8 py-6 sm:py-8 space-y-6 sm:space-y-8">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold">Settings</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Configure AI providers, models, and agent settings.
          </p>
        </div>

        {error && (
          <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {/* AI Providers */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">AI Providers</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Configure API keys for Anthropic, OpenRouter, OpenAI, or other providers.
            </p>
          </div>
          <ProviderSettings />
        </section>

        {/* Models */}
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Models</h2>
          <p className="text-sm text-muted-foreground">
            Toggle which Claude models appear in the chat model switcher. Pick a
            default.
          </p>
          <ModelSelector
            initialModels={models}
            initialDefaultModel={defaultModel}
            onModelsChange={handleModelsChange}
            fetchFromSaved
          />
        </section>

        {/* Action behavior */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Action behavior</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Assign a specific model to each automated action. Falls back to
              your default model when not set.
            </p>
          </div>
          <ActionBehaviorSettings
            actionModels={actionModels}
            onChange={setActionModels}
            actionPrompts={actionPrompts}
            onPromptsChange={setActionPrompts}
            availableModels={availableModels}
            defaultModel={defaultModel}
          />
        </section>


        {/* Code Review */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Code Review</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Configure AI-powered code review. Reviewers are automatically selected
              from 4,000+ prompts based on your diff.
            </p>
          </div>
          <div className="rounded-lg border border-border p-4 space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1.5">
                Orchestrator model
                <span className="ml-1 text-muted-foreground font-normal">
                  (selects which reviewers to run)
                </span>
              </label>
              <select
                value={reviewOrchestratorModel}
                onChange={(e) => setReviewOrchestratorModel(e.target.value)}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="">Default</option>
                {availableModels.map((m) => (
                  <option key={m} value={m}>
                    {m.includes("::") ? m.split("::").pop()!.replace(/-\d{8}$/, "") : m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">
                Sub-agent model
                <span className="ml-1 text-muted-foreground font-normal">
                  (runs each reviewer + applies fixes)
                </span>
              </label>
              <select
                value={reviewSubagentModel}
                onChange={(e) => setReviewSubagentModel(e.target.value)}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="">Default</option>
                {availableModels.map((m) => (
                  <option key={m} value={m}>
                    {m.includes("::") ? m.split("::").pop()!.replace(/-\d{8}$/, "") : m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">
                Max concurrent reviewers
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setReviewMaxSubagents((v) => Math.max(1, v - 1))}
                  disabled={reviewMaxSubagents <= 1}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-muted-foreground hover:text-foreground hover:bg-accent/50 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={reviewMaxSubagents}
                  onChange={(e) =>
                    setReviewMaxSubagents(
                      Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 5))
                    )
                  }
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-center outline-none focus:ring-2 focus:ring-ring font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <button
                  type="button"
                  onClick={() => setReviewMaxSubagents((v) => Math.min(20, v + 1))}
                  disabled={reviewMaxSubagents >= 20}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-muted-foreground hover:text-foreground hover:bg-accent/50 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* PR Description */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">PR Description</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Custom instructions for AI-generated pull request titles and descriptions.
              Leave empty to use the default prompt.
            </p>
          </div>
          <textarea
            value={prPrompt}
            onChange={(e) => setPrPrompt(e.target.value)}
            placeholder={`You are writing a GitHub pull request title and description based on the code changes.\n\nTITLE (output on the very first line):\n- Imperative mood ("Add feature" not "Added feature")\n- Max 72 characters, no period at the end\n- Specific about what changed\n\nDESCRIPTION (output after a blank line):\n- Start with ## Summary with 2-4 concise bullet points\n- Each bullet: WHAT changed and WHY\n- Add ## Breaking Changes section only if applicable\n- Keep it concise but informative\n- Do NOT include agent name, branch name, or credits — those are added automatically\n\nRespond with ONLY the title and description, nothing else.`}
            rows={5}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring resize-y font-mono"
          />
        </section>

        {/* Repositories */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Repositories</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Manage the GitHub repositories available for your agents.
            </p>
          </div>
          <RepoSettings />
        </section>

        {/* Agent Management */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Agent Management</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Control how agents are sorted and limit concurrent running agents.
            </p>
          </div>

          <div className="rounded-lg border border-border p-4 space-y-4">
            {/* Sort by */}
            <div>
              <label className="block text-sm font-medium mb-1.5">
                Sort agents by
              </label>
              <select
                value={agentsSortBy}
                onChange={(e) => setAgentsSortBy(e.target.value)}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="created">Created (newest first)</option>
                <option value="alphabetical">Alphabetical</option>
                <option value="lastUsed">Last used</option>
                <option value="manual">Manual (drag to reorder)</option>
              </select>
            </div>

            {/* Max concurrent */}
            <div>
              <label className="block text-sm font-medium mb-1.5">
                Max concurrent agents
                <span className="ml-1 text-muted-foreground font-normal">
                  (0 = unlimited)
                </span>
              </label>
              <input
                type="number"
                min={0}
                value={agentsMaxConcurrent}
                onChange={(e) =>
                  setAgentsMaxConcurrent(
                    Math.max(0, parseInt(e.target.value, 10) || 0)
                  )
                }
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring font-mono"
              />
            </div>

            {/* Stop by (only shown when limit is set) */}
            {agentsMaxConcurrent > 0 && (
              <div>
                <label className="block text-sm font-medium mb-1.5">
                  When over limit, stop agents by
                </label>
                <select
                  value={agentsLimitStopBy}
                  onChange={(e) => setAgentsLimitStopBy(e.target.value)}
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="lastUsed">Least recently used</option>
                  <option value="lastCreated">Oldest created</option>
                </select>
              </div>
            )}

            {/* Max concurrent subagents */}
            <div>
              <label className="block text-sm font-medium mb-1.5">
                Max concurrent subagents
                <span className="ml-1 text-muted-foreground font-normal">
                  (per agent)
                </span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSubagentsMaxConcurrent((v) => Math.max(1, v - 1))}
                  disabled={subagentsMaxConcurrent <= 1}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-muted-foreground hover:text-foreground hover:bg-accent/50 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={subagentsMaxConcurrent}
                  onChange={(e) =>
                    setSubagentsMaxConcurrent(
                      Math.max(1, Math.min(10, parseInt(e.target.value, 10) || SUBAGENT_DEFAULTS.maxConcurrent))
                    )
                  }
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-center outline-none focus:ring-2 focus:ring-ring font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <button
                  type="button"
                  onClick={() => setSubagentsMaxConcurrent((v) => Math.min(10, v + 1))}
                  disabled={subagentsMaxConcurrent >= 10}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-input bg-background text-muted-foreground hover:text-foreground hover:bg-accent/50 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              <p className="text-xs text-muted-foreground mt-1.5">
                How many parallel subagents each agent can spawn at once.
              </p>
            </div>
          </div>
        </section>

        {/* Subagent Settings */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Subagents</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Configure parallel subagents for task delegation and codebase exploration.
            </p>
          </div>
          <div className="rounded-lg border border-border p-4 space-y-4">
            {/* Master toggle */}
            <div className="flex items-center justify-between">
              <div>
                <label className="text-sm font-medium">Enable subagents</label>
                <p className="text-xs text-muted-foreground">
                  Allow agents to spawn parallel subagents for complex tasks.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubagentsEnabled(!subagentsEnabled)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  subagentsEnabled ? "bg-primary" : "bg-input"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    subagentsEnabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            {/* Task subagents toggle */}
            <div className="flex items-center justify-between">
              <div>
                <label className="text-sm font-medium">Task subagents</label>
                <p className="text-xs text-muted-foreground">
                  Spawn workers for parallel file edits in non-overlapping areas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubagentsTaskEnabled(!subagentsTaskEnabled)}
                disabled={!subagentsEnabled}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  subagentsTaskEnabled && subagentsEnabled ? "bg-primary" : "bg-input"
                } ${!subagentsEnabled ? "opacity-50" : ""}`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    subagentsTaskEnabled && subagentsEnabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            {/* Explorer subagents toggle */}
            <div className="flex items-center justify-between">
              <div>
                <label className="text-sm font-medium">Explorer subagents</label>
                <p className="text-xs text-muted-foreground">
                  Spawn read-only explorers for parallel codebase investigation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubagentsExplorerEnabled(!subagentsExplorerEnabled)}
                disabled={!subagentsEnabled}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  subagentsExplorerEnabled && subagentsEnabled ? "bg-primary" : "bg-input"
                } ${!subagentsEnabled ? "opacity-50" : ""}`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    subagentsExplorerEnabled && subagentsEnabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            {/* Model override */}
            <div>
              <label className="block text-sm font-medium mb-1.5">
                Subagent model
                <span className="ml-1 text-muted-foreground font-normal">
                  (defaults to parent&apos;s model)
                </span>
              </label>
              <select
                value={subagentsModel}
                onChange={(e) => setSubagentsModel(e.target.value)}
                disabled={!subagentsEnabled}
                className={`w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring ${
                  !subagentsEnabled ? "opacity-50" : ""
                }`}
              >
                <option value="">Same as parent</option>
                {availableModels.map((m) => (
                  <option key={m} value={m}>
                    {m.includes("::") ? m.split("::").pop()!.replace(/-\d{8}$/, "") : m}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground mt-1.5">
                Use a cheaper/faster model for subagents to reduce costs.
              </p>
            </div>
          </div>
        </section>

        {/* MCP Servers */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">MCP Servers</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Configure Model Context Protocol servers to extend agent
              capabilities with external tools and data sources.
            </p>
          </div>
          <MCPSettings />
        </section>

        {/* Auto-save indicator */}
        {(saving || saved) && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground pt-2">
            {saving ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Check className="h-3 w-3 text-primary" />
                Saved
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}