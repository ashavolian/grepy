import { NextResponse } from "next/server";
import { setSetting } from "@/lib/settings";
import { BUILTIN_PROVIDERS } from "@/lib/provider-models";

export async function POST(req: Request) {
  try {
    const { apiKey, provider = "Anthropic" } = await req.json();

    // Find the matching built-in provider def (default to Anthropic)
    const providerDef =
      BUILTIN_PROVIDERS.find((p) => p.name === provider) || BUILTIN_PROVIDERS[0];

    if (apiKey) {
      await setSetting(`ai.provider.${providerDef.name}.apiKey`, apiKey, true);
    }

    // Persist the provider configuration
    await setSetting("ai.providers", JSON.stringify([providerDef]));

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Failed to save" },
      { status: 500 }
    );
  }
}
