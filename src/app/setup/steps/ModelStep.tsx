"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { Search, Loader2, Check, Star, Brain } from "lucide-react";

interface ModelInfo {
  id: string;
  name?: string;
  featured?: boolean;
  provider?: string;
}

function shortName(id: string) {
  return id.replace(/-\d{8}$/, "");
}

function isThinkingModel(id: string) {
  return id.includes("opus") || id.includes("sonnet-4") || id.includes("haiku-4");
}

export function ModelStep({
  onComplete,
  onSkip,
}: {
  onComplete: () => void;
  onSkip: () => void;
}) {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [enabledModels, setEnabledModels] = useState<Set<string>>(new Set());
  const [defaultModel, setDefaultModel] = useState<string>("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    async function fetchModels() {
      setLoading(true);
      setError("");
      try {
        const res = await fetch("/api/setup/models");
        if (!res.ok) {
          const data = await res.json();
          setError(data.error || "Failed to fetch models");
          setLoading(false);
          return;
        }
        const data = await res.json();
        const fetched: ModelInfo[] = data.models || [];
        setModels(fetched);

        // Enable all by default
        setEnabledModels(new Set(fetched.map((m: ModelInfo) => m.id)));
        // First model as default
        setDefaultModel(fetched[0]?.id || "");
      } catch {
        setError("Failed to load models.");
      } finally {
        setLoading(false);
      }
    }
    fetchModels();
  }, []);

  useEffect(() => {
    if (!loading && searchRef.current) {
      searchRef.current.focus();
    }
  }, [loading]);

  const filteredModels = useMemo(() => {
    let list = models;
    if (search.trim()) {
      const q = search.toLowerCase();
      list = models.filter(
        (m) =>
          m.id.toLowerCase().includes(q) ||
          (m.name && m.name.toLowerCase().includes(q))
      );
    }
    return [...list].sort((a, b) => {
      const aEnabled = enabledModels.has(a.id);
      const bEnabled = enabledModels.has(b.id);
      if (aEnabled !== bEnabled) return aEnabled ? -1 : 1;
      const aDefault = a.id === defaultModel;
      const bDefault = b.id === defaultModel;
      if (aDefault !== bDefault) return aDefault ? -1 : 1;
      return 0;
    });
  }, [models, search, enabledModels, defaultModel]);

  function toggleModel(id: string) {
    setEnabledModels((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        if (id === defaultModel) {
          const stillEnabled = models.find((m) => next.has(m.id));
          setDefaultModel(stillEnabled?.id || "");
        }
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function setAsDefault(id: string) {
    setDefaultModel(id);
    setEnabledModels((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }

  async function handleSave() {
    if (enabledModels.size === 0) {
      setError("Enable at least one model");
      return;
    }
    if (!defaultModel) {
      setError("Select a default model");
      return;
    }

    setSaving(true);
    setError("");

    try {
      const enabled = models
        .filter((m) => enabledModels.has(m.id))
        .map((m) => m.id);

      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          models: enabled,
          defaultModel,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to save");
        setSaving(false);
        return;
      }

      setSaving(false);
      onComplete();
    } catch {
      setError("Failed to save model configuration");
      setSaving(false);
    }
  }

  const enabledCount = enabledModels.size;
  const totalCount = models.length;

  if (loading) {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold">Select your models</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Loading available Claude models...
          </p>
        </div>
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
          <span className="ml-2 text-muted-foreground text-sm">
            Loading models...
          </span>
        </div>
      </div>
    );
  }

  if (error && models.length === 0) {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold">Select your models</h2>
        </div>
        <div className="rounded-lg bg-destructive/10 p-4 text-sm text-destructive">
          {error}
        </div>
        <div className="flex gap-3">
          <button
            onClick={() => window.location.reload()}
            className="flex-1 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            Retry
          </button>
          <button
            onClick={onSkip}
            className="rounded-lg border border-border px-4 py-2.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            Skip
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-semibold">Select your models</h2>
        <p className="text-sm text-muted-foreground mt-1">
          {totalCount} Claude models available. Toggle off any you don&apos;t want and pick
          a default.
        </p>
      </div>

      {error && (
        <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="space-y-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            ref={searchRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search models..."
            className="w-full rounded-lg border border-input bg-background pl-9 pr-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {enabledCount} of {totalCount} enabled
          </span>
        </div>
      </div>

      <div className="max-h-72 overflow-y-auto rounded-lg border border-border divide-y divide-border">
        {filteredModels.length === 0 && (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            No models match &quot;{search}&quot;
          </div>
        )}
        {filteredModels.map((model) => {
          const isEnabled = enabledModels.has(model.id);
          const isDefault = model.id === defaultModel;

          return (
            <div
              key={model.id}
              className={`flex items-center gap-3 px-3 py-2 transition-colors ${
                isDefault
                  ? "bg-primary/8"
                  : isEnabled
                  ? "bg-transparent"
                  : "bg-transparent opacity-50"
              }`}
            >
              <button
                type="button"
                onClick={() => toggleModel(model.id)}
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                  isEnabled
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-input bg-background"
                }`}
              >
                {isEnabled && <Check className="h-3 w-3" />}
              </button>

              <button
                type="button"
                onClick={() => toggleModel(model.id)}
                className="flex-1 text-left min-w-0"
              >
                <span
                  className={`text-sm truncate flex items-center gap-1.5 ${
                    isDefault ? "text-primary font-medium" : "text-foreground"
                  }`}
                >
                  {model.name || shortName(model.id)}
                  {isThinkingModel(model.id) && (
                    <Brain className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                  )}
                </span>
                <span className="text-[10px] text-muted-foreground truncate block font-mono">
                  {model.id}
                </span>
              </button>

              {isDefault ? (
                <span className="shrink-0 rounded-full bg-primary/20 px-2 py-0.5 text-xs font-medium text-primary">
                  Default
                </span>
              ) : isEnabled ? (
                <button
                  type="button"
                  onClick={() => setAsDefault(model.id)}
                  className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors"
                >
                  Set default
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      {defaultModel && (
        <div className="rounded-lg bg-primary/5 border border-primary/20 px-3 py-2 flex items-center gap-2">
          <Star className="h-4 w-4 text-primary shrink-0" />
          <span className="text-xs text-muted-foreground">
            Default model:{" "}
            <span className="text-primary font-medium">{shortName(defaultModel)}</span>
          </span>
        </div>
      )}

      <div className="rounded-lg bg-muted/50 border border-border px-3 py-2.5 text-xs text-muted-foreground">
        You can assign specific models to automated actions (commit, PR
        creation, conflict resolution) in{" "}
        <span className="font-medium text-foreground">
          Settings → Action behavior
        </span>{" "}
        after setup.
      </div>

      <div className="flex gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || enabledModels.size === 0}
          className="flex-1 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
        >
          {saving ? "Saving..." : "Continue"}
        </button>
        <button
          type="button"
          onClick={onSkip}
          className="rounded-lg border border-border px-4 py-2.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          Skip
        </button>
      </div>
    </div>
  );
}
