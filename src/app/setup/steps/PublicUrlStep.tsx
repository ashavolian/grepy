"use client";

import { useState } from "react";

export function PublicUrlStep({
  onComplete,
  onSkip,
}: {
  onComplete: () => void;
  onSkip: () => void;
}) {
  const [mode, setMode] = useState<"domain" | "skip">("skip");
  const [domain, setDomain] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "skip") {
      onSkip();
      return;
    }

    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/setup/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, domain }),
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

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">Public URL</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Make Grepy accessible from anywhere. You can change this later.
        </p>
      </div>

      {error && (
        <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="space-y-2">
        {[
          { id: "domain" as const, label: "Custom domain", desc: "Use your own domain with Caddy" },
          { id: "skip" as const, label: "Local only", desc: "Access only from this machine" },
        ].map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setMode(opt.id)}
            className={`block w-full rounded-xl border-2 p-3 text-left transition-colors ${
              mode === opt.id
                ? "border-primary bg-primary/5"
                : "border-border hover:border-muted-foreground"
            }`}
          >
            <p className="font-medium text-sm">{opt.label}</p>
            <p className="text-xs text-muted-foreground">{opt.desc}</p>
          </button>
        ))}
      </div>

      <button
        type="submit"
        disabled={loading}
        className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
      >
        {loading ? "Saving..." : mode === "skip" ? "Finish setup" : "Save & finish"}
      </button>
    </form>
  );
}
