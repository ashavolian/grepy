"use client";

import { useState, useEffect } from "react";
import { Plus, Trash2, Eye, EyeOff, Loader2, Check, X } from "lucide-react";

interface ProviderDef {
  name: string;
  type: "anthropic" | "openai-compat";
  baseUrl?: string;
}

const BUILTIN_PROVIDERS: (ProviderDef & { label: string; keyPlaceholder: string; keyHelp?: string })[] = [
  {
    name: "Anthropic",
    type: "anthropic",
    label: "Anthropic",
    keyPlaceholder: "sk-ant-...",
    keyHelp: "console.anthropic.com/settings/keys",
  },
  {
    name: "OpenRouter",
    type: "openai-compat",
    baseUrl: "https://openrouter.ai/api/v1",
    label: "OpenRouter",
    keyPlaceholder: "sk-or-...",
    keyHelp: "openrouter.ai/keys",
  },
  {
    name: "OpenAI",
    type: "openai-compat",
    baseUrl: "https://api.openai.com/v1",
    label: "OpenAI",
    keyPlaceholder: "sk-...",
    keyHelp: "platform.openai.com/api-keys",
  },
  {
    name: "Ollama",
    type: "openai-compat",
    baseUrl: "http://localhost:11434/v1",
    label: "Ollama (local)",
    keyPlaceholder: "ollama",
  },
];

interface ProviderRow extends ProviderDef {
  keySaved: boolean;
  keyInput: string;
  showKey: boolean;
  testing: boolean;
  testResult?: "ok" | "error";
  testError?: string;
}

interface ProviderSettingsProps {
  onChange?: () => void;
}

