import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getSetting } from "@/lib/settings";
import {
  ANTHROPIC_STATIC_MODELS,
  DEFAULT_MODEL,
} from "@/lib/provider-models";

export async function GET(_req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const defaultModel =
    (await getSetting("ai.defaultModel")) || DEFAULT_MODEL;

  const modelsRaw = await getSetting("ai.models");
  const savedModels: string[] = modelsRaw ? JSON.parse(modelsRaw) : [];

  // If no models saved yet, return defaults from all configured providers
  if (savedModels.length === 0) {
    const providersRaw = await getSetting("ai.providers");
    const providers: Array<{ name: string; type: string; baseUrl?: string }> = providersRaw
      ? JSON.parse(providersRaw)
      : [{ name: "Anthropic", type: "anthropic" }];

    const defaultModels = providers.flatMap((p) => {
      if (p.type === "anthropic") {
        return ANTHROPIC_STATIC_MODELS.map((m) => `${p.name}::${m.id}`);
      }
      return [];
    });

    return NextResponse.json({
      models: defaultModels,
      defaultModel,
    });
  }

  return NextResponse.json({ models: savedModels, defaultModel });
}
