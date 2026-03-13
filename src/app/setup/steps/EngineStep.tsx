"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";

const PROVIDERS = [
  {
    name: "Anthropic",
    label: "Anthropic",
    placeholder: "sk-ant-...",
    helpUrl: "https://console.anthropic.com/settings/keys",
    helpText: "console.anthropic.com",
    description: "Native support for Claude models with extended thinking",
  },
  {
    name: "OpenRouter",
    label: "OpenRouter",
    placeholder: "sk-or-...",
    helpUrl: "https://openrouter.ai/keys",
    helpText: "openrouter.ai/keys",
    description: "Access 200+ models from multiple providers via one API",
  },
  {
    name: "OpenAI",
    label: "OpenAI",
    placeholder: "sk-...",
    helpUrl: "https://platform.openai.com/api-keys",
    helpText: "platform.openai.com",
    description: "GPT-4o and other OpenAI models",
  },
  {
    name: "Ollama",
    label: "Ollama (local)",
    placeholder: "ollama",
    helpUrl: "",
    helpText: "",
    description: "Run models locally with Ollama (no API key needed)",
  },
];

export function EngineStep({
  onComplete,
  onSkip,
}: {
  onComplete: () => void;
  onSkip: () => void;
}) {
  const [selectedProvider, setSelectedProvider] = useState(PROVIDERS[0]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // Ollama doesn't need an API key
    if (selectedProvider.name !== "Ollama" && !apiKey.trim()) {
      setError("API key is required");
      return;
    }
    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/setup/engine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: selectedProvider.name,
          apiKey: apiKey.trim() || "ollama",
        }),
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
        <h2 className="text-xl font-semibold">AI Provider</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Choose your AI provider and enter your API key to power your agents.
        </p>
      </div>

      {error && (
        <div className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Provider selector */}
      <div>
        <label className="block text-sm font-medium mb-1.5">Provider</label>
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowDropdown((v) => !v)}
            className="w-full flex items-center justify-between rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring"
          >
            <span>{selectedProvider.label}</span>
            <ChevronDown className="h-4 w-4 text-muted-foreground" />
          </button>

          {showDropdown && (
            <div className="absolute left-0 right-0 top-full mt-1 z-10 rounded-lg border border-border bg-popover shadow-lg overflow-hidden">
              {PROVIDERS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    setSelectedProvider(p);
                    setShowDropdown(false);
                    setApiKey("");
                    setError("");
                  }}
                  className={`w-full flex items-start px-3 py-2 text-left text-sm hover:bg-accent transition-colors ${
                    p.name === selectedProvider.name ? "bg-primary/8" : ""
                  }`}
                >
                  <div>
                    <div className="font-medium">{p.label}</div>
                    <div className="text-xs text-muted-foreground">{p.description}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* API Key */}
      {selectedProvider.name !== "Ollama" && (
        <div>
          <label className="block text-sm font-medium mb-1.5">API Key</label>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring font-mono"
            placeholder={selectedProvider.placeholder}
            autoFocus
          />
          {selectedProvider.helpUrl && (
            <p className="mt-1 text-xs text-muted-foreground">
              Get your key at{" "}
              <a
                href={selectedProvider.helpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                {selectedProvider.helpText}
              </a>
            </p>
          )}
        </div>
      )}

      {selectedProvider.name === "Ollama" && (
        <div className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
          No API key needed. Make sure Ollama is running at{" "}
          <span className="font-mono">http://localhost:11434</span>.
        </div>
      )}

      <div className="flex gap-3">
        <button
          type="submit"
          disabled={loading}
          className="flex-1 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
        >
          {loading ? "Saving..." : "Continue"}
        </button>
        <button
          type="button"
          onClick={onSkip}
          className="rounded-lg border border-border px-4 py-2.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          Skip
        </button>
      </div>
    </form>
  );
}
