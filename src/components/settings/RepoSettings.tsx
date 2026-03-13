"use client";

import { useEffect, useState } from "react";
import {
  Trash2,
  FolderGit2,
  Loader2,
  Lock,
  Globe,
  AlertTriangle,
} from "lucide-react";

interface Repo {
  id: string;
  name: string;
  fullName: string;
  owner: string;
  repoName: string;
  localPath: string;
  baseBranch: string;
  _count?: { agents: number };
}

export function RepoSettings() {
  const [repos, setRepos] = useState<Repo[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchRepos();
  }, []);

  async function fetchRepos() {
    try {
      const res = await fetch("/api/repos");
      const data = await res.json();
      setRepos(data.repos || []);
    } catch {
      setError("Failed to load repositories");
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    setError("");

    try {
      const res = await fetch(`/api/repos?id=${id}`, { method: "DELETE" });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to delete");
        setDeletingId(null);
        setConfirmId(null);
        return;
      }

      setRepos((prev) => prev.filter((r) => r.id !== id));
      setConfirmId(null);
    } catch {
      setError("Failed to delete repo");
    } finally {
      setDeletingId(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {error && (
        <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {repos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-8 text-center text-sm text-muted-foreground">
          No repositories configured yet.
        </div>
      ) : (
        <div className="rounded-lg border border-border divide-y divide-border">
          {repos.map((repo) => (
            <div
              key={repo.id}
              className="flex items-center gap-3 px-4 py-3"
            >
              <FolderGit2 className="h-4 w-4 shrink-0 text-muted-foreground" />

              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">
                  {repo.repoName || repo.name}
                </p>
                <p className="text-xs text-muted-foreground truncate font-mono">
                  {repo.baseBranch}
                </p>
              </div>

              {confirmId === repo.id ? (
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs text-destructive">Delete?</span>
                  <button
                    onClick={() => handleDelete(repo.id)}
                    disabled={deletingId === repo.id}
                    className="rounded-md bg-destructive px-2.5 py-1 text-xs font-medium text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50 transition-colors"
                  >
                    {deletingId === repo.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      "Yes"
                    )}
                  </button>
                  <button
                    onClick={() => setConfirmId(null)}
                    className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    setConfirmId(repo.id);
                    setError("");
                  }}
                  className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                  title="Delete repo"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