export function ProviderSettings({ onChange }: ProviderSettingsProps) {
  const [providers, setProviders] = useState<ProviderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [showAddDropdown, setShowAddDropdown] = useState(false);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        const ps: ProviderDef[] = data.providers || [{ name: "Anthropic", type: "anthropic" }];
        const keys: Record<string, boolean> = data.providerKeys || {};
        setProviders(
          ps.map((p) => ({
            ...p,
            keySaved: keys[p.name] || false,
            keyInput: "",
            showKey: false,
            testing: false,
          }))
        );
      })
      .catch(() => setError("Failed to load provider settings"))
      .finally(() => setLoading(false));
  }, []);

  function addProvider(preset: (typeof BUILTIN_PROVIDERS)[0]) {
    // Don't add duplicates
    if (providers.some((p) => p.name === preset.name)) return;
    setProviders((prev) => [
      ...prev,
      {
        name: preset.name,
        type: preset.type,
        baseUrl: preset.baseUrl,
        keySaved: false,
        keyInput: "",
        showKey: false,
        testing: false,
      },
    ]);
    setShowAddDropdown(false);
  }

  function removeProvider(name: string) {
    setProviders((prev) => prev.filter((p) => p.name !== name));
  }

  function updateKeyInput(name: string, value: string) {
    setProviders((prev) =>
      prev.map((p) => (p.name === name ? { ...p, keyInput: value } : p))
    );
  }

  function toggleShowKey(name: string) {
    setProviders((prev) =>
      prev.map((p) => (p.name === name ? { ...p, showKey: !p.showKey } : p))
    );
  }

  async function testProvider(providerRow: ProviderRow) {
    const key = providerRow.keyInput || "";
    if (!key && !providerRow.keySaved && providerRow.type !== "openai-compat") {
      setProviders((prev) =>
        prev.map((p) =>
          p.name === providerRow.name
            ? { ...p, testResult: "error", testError: "Enter an API key first" }
            : p
        )
      );
      return;
    }

    setProviders((prev) =>
      prev.map((p) =>
        p.name === providerRow.name
          ? { ...p, testing: true, testResult: undefined, testError: undefined }
          : p
      )
    );

    try {
      const res = await fetch("/api/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: providerRow.type,
          apiKey: key || undefined,
          baseUrl: providerRow.baseUrl,
          useSaved: !key && providerRow.keySaved,
        }),
      });
      const data = await res.json();
      setProviders((prev) =>
        prev.map((p) =>
          p.name === providerRow.name
            ? {
                ...p,
                testing: false,
                testResult: data.ok ? "ok" : "error",
                testError: data.error,
              }
            : p
        )
      );
    } catch {
      setProviders((prev) =>
        prev.map((p) =>
          p.name === providerRow.name
            ? { ...p, testing: false, testResult: "error", testError: "Request failed" }
            : p
        )
      );
    }
  }

  async function handleSave() {
    setSaving(true);
    setError("");
    setSaved(false);

    try {
      const providerDefs = providers.map(({ name, type, baseUrl }) => ({
        name,
        type,
        ...(baseUrl ? { baseUrl } : {}),
      }));

      const providerKeys: Record<string, string> = {};
      for (const p of providers) {
        if (p.keyInput) {
          providerKeys[p.name] = p.keyInput;
        }
      }

      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providers: providerDefs, providerKeys }),
      });

      if (!res.ok) {
        const d = await res.json();
        setError(d.error || "Failed to save");
        return;
      }

      // Clear key inputs and mark keys as saved
      setProviders((prev) =>
        prev.map((p) => ({
          ...p,
          keyInput: "",
          keySaved: p.keySaved || !!p.keyInput,
        }))
      );

      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      onChange?.();
    } catch {
      setError("Something went wrong");
    } finally {
      setSaving(false);
    }
  }

  const availableToAdd = BUILTIN_PROVIDERS.filter(
    (bp) => !providers.some((p) => p.name === bp.name)
  );

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-4 text-muted-foreground text-sm">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading providers...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Provider list */}
      <div className="space-y-3">
        {providers.map((p) => {
          const preset = BUILTIN_PROVIDERS.find((bp) => bp.name === p.name);
          return (
            <div
              key={p.name}
              className="rounded-lg border border-border p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-medium text-sm">{p.name}</span>
                  {p.baseUrl && (
                    <span className="ml-2 text-xs text-muted-foreground font-mono">
                      {p.baseUrl}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {p.testResult === "ok" && (
                    <span className="flex items-center gap-1 text-xs text-green-500">
                      <Check className="h-3 w-3" /> Connected
                    </span>
                  )}
                  {p.testResult === "error" && (
                    <span className="flex items-center gap-1 text-xs text-destructive">
                      <X className="h-3 w-3" /> {p.testError || "Error"}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => testProvider(p)}
                    disabled={p.testing}
                    className="text-xs text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
                  >
                    {p.testing ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      "Test"
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeProvider(p.name)}
                    className="text-muted-foreground hover:text-destructive transition-colors"
                    title="Remove provider"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* API Key input */}
              <div>
                <label className="block text-xs font-medium mb-1 text-muted-foreground">
                  API Key
                  {p.keySaved && !p.keyInput && (
                    <span className="ml-2 text-green-500 font-normal">(saved)</span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={p.showKey ? "text" : "password"}
                    value={p.keyInput}
                    onChange={(e) => updateKeyInput(p.name, e.target.value)}
                    placeholder={
                      p.keySaved
                        ? "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022  (leave blank to keep)"
                        : preset?.keyPlaceholder || "API key..."
                    }
                    className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring font-mono pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => toggleShowKey(p.name)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {p.showKey ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {preset?.keyHelp && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Get your key at{" "}
                    <a
                      href={`https://${preset.keyHelp}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary hover:underline"
                    >
                      {preset.keyHelp}
                    </a>
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add provider button */}
      {availableToAdd.length > 0 && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowAddDropdown((v) => !v)}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <Plus className="h-4 w-4" />
            Add provider
          </button>

          {showAddDropdown && (
            <div className="absolute left-0 top-full mt-1 z-10 min-w-48 rounded-lg border border-border bg-popover shadow-lg overflow-hidden">
              {availableToAdd.map((bp) => (
                <button
                  key={bp.name}
                  type="button"
                  onClick={() => addProvider(bp)}
                  className="w-full flex items-start gap-2 px-3 py-2 text-left text-sm hover:bg-accent transition-colors"
                >
                  <div>
                    <div className="font-medium">{bp.label}</div>
                    {bp.baseUrl && (
                      <div className="text-xs text-muted-foreground font-mono">
                        {bp.baseUrl}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Save button */}
      <div className="flex items-center gap-3 pt-2">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
        >
          {saving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : saved ? (
            <Check className="h-4 w-4" />
          ) : null}
          {saving ? "Saving..." : saved ? "Saved!" : "Save providers"}
        </button>
      </div>
    </div>
  );
}
