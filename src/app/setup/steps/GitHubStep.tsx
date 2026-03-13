"use client";

import { useState, useEffect } from "react";
import { Check, ChevronDown } from "lucide-react";
import { GitHubDeviceFlow } from "@/components/auth/GitHubDeviceFlow";

export function GitHubStep({
  onComplete,
  onSkip,
}: {
  onComplete: () => void;
  onSkip: () => void;
}) {
  const [status, setStatus] = useState<"loading" | "connected" | "disconnected">("loading");
  const [username, setUsername] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // Check if GitHub is already connected
    fetch("/api/setup/github/status")
      .then((r) => r.json())
      .then((data) => {
        if (data.connected) {
          setStatus("connected");
          setUsername(data.username || "");
          // Auto-advance after a brief moment so the user sees the confirmation
          setTimeout(onComplete, 1200);
        } else {
          setStatus("disconnected");
        }
      })
      .catch(() => setStatus("disconnected"));
  }, []);

  async function handlePATSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token.trim()) return;
    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/setup/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to save");
        setLoading(false);
        return;
      }

      onComplete();
    } catch {
      setError("Something went wrong");
      setLoading(false);
    }
  }

  if (status === "loading") {
    return (
      <div className="space-y-4">
        <h2 className="text-xl font-semibold">Connect GitHub</h2>
        <p className="text-sm text-muted-foreground">Checking connection...</p>
      </div>
    );
  }

  if (status === "connected") {
    return (
      <div className="space-y-4">
        <h2 className="text-xl font-semibold">Connect GitHub</h2>
        <div className="flex items-center gap-3 rounded-lg bg-primary/10 p-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/20">
            <Check className="h-5 w-5 text-primary" />
          </div>
          <div>
            <p className="text-sm font-medium text-primary">Connected</p>
            {username && (
              <p className="text-xs text-muted-foreground">@{username}</p>
            )}
          </div>
        </div>
        <p className="text-xs text-muted-foreground text-center">
          Continuing to next step...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">Connect GitHub</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Needed to list your repos, create PRs, and push branches.
        </p>
      </div>

      {error && (
        <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* GitHub Device Flow */}
      <GitHubDeviceFlow
        mode="connect"
        onSuccess={onComplete}
        buttonLabel="Connect GitHub"
      />

      {/* Advanced: PAT fallback */}
      <div>
        <button
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronDown
            className={`h-3 w-3 transition-transform ${
              showAdvanced ? "rotate-180" : ""
            }`}
          />
          Advanced: use a personal access token
        </button>

        {showAdvanced && (
          <form onSubmit={handlePATSubmit} className="mt-3 space-y-3">
            <div>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring font-mono"
                placeholder="ghp_xxxxxxxxxxxx"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Needs <code>repo</code> scope.{" "}
                <a
                  href="https://github.com/settings/tokens/new?scopes=repo"
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary hover:underline"
                >
                  Create one
                </a>
              </p>
            </div>
            <button
              type="submit"
              disabled={loading || !token.trim()}
              className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              {loading ? "Saving..." : "Save token"}
            </button>
          </form>
        )}
      </div>

      <div className="flex justify-end">
        <button
          onClick={onSkip}
          className="text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          Skip for now
        </button>
      </div>
    </div>
  );
}
