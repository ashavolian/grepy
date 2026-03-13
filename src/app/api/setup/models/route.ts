import { NextResponse } from "next/server";
import { ANTHROPIC_STATIC_MODELS } from "@/lib/provider-models";
import { getSetting } from "@/lib/settings";

/**
 * GET: Return available models from all configured providers.
 * Falls back to static Anthropic models.
 */
export async function GET() {
  const providersRaw = await getSetting("ai.providers");
  const providers: Array<{ name: string; type: string; baseUrl?: string }> = providersRaw
    ? JSON.parse(providersRaw)
    : [{ name: "Anthropic", type: "anthropic" }];

  const models: Array<{ id: string; name: string; featured: boolean; provider: string }> = [];

  for (const p of providers) {
    if (p.type === "anthropic") {
      for (const m of ANTHROPIC_STATIC_MODELS) {
        models.push({
          id: `${p.name}::${m.id}`,
          name: m.name,
          featured: true,
          provider: p.name,
        });
      }
    } else if (p.baseUrl) {
      // OpenAI-compat: try to fetch model list
      const apiKey = (await getSetting(`ai.provider.${p.name}.apiKey`)) || "";
      try {
        const res = await fetch(`${p.baseUrl}/models`, {
          headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          const data = await res.json();
          for (const m of data.data || []) {
            const rawId = typeof m === "string" ? m : m.id;
            if (rawId) {
              models.push({
                id: `${p.name}::${rawId}`,
                name: rawId,
                featured: false,
                provider: p.name,
              });
            }
          }
        }
      } catch {
        // Non-critical — skip this provider's models
      }
    }
  }

  // Fallback: if nothing configured, return Anthropic static models
  if (models.length === 0) {
    for (const m of ANTHROPIC_STATIC_MODELS) {
      models.push({ id: `Anthropic::${m.id}`, name: m.name, featured: true, provider: "Anthropic" });
    }
  }

  return NextResponse.json({ models });
}

/**
 * POST: No-op (kept for API compatibility).
 */
export async function POST() {
  return GET();
}
