"use client";

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { X, Plus, ChevronDown, Search, Lock, Globe, Loader2, Check, Star, Brain, Paperclip, ImageIcon } from "lucide-react";
import { generateRandomBranchName } from "@/lib/branch-names";

const LAST_REPO_KEY = "grepy:lastRepoId";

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

      // Store any attached images in sessionStorage so ChatPanel can use them
      if (attachedImages.length > 0) {
        sessionStorage.setItem(
          `grepy:pendingImages:${agent.id}`,
          JSON.stringify(attachedImages.map(i => ({ data: i.data, media_type: i.mimeType })))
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
                  <Brain className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
                )}
              </span>
              <ChevronDown className="h-4 w-4 text-muted-foreground shrink-0" />
            </button>

            {modelDropdownOpen && (
              <div className="absolute left-0 right-0 top-full mt-1 rounded-lg border border-border bg-popover shadow-xl z-50 overflow-hidden">
                <div className="p-2 border-b border-border">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <input
                      ref={modelSearchRef}
                      type="text"
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="Search models..."
                      className="w-full rounded-md border border-input bg-background pl-8 pr-3 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring"
                      onKeyDown={(e) => {
                        if (e.key === "Escape") { setModelDropdownOpen(false); setModelSearch(""); }
                        if (e.key === "Enter" && filteredModels.length > 0) {
                          setSelectedModel(filteredModels[0]);
                          setModelDropdownOpen(false);
                          setModelSearch("");
                        }
                      }}
                    />
                  </div>
                </div>
                <div className="max-h-48 overflow-y-auto">
                  {filteredModels.length === 0 && (
                    <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                      No models match &quot;{modelSearch}&quot;
                    </div>
                  )}
                  {modelGroups.map((group) => (
                    <div key={group.provider || "__none"}>
                      {group.provider && (
                        <div className="px-3 py-1 bg-muted/30 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                          {group.provider}
                        </div>
                      )}
                      {group.models.map((m) => {
                        const isSelected = m === selectedModel;
                        const isDefault = m === defaultModel;
                        const isThinking = isThinkingModel(m);
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() => { setSelectedModel(m); setModelDropdownOpen(false); setModelSearch(""); }}
                            className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-accent ${
                              isSelected ? "bg-primary/8 text-primary" : "text-foreground"
                            }`}
                          >
                            <span className="w-4 shrink-0">
                              {isSelected && <Check className="h-3.5 w-3.5 text-primary" />}
                            </span>
                            <span className="flex-1 truncate font-mono flex items-center gap-1.5">
                              {shortModelName(m)}
                              {isThinking && <Brain className="h-3 w-3 shrink-0 text-zinc-400" strokeWidth={1.5} />}
                            </span>
                            {isDefault && (
                              <span className="shrink-0 flex items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                <Star className="h-2.5 w-2.5" />
                                default
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="block text-sm font-medium">Message</label>
            {/* Mobile-only paperclip button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="sm:hidden flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
              title="Attach image"
            >
              <Paperclip className="h-3.5 w-3.5" />
              Attach
            </button>
          </div>

          {/* Image preview strip */}
          {attachedImages.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2">
              {attachedImages.map((img) => (
                <div key={img.id} className="relative group">
                  <img
                    src={`data:${img.mimeType};base64,${img.data}`}
                    alt={img.name}
                    className="h-16 w-16 rounded-lg object-cover border border-zinc-700"
                  />
                  <button
                    type="button"
                    onClick={() => setAttachedImages((prev) => prev.filter((i) => i.id !== img.id))}
                    className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-zinc-800 border border-zinc-600 text-zinc-300 hover:text-white hover:bg-zinc-700 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div
            className={`relative rounded-lg border transition-colors ${isDragOver ? "border-primary/60 bg-primary/5" : "border-input"}`}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("Files")) {
                e.preventDefault();
                setIsDragOver(true);
              }
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              Array.from(e.dataTransfer.files).forEach(processImageFile);
            }}
          >
            <textarea
              ref={textareaRef}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="What do you want to build?"
              rows={3}
              className="w-full rounded-lg bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring resize-none"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleCreate();
                }
              }}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData.items);
                items.forEach((item) => {
                  if (item.kind === "file" && item.type.startsWith("image/")) {
                    const file = item.getAsFile();
                    if (file) processImageFile(file);
                  }
                });
              }}
            />
            {isDragOver && (
              <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-primary/10 border-2 border-primary/40 border-dashed pointer-events-none">
                <div className="flex items-center gap-2 text-primary text-sm font-medium">
                  <ImageIcon className="h-4 w-4" />
                  Drop image
                </div>
              </div>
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

        <button
          onClick={handleCreate}
          disabled={loading || !message.trim() || !repoId}
          className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
        >
          {loading ? "Creating..." : "Create agent"}
        </button>
      </div>
    </div>,
    document.body
  );
}
