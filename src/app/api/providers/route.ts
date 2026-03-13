import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import { ANTHROPIC_STATIC_MODELS } from "@/lib/provider-models";

// In-memory cache per provider: { models: string[], fetchedAt: number }
const providerModelCache = new Map<string, { models: string[]; fetchedAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const providersRaw = await getSetting("ai.providers");
  const providers: Array<{ name: string; type: string; baseUrl?: string }> = providersRaw
    ? JSON.parse(providersRaw)
    : [{ name: "Anthropic", type: "anthropic" }];

  const results = await Promise.all(
    providers.map(async (p) => {
      const apiKey = (await getSetting(`ai.provider.${p.name}.apiKey`)) || "";

      if (p.type === "anthropic") {
        return {
          name: p.name,
          type: p.type,
          models: ANTHROPIC_STATIC_MODELS.map((m) => `${p.name}::${m.id}`),
        };
      }

      // openai-compat: fetch /models from provider
      if (!p.baseUrl) {
        return { name: p.name, type: p.type, models: [], error: "No baseUrl configured" };
      }

      // Check cache
      const cached = providerModelCache.get(p.name);
      if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
        return { name: p.name, type: p.type, models: cached.models };
      }

      try {
        const res = await fetch(`${p.baseUrl}/models`, {
          headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
          signal: AbortSignal.timeout(10000),
        });

        if (!res.ok) {
          return {
            name: p.name,
            type: p.type,
            models: [],
            error: `Provider returned ${res.status}`,
          };
        }

        const data = await res.json();
        const modelIds: string[] = (data.data || [])
          .map((m: any) => (typeof m === "string" ? m : m.id))
          .filter(Boolean)
          .map((id: string) => `${p.name}::${id}`);

        providerModelCache.set(p.name, { models: modelIds, fetchedAt: Date.now() });

        return { name: p.name, type: p.type, models: modelIds };
      } catch (err: any) {
        return {
          name: p.name,
          type: p.type,
          models: [],
          error: err.message || "Failed to fetch models",
        };
      }
    })
  );

  return NextResponse.json({ providers: results });
}
