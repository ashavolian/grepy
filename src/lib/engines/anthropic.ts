src/lib/engines/anthropic.ts
```typescript
import { EventEmitter } from "events";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type {
  CodingEngine,
  EngineProcess,
  EngineId,
  SpawnOpts,
} from "./types";
import { TOOL_DEFINITIONS, executeTool } from "../tools";
import type { ToolDefinition, ToolContext } from "../tools";
import type { ProviderDef } from "../provider-models";
import { MCPManager, type MCPServerDef } from "../mcp-client";

// ---------------------------------------------------------------------------
// Plan mode config
// ---------------------------------------------------------------------------
const READ_ONLY_TOOLS = new Set([
  "read_file",
  "list_directory",
  "search_files",
  "glob_files",
  "github_get_pr",
  "github_get_pr_comments",
  "github_get_pr_reviews",
  "github_get_pr_review_comments",
  "github_get_pr_files",
  "github_get_pr_checks",
  // Subagent tools available in plan mode (explorers are read-only)
  "spawn_explorer",
]);

// Tools that only subagent-capable (top-level) agents can use
const SUBAGENT_TOOLS = new Set([
  "spawn_subagent",
  "spawn_explorer",
]);

const PLAN_MODE_SUFFIX =
  "\n\nIMPORTANT: You are in PLAN mode. Do NOT create, edit, or delete any files. Only read and discuss. Outline your approach clearly before any code is written.";

// ---------------------------------------------------------------------------
// Image upload constraints
// ---------------------------------------------------------------------------
const MAX_IMAGES_PER_MESSAGE = 5;
const MAX_IMAGE_BYTES = 5 * 1_024 * 1_024; // 5 MB (decoded)

/**
 * Validate image count and approximate decoded size before they are embedded
 * in the conversation history.  Throws an Error if any constraint is violated
 * so the caller can reject the request before any data is stored or forwarded.
 */
function validateImages(images: Array<{ data: string; media_type: string }>): void {
  if (images.length > MAX_IMAGES_PER_MESSAGE) {
    throw new Error(
      `Too many images: ${images.length} supplied, maximum is ${MAX_IMAGES_PER_MESSAGE} per message.`
    );
  }
  for (let i = 0; i < images.length; i++) {
    // A base64 string of length N encodes approximately (N * 3/4) bytes.
    const approxBytes = Math.ceil((images[i].data.length * 3) / 4);
    if (approxBytes > MAX_IMAGE_BYTES) {
      const mb = (approxBytes / (1_024 * 1_024)).toFixed(1);
      throw new Error(
        `Image ${i + 1} is too large (~${mb} MB); maximum is ${
          MAX_IMAGE_BYTES / (1_024 * 1_024)
        } MB per image.`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// OpenRouter generation cost lookup
// ---------------------------------------------------------------------------
// Cache of model ID → pricing fetched from OpenRouter at runtime
const openRouterPricingCache = new Map<string, { prompt: number; completion: number }>();
// Pending fetches so we don't duplicate requests
const openRouterPricingPending = new Map<string, Promise<{ prompt: number; completion: number } | null>>();

/**
 * Fetch real pricing from OpenRouter's model endpoint.
 * Returns per-token pricing (not per-million).
 */
async function fetchOpenRouterPricing(
  modelId: string,
): Promise<{ prompt: number; completion: number } | null> {
  const cached = openRouterPricingCache.get(modelId);
  if (cached) return cached;

  // Avoid duplicate fetches
  const pending = openRouterPricingPending.get(modelId);
  if (pending) return pending;

  const promise = (async () => {
    try {
      const res = await fetch(`https://openrouter.ai/api/v1/models`);
      if (!res.ok) return null;
      const data = await res.json();
      // Cache ALL models from the response while we have it
      for (const m of data.data || []) {
        if (m.pricing?.prompt && m.pricing?.completion) {
          const p = {
            prompt: parseFloat(m.pricing.prompt),
            completion: parseFloat(m.pricing.completion),
          };
          openRouterPricingCache.set(m.id, p);
        }
      }
      return openRouterPricingCache.get(modelId) || null;
    } catch {
      return null;
    } finally {
      openRouterPricingPending.delete(modelId);
    }
  })();

  openRouterPricingPending.set(modelId, promise);
  return promise;
}

/**
 * Fetch actual cost for a completed OpenRouter generation.
 * Uses the /api/v1/generation endpoint with the generation ID.
 * Retries once after a short delay since stats may not be immediately available.
 */
async function fetchOpenRouterGenerationCost(
  generationId: string,
  apiKey: string,
): Promise<number | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 500));
      const res = await fetch(
        `https://openrouter.ai/api/v1/generation?id=${encodeURIComponent(generationId)}`,
        { headers: { Authorization: `Bearer ${apiKey}` } },
      );
      if (!res.ok) continue;
      const data = await res.json();
      const cost = data.data?.total_cost;
      if (typeof cost === "number") return cost