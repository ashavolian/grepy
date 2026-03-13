"use client";

import { useState, useEffect, useMemo } from "react";
import { Search, Plus, Lock, Globe, Loader2 } from "lucide-react";

interface Repo {
  full_name: string;
  name: string;
  owner: string;
  description: string;
  default_branch: string;
  private: boolean;
  updated_at: string;
}

export function RepoStep({
  onComplete,
  onSkip,
}: {
  onComplete: () => void;
  onSkip: () => void;
}) {
  const [repos, setRepos] = useState<Repo[]>([]);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Repo | null>(null);
  const [loading, setLoading] = useState(true);
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPrivate, setNewPrivate] = useState(true);

  useEffect(() => {
    fetch("/api/setup/repos")
      .then((r) => r.json())
      .then((data) => {
        setRepos(data.repos || []);
        setLoading(false);
      })
      .catch(() => {
        setError("Failed to fetch repos. Is GitHub connected?");
        setLoading(false);
      });
  }, []);

  const filtered = useMemo(() => {
    if (!search.trim()) return repos;
    const q = search.toLowerCase();
    return repos.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) ||
        (r.description && r.description.toLowerCase().includes(q))
    );
  }, [repos, search]);

  async function handleSelect(repo: Repo) {
    setSelected(repo);
    setCloning(true);
    setError("");

    try {
      const res = await fetch("/api/setup/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "select",
          owner: repo.owner,
          repo: repo.name,
          default_branch: repo.default_branch,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to clone repository");
        setCloning(false);
        setSelected(null);
        return;
      }

      onComplete();
    } catch {
      setError("Something went wrong");
      setCloning(false);
      setSelected(null);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setCloning(true);
    setError("");

    try {
      const res = await fetch("/api/setup/repos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          name: newName.trim(),
          private: newPrivate,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to create repository");
        setCloning(false);
        return;
      }

      onComplete();
    } catch {
      setError("Something went wrong");
      setCloning(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">Select a repository</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Pick a repo for your agents to work in. It will be cloned locally.
        </p>
      </div>

      {error && (
        <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {cloning && (
        <div className="flex items-center gap-2 rounded-lg bg-primary/10 p-3 text-sm text-primary">
          <Loader2 className="h-4 w-4 animate-spin" />
          {selected
            ? `Cloning ${selected.full_name}...`
            : `Creating repository...`}
        </div>
      )}

      {!cloning && (
        <>
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search repositories..."
              className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          {/* Repo list */}
          <div className="max-h-64 overflow-y-auto rounded-lg border border-border divide-y divide-border">
            {loading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">
                {repos.length === 0
                  ? "No repositories found"
                  : "No matches"}
              </div>
            ) : (
              filtered.map((repo) => (
                <button
                  key={repo.full_name}
                  onClick={() => handleSelect(repo)}
                  className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-accent transition-colors"
                >
                  {repo.private ? (
                    <Lock className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <Globe className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">
                      {repo.full_name}
                    </p>
                    {repo.description && (
                      <p className="text-xs text-muted-foreground truncate mt-0.5">
                        {repo.description}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground font-mono">
                    {repo.default_branch}
                  </span>
                </button>
              ))
            )}
          </div>

          {/* Create new */}
          {!showCreate ? (
            <button
              onClick={() => setShowCreate(true)}
              className="w-full flex items-center justify-center gap-2 rounded-lg border border-dashed border-border py-2.5 text-sm text-muted-foreground hover:text-foreground hover:border-muted-foreground transition-colors"
            >
              <Plus className="h-4 w-4" />
              Create a new repository
            </button>
          ) : (
            <form
              onSubmit={handleCreate}
              className="rounded-lg border border-border p-3 space-y-3"
            >
              <div>
                <label className="block text-sm font-medium mb-1">
                  Repository name
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  required
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring font-mono"
                  placeholder="my-new-app"
                  autoFocus
                />
              </div>
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="radio"
                    checked={newPrivate}
                    onChange={() => setNewPrivate(true)}
                    className="accent-primary"
                  />
                  <Lock className="h-3.5 w-3.5" />
                  Private
                </label>
                <label className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="radio"
                    checked={!newPrivate}
                    onChange={() => setNewPrivate(false)}
                    className="accent-primary"
                  />
                  <Globe className="h-3.5 w-3.5" />
                  Public
                </label>
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={!newName.trim()}
                  className="flex-1 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
                >
                  Create & continue
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="flex justify-end">
            <button
              onClick={onSkip}
              className="text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              Skip for now
            </button>
          </div>
        </>
      )}
    </div>
  );
}
