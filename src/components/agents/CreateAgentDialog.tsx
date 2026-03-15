src/components/agents/CreateAgentDialog.tsx

```typescript
"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { X, Plus, ChevronDown, Search, Lock, Globe, Loader2, Check, Star, Brain, Paperclip, ImageIcon } from "lucide-react";
import { generateRandomBranchName } from "@/lib/branch-names";

const LAST_REPO_KEY = "grepy:lastRepoId";

/**
 * Module-level in-memory store for pending agent images.
 * This intentionally avoids sessionStorage / localStorage to prevent
 * potentially sensitive image data (screenshots, PII, private code, etc.)
 * from being written to unencrypted browser storage where it would be
 * visible in devtools and accessible to any XSS gadget that can read
 * storage APIs.  In-memory state is scoped to the current JS heap and
 * is destroyed when the tab closes or the module is unloaded.
 */
const _pendingImagesStore = new Map<
  string,
  Array<{ data: string; media_type: string }>
>();

/**
 * Read and immediately remove the pending images for a given agent id.
 * Designed to be called once by ChatPanel after navigation.
 */
export function consumePendingImages(
  agentId: string
): Array<{ data: string; media_type: string }> | null {
  const images = _pendingImagesStore.get(agentId) ?? null;
  _pendingImagesStore.delete(agentId);
  return images;
}

function shortModelName(modelId: string) {
  // Handle compound IDs like "Anthropic::claude-sonnet-4-20250514"
  const idx = modelId.indexOf("::");
  if (idx > 0) {
    const providerName = modelId.slice(0, idx);
    const rawId = modelId.slice(idx + 2).replace(/-\d{8}$/, "");
    if (providerName === "Anthropic") return rawId;
    const shortProvider = providerName.slice(0, 2).toUpperCase();
    return `${shortProvider} / ${rawId}`;
  }
  return modelId.replace(/-\d{8}$/, "");
}

function isThinkingModel(id: string) {
  // Only Anthropic models support extended thinking
  if (!id.startsWith("Anthropic::") && id.includes("::")) return false;
  const rawId = id.includes("::") ? id.slice(id.indexOf("::") + 2) : id;
  return rawId.includes("opus") || rawId.includes("sonnet-4") || rawId.includes("haiku-4");
}

interface Repo {
  id: string;
  name: string;
  fullName: string;
  owner: string;
  repoName: string;
}

interface GitHubRepo {
  full_name: string;
  name: string;
  owner: string;
  description: string;
  default_branch: string;
  private: boolean;
}

interface AttachedImage {
  id: string;
  data: string;
  mimeType: string;
  name: string;
}

export function CreateAgentDialog({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [autoName, setAutoName] = useState(true);
  const [placeholderName] = useState(() => generateRandomBranchName());
  const [message, setMessage] = useState("");
  const [repoId, setRepoId] = useState("");
  const [repos, setRepos] = useState<Repo[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [showAddRepo, setShowAddRepo] = useState(false);
  const [githubRepos, setGithubRepos] = useState<GitHubRepo[]>([]);
  const [loadingGithubRepos, setLoadingGithubRepos] = useState(false);
  const [githubSearch, setGithubSearch] = useState("");
  const [addingRepo, setAddingRepo] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [mounted, setMounted] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Model selection
  const [models, setModels] = useState<string[]>([]);
  const [defaultModel, setDefaultModel] = useState("");
  const [selectedModel, setSelectedModel] = useState("");
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const modelSearchRef = useRef<HTMLInputElement>(null);
  const modelDropdownRef = useRef<HTMLDivElement>(null);

  const [attachedImages, setAttachedImages] = useState<AttachedImage[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Handle mounting for portal
  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  // Fetch models on mount
  useEffect(() => {
    fetch("/api/models")
      .then((r) => r.json())
      .then((data) => {
        setModels(data.models || []);
        const def = data.defaultModel || "";
        setDefaultModel(def);
        if (def) setSelectedModel(def);
      })
      .catch(() => {});
  }, []);

  // Close model dropdown on outside click
  useEffect(() => {
    if (!modelDropdownOpen) return;
    function handleClick(e: MouseEvent) {
      if (modelDropdownRef.current && !modelDropdownRef.current.contains(e.target as Node)) {
        setModelDropdownOpen(false);
        setModelSearch("");
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [modelDropdownOpen]);

  useEffect(() => {
    if (modelDropdownOpen && modelSearchRef.current) modelSearchRef.current.focus();
  }, [modelDropdownOpen]);

  const filteredModels = useMemo(() => {
    if (!modelSearch.trim()) return models;
    const q = modelSearch.toLowerCase();
    return models.filter((m) => m.toLowerCase().includes(q));
  }, [models, modelSearch]);

  // Group models by provider (parsed from compound IDs)
  const modelGroups = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const m of filteredModels) {
      const idx = m.indexOf("::");
      const provider = idx > 0 ? m.slice(0, idx) : "";
      if (!groups.has(provider)) groups.set(provider, []);
      groups.get(provider)!.push(m);
    }
    return Array.from(groups.entries()).map(([provider, models]) => ({ provider, models }));
  }, [filteredModels]);

  // Fetch repos on mount
  useEffect(() => {
    fetch("/api/repos")
      .then((r) => r.json())
      .then((data) => {
        const repoList: Repo[] = data.repos || [];
        setRepos(repoList);

        // Default to last used repo, or first repo
        const lastRepoId = localStorage.getItem(LAST_REPO_KEY);
        if (lastRepoId && repoList.some((r) => r.id === lastRepoId)) {
          setRepoId(lastRepoId);
        } else if (repoList.length > 0) {
          setRepoId(repoList[0].id);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingRepos(false));
  }, []);

  async function handleOpenGithubPicker() {
    setShowAddRepo(true);
    setGithubSearch("");
    setLoadingGithubRepos(true);
    setError("");

    try {
      const res = await fetch("/api/setup/repos");
      const data = await res.json();
      setGithubRepos(data.repos || []);
    } catch {
      setError("Failed to fetch GitHub repos");
    } finally {
      setLoadingGithubRepos(false);
    }
  }

  async function handleSelectGithubRepo(ghRepo: GitHubRepo) {
    setAddingRepo(true);
    setError("");

    try {
      const res = await fetch("/api/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner: ghRepo.owner,
          repo: ghRepo.name,
          default_branch: ghRepo.default_branch,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to add repo");
        setAddingRepo(false);
        return;
      }

      const { repo } = await res.json();
      setRepos((prev) => {
        // Avoid duplicates
        if (prev.some((r) => r.id === repo.id)) return prev;
        return [repo, ...prev];
      });
      setRepoId(repo.id);
      setShowAddRepo(false);
    } catch {
      setError("Failed to add repo");
    } finally {
      setAddingRepo(false);
    }
  }

  const filteredGithubRepos = githubRepos.filter((r) => {
    if (!githubSearch.trim()) return true;
    const q = githubSearch.toLowerCase();
    return (
      r.full_name.toLowerCase().includes(q) ||
      (r.description && r.description.toLowerCase().includes(q))
    );
  });

  const processImageFile = useCallback((file: File) => {
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result as string;
      const base64 = result.split(",")[1];
      setAttachedImages((prev) => [
        ...prev,
        { id: crypto.randomUUID(), data: base64, mimeType: file.type, name: file.name },
      ]);
    };
    reader.readAsDataURL(file);
  }, []);

  async function handleCreate() {
    if (!message.trim() || !repoId) return;
    setLoading(true);
    setError("");

    // Save last used repo
    localStorage.setItem(LAST_REPO_KEY, repoId);

    const agentName = autoName ? placeholderName : (name.trim() || placeholderName);

    try {
      const res = await fetch("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: agentName, repoId, autoName, message: message.trim(), ...(selectedModel ? { model: selectedModel } : {}) }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to create");
        setLoading(false);
        return;
      }

      const { agent } = await res.json();

      // Store pending images in the module-level in-memory store instead of
      // sessionStorage.  sessionStorage is unencrypted, visible in devtools,
      // and readable by any script on the page.  The in-memory store is
      // consumed once by ChatPanel via consumePendingImages() and never
      // written to any browser storage API.
      if (attachedImages.length > 0) {
        _pendingImagesStore.set(
          agent.id,
          attachedImages.map((i) => ({ data: i.data, media_type: i.mimeType }))
        );
      }

      onCreate();

      // Branch naming is handled by the agent page when it loads with autoName + initialMessage

      const params = new URLSearchParams();
      if (selectedModel) params.set("model", selectedModel);
      if (message.trim()) params.set("message", message.trim());
      const qs = params.toString();
      router.push(`/agents/${agent.id}${qs ? `?${qs}` : ""}`);
    } catch {
      setError("Something went wrong");
      setLoading(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <div 
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-md max-h-[85vh] overflow-y-auto bg-card border border-border rounded-t-xl sm:rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">New agent</h2>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {/* Repository selector */}
        <div>
          <label className="block text-sm font-medium mb-1.5">Repository</label>
          {loadingRepos ? (
            <div className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-muted-foreground">
              Loading repos...
            </div>
          ) : (
            <>
              <div className="relative">
                <select
                  value={repoId}
                  onChange={(e) => setRepoId(e.target.value)}
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 pr-8 text-sm outline-none focus:ring-2 focus:ring-ring appearance-none"
                >
                  {repos.length === 0 && (
                    <option value="">No repos configured</option>
                  )}
                  {repos.map((repo) => (
                    <option key={repo.id} value={repo.id}>
                      {repo.fullName || repo.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
              </div>

              {!showAddRepo && (
                <button
                  type="button"
                  onClick={handleOpenGithubPicker}
                  className="mt-1.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Plus className="h-3 w-3" />
                  Add another repo
                </button>
              )}

              {showAddRepo && (
                <div className="mt-2 space-y-2 rounded-lg border border-border p-3 bg-muted/30">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-muted-foreground">
                      Select from GitHub
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAddRepo(false)}
                      className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                    >
                      Cancel
                    </button>
                  </div>

                  {/* Search */}
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={githubSearch}
                      onChange={(e) => setGithubSearch(e.target.value)}
                      placeholder="Search repositories..."
                      className="w-full rounded-md border border-input bg-background pl-8 pr-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-ring"
                      autoFocus
                    />
                  </div>

                  {/* Repo list */}
                  <div className="max-h-48 overflow-y-auto rounded-md border border-border divide-y divide-border">
                    {loadingGithubRepos ? (
                      <div className="flex items-center justify-center py-6">
                        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                      </div>
                    ) : addingRepo ? (
                      <div className="flex items-center gap-2 justify-center py-6 text-sm text-primary">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Cloning...
                      </div>
                    ) : filteredGithubRepos.length === 0 ? (
                      <div className="py-4 text-center text-xs text-muted-foreground">
                        {githubRepos.length === 0
                          ? "No repositories found"
                          : "No matches"}
                      </div>
                    ) : (
                      filteredGithubRepos.map((ghRepo) => {
                        const alreadyAdded = repos.some(
                          (r) =>
                            r.owner === ghRepo.owner &&
                            r.repoName === ghRepo.name
                        );
                        return (
                          <button
                            key={ghRepo.full_name}
                            onClick={() =>
                              !alreadyAdded && handleSelectGithubRepo(ghRepo)
                            }
                            disabled={alreadyAdded}
                            className={`flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors ${
                              alreadyAdded
                                ? "opacity-50 cursor-default"
                                : "hover:bg-accent"
                            }`}
                          >
                            {ghRepo.private ? (
                              <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium truncate">
                                {ghRepo.full_name}
                              </p>
                              {ghRepo.description && (
                                <p className="text-[11px] text-muted-foreground truncate">
                                  {ghRepo.description}
                                </p>
                              )}
                            </div>
                            {alreadyAdded && (
                              <span className="shrink-0 text-[10px] text-muted-foreground">
                                Added
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Agent name */}
        {!autoName && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-sm font-medium">Branch name</label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <span className="text-xs text-muted-foreground">Auto</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoName}
                  onClick={() => setAutoName(true)}
                  className="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors bg-muted-foreground/30"
                >
                  <span className="inline-block h-3 w-3 rounded-full bg-white transition-transform translate-x-0.5" />
                </button>
              </label>
            </div>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value.replace(/\s+/g, "-").toLowerCase())}
              placeholder={placeholderName}
              className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
        )}
        {autoName && (
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground italic">Branch name will be auto-generated</span>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <span className="text-xs text-muted-foreground">Auto</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoName}
                onClick={() => setAutoName(false)}
                className="relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors bg-primary"
              >
                <span className="inline-block h-3 w-3 rounded-full bg-white transition-transform translate-x-3.5" />
              </button>
            </label>
          </div>
        )}

        {/* Model selector */}
        {models.length > 1 && (
          <div ref={modelDropdownRef} className="relative">
            <label className="block text-sm font-medium mb-1.5">Model</label>
            <button
              type="button"
              onClick={() => { setModelDropdownOpen((v) => !v); setModelSearch(""); }}
              className="w-full flex items-center justify-between rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
            >
              <span className="flex items-center gap-1.5 truncate">
                {selectedModel ? shortModelName(selectedModel) : "Select model"}
                {selectedModel && isThinkingModel(selectedModel) && (
                  <Brain className="h-3.5 w-