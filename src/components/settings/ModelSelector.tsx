"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import {
  Search,
  Loader2,
  Check,
  Star,
  RefreshCw,
  Brain,
} from "lucide-react";

interface ModelInfo {
  id: string;
  name?: string;
  provider?: string;
}

function shortName(id: string) {
  // Handle compound IDs like "Anthropic::claude-sonnet-4-20250514"
  const idx = id.indexOf("::");
  if (idx > 0) {
    const rawId = id.slice(idx + 2).replace(/-\d{8}$/, "");
    return rawId;
  }
  return id.replace(/-\d{8}$/, "");
}

function isThinkingModel(id: string) {
  // Only Anthropic models support extended thinking
  if (!id.startsWith("Anthropic::") && id.includes("::")) return false;
  const rawId = id.includes("::") ? id.slice(id.indexOf("::") + 2) : id;
  return rawId.includes("opus") || rawId.includes("sonnet-4") || rawId.includes("haiku-4");
}

interface ModelSelectorProps {
  providers?: unknown; // kept for API compat, unused
  initialModels: string[];
  initialDefaultModel: string;
  onModelsChange: (models: string[], defaultModel: string) => void;
  fetchFromSaved?: boolean;
}

export function ModelSelector({
  initialModels,
  initialDefaultModel,
  onModelsChange,
  fetchFromSaved = false,
}: ModelSelectorProps) {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [enabledModels, setEnabledModels] = useState<Set<string>>(
    new Set(initialModels ?? [])
  );
  const [defaultModel, setDefaultModel] = useState(
    initialDefaultModel || (initialModels ?? [])[0] || ""
  );
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  async function doFetchModels(forceRefresh = false) {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError("");
    try {
      const res = await fetch("/api/setup/models");
      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to fetch models");
        return;
      }
      const data = await res.json();
      const fetched: ModelInfo[] = data.models || [];
      setModels(fetched);

      // Initialize enabled set from initialModels or all fetched
      if (initialModels?.length > 0) {
        setEnabledModels(new Set(initialModels));
      } else {
        setEnabledModels(new Set(fetched.map((m) => m.id)));
      }

      setDefaultModel(
        initialDefaultModel && initialModels?.includes(initialDefaultModel)
          ? initialDefaultModel
          : fetched[0]?.id || ""
      );
    } catch {
      setError("Failed to connect. Check your configuration.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    doFetchModels();
  }, [fetchFromSaved]);

  useEffect(() => {
    const enabled = models
      .filter((m) => enabledModels.has(m.id))
      .map((m) => m.id);
    onModelsChange(enabled, defaultModel);
  }, [enabledModels, defaultModel, models, onModelsChange]);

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

  function toggleAll(enable: boolean) {
    if (enable) {
      setEnabledModels(new Set(models.map((m) => m.id)));
    } else {
      setEnabledModels(new Set(defaultModel ? [defaultModel] : []));
    }
  }

  const enabledCount = enabledModels.size;
  const totalCount = models.length;

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-muted-foreground text-sm">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading Claude models...
      </div>
    );
  }

  if (error && models.length === 0) {
    return (
      <div className="rounded-lg border border-border bg-muted/50 p-4 text-sm text-muted-foreground">
        Set up a provider above to view available models.
      </div>
    );
  }

  if (models.length === 0) {
    return (
      <p className="text-sm text-muted-foreground py-4">
        No models found.
      </p>
    );
  }

  return (
    <div className="space-y-3">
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
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {enabledCount} of {totalCount} enabled
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => doFetchModels(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1 hover:text-foreground transition-colors disabled:opacity-50"
              title="Refresh models"
            >
              <RefreshCw
                className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`}
              />
              Refresh
            </button>
            <span>·</span>
            <button
              type="button"
              onClick={() => toggleAll(true)}
              className="hover:text-foreground transition-colors"
            >
              Enable all
            </button>
            <span>·</span>
            <button
              type="button"
              onClick={() => toggleAll(false)}
              className="hover:text-foreground transition-colors"
            >
              Disable all
            </button>
          </div>
        </div>
      </div>

      <div className="max-h-72 overflow-y-auto rounded-lg border border-border divide-y divide-border">
        {filteredModels.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground">
            No models match &quot;{search}&quot;
          </div>
        ) : (
          filteredModels.map((model) => {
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
                      isDefault
                        ? "text-primary font-medium"
                        : "text-foreground"
                    }`}
                  >
                    {model.name || shortName(model.id)}
                    {isThinkingModel(model.id) && (
                      <Brain
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                        strokeWidth={1.5}
                      />
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground truncate block font-mono">
                    {model.provider ? `${model.provider} / ` : ""}{shortName(model.id)}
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
          })
        )}
      </div>

      {defaultModel && (
        <div className="rounded-lg bg-primary/5 border border-primary/20 px-3 py-2 flex items-center gap-2">
          <Star className="h-4 w-4 text-primary shrink-0" />
          <span className="text-xs text-muted-foreground">
            Default model:{" "}
            <span className="text-primary font-medium">
              {shortName(defaultModel)}
            </span>
          </span>
        </div>
      )}
    </div>
  );
}
