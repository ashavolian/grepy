// ---------------------------------------------------------------------------
// Multi-provider model definitions
// ---------------------------------------------------------------------------

export interface ProviderDef {
  name: string;
  type: "anthropic" | "openai-compat";
  baseUrl?: string; // required for openai-compat
}

// Built-in provider presets (shown in "Add provider" dropdown)
export const BUILTIN_PROVIDERS: ProviderDef[] = [
  { name: "Anthropic", type: "anthropic" },
  {
    name: "OpenRouter",
    type: "openai-compat",
    baseUrl: "https://openrouter.ai/api/v1",
  },
  {
    name: "OpenAI",
    type: "openai-compat",
    baseUrl: "https://api.openai.com/v1",
  },
  {
    name: "Ollama",
    type: "openai-compat",
    baseUrl: "http://localhost:11434/v1",
  },
];

// Static Anthropic models (fallback when API key not yet set)
export const ANTHROPIC_STATIC_MODELS = [
  { id: "claude-opus-4-20250514", name: "Claude Opus 4" },
  { id: "claude-sonnet-4-20250514", name: "Claude Sonnet 4" },
  { id: "claude-haiku-4-20250514", name: "Claude Haiku 4" },
  { id: "claude-3-5-haiku-20241022", name: "Claude 3.5 Haiku" },
];

// Legacy export alias so old imports still compile
export const ANTHROPIC_MODELS = ANTHROPIC_STATIC_MODELS.map((m) => ({
  ...m,
  supportsThinking: m.id.includes("claude-opus-4") || m.id.includes("claude-sonnet-4") || m.id.includes("claude-haiku-4"),
}));

export const DEFAULT_MODEL = "Anthropic::claude-sonnet-4-20250514";

/**
 * Parse a compound model ID into provider name and raw model ID.
 * "Anthropic::claude-sonnet-4-20250514" → { providerName: "Anthropic", modelId: "claude-sonnet-4-20250514" }
 * Bare IDs are treated as Anthropic models (legacy compat).
 */
export function parseModelId(compound: string): {
  providerName: string;
  modelId: string;
} {
  const idx = compound.indexOf("::");
  if (idx > 0) {
    return {
      providerName: compound.slice(0, idx),
      modelId: compound.slice(idx + 2),
    };
  }
  // Legacy bare ID — treat as Anthropic
  return { providerName: "Anthropic", modelId: compound };
}

/**
 * Format a compound model ID from provider name and raw model ID.
 */
export function formatModelId(providerName: string, modelId: string): string {
  return `${providerName}::${modelId}`;
}
