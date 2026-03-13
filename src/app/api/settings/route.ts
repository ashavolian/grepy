import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getSetting, setSetting, deleteSetting } from "@/lib/settings";
import { ACTION_IDS } from "@/lib/action-models";
import { SETTINGS_DEFAULTS } from "@/lib/settings-defaults";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    // Legacy single Anthropic key check
    const anthropicKey = await getSetting("ai.provider.Anthropic.apiKey");
    const defaultModel = (await getSetting("ai.defaultModel")) || SETTINGS_DEFAULTS.defaultModel;

    const modelsRaw = await getSetting("ai.models");
    let models: string[] = [];
    try { models = modelsRaw ? JSON.parse(modelsRaw) : []; } catch { /* use default */ }
    if (!Array.isArray(models)) models = [];

    // Agent management settings
    const agentsSortBy = (await getSetting("agents.sortBy")) || SETTINGS_DEFAULTS.agents.sortBy;
    const agentsMaxConcurrent = parseInt((await getSetting("agents.maxConcurrent")) || String(SETTINGS_DEFAULTS.agents.maxConcurrent), 10);
    const agentsLimitStopBy = (await getSetting("agents.limitStopBy")) || SETTINGS_DEFAULTS.agents.limitStopBy;

    // Action behavior models
    const actionModelsRaw = await getSetting("actions.models");
    let actionModels: Record<string, string> = {};
    try { actionModels = actionModelsRaw ? JSON.parse(actionModelsRaw) : {}; } catch { /* use default */ }
    if (typeof actionModels !== "object" || actionModels === null || Array.isArray(actionModels)) actionModels = {};

    // Per-action custom prompts
    const actionPrompts: Record<string, string> = {};
    for (const actionId of ACTION_IDS) {
      const prompt = await getSetting(`actions.${actionId}.prompt`);
      if (prompt) actionPrompts[actionId] = prompt;
    }

    // Review settings
    const reviewOrchestratorModel = (await getSetting("review.orchestratorModel")) || SETTINGS_DEFAULTS.review.orchestratorModel;
    const reviewSubagentModel = (await getSetting("review.subagentModel")) || SETTINGS_DEFAULTS.review.subagentModel;
    const reviewMaxSubagents = parseInt((await getSetting("review.maxSubagents")) || String(SETTINGS_DEFAULTS.review.maxSubagents), 10);

    // Subagent settings
    const subagentsMaxConcurrent = parseInt((await getSetting("subagents.maxConcurrent")) || String(SETTINGS_DEFAULTS.subagents.maxConcurrent), 10);
    const subagentsEnabled = (await getSetting("subagents.enabled")) !== "false";
    const subagentsTaskEnabled = (await getSetting("subagents.taskEnabled")) !== "false";
    const subagentsExplorerEnabled = (await getSetting("subagents.explorerEnabled")) !== "false";
    const subagentsModel = (await getSetting("subagents.model")) || SETTINGS_DEFAULTS.subagents.model;

    // Providers
    const providersRaw = await getSetting("ai.providers");
    let providers: Array<{ name: string; type: string; baseUrl?: string }> = [...SETTINGS_DEFAULTS.providers];
    try { providers = providersRaw ? JSON.parse(providersRaw) : providers; } catch { /* use default */ }
    if (!Array.isArray(providers)) providers = [...SETTINGS_DEFAULTS.providers];

    // Build providerKeys map (key → true/false indicating if set)
    const providerKeys: Record<string, boolean> = {};
    for (const p of providers) {
      const key = await getSetting(`ai.provider.${p.name}.apiKey`);
      providerKeys[p.name] = !!key;
    }

    return NextResponse.json({
      apiKeySet: !!anthropicKey,
      models,
      defaultModel,
      agentsSortBy,
      agentsMaxConcurrent,
      agentsLimitStopBy,
      actionModels,
      actionPrompts,
      providers,
      providerKeys,
      reviewOrchestratorModel,
      reviewSubagentModel,
      reviewMaxSubagents,
      subagentsMaxConcurrent,
      subagentsEnabled,
      subagentsTaskEnabled,
      subagentsExplorerEnabled,
      subagentsModel,
    });
  } catch (err: unknown) {
    console.error("[settings] GET failed:", err);
    return NextResponse.json(
      { error: "Failed to load settings" },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 }
    );
  }

  try {

    // Legacy: save Anthropic API key directly
    if (body.apiKey !== undefined) {
      if (body.apiKey) {
        await setSetting("ai.provider.Anthropic.apiKey", body.apiKey as string, true);
        // Also persist Anthropic as a provider if not already saved
        const providersRaw = await getSetting("ai.providers");
        if (!providersRaw) {
          await setSetting(
            "ai.providers",
            JSON.stringify([...SETTINGS_DEFAULTS.providers])
          );
        }
      }
    }

    // New: save providers array
    if (body.providers !== undefined) {
      await setSetting("ai.providers", JSON.stringify(body.providers));
    }

    // New: save per-provider API keys
    if (body.providerKeys && typeof body.providerKeys === "object") {
      for (const [name, key] of Object.entries(body.providerKeys)) {
        if (key && typeof key === "string") {
          await setSetting(`ai.provider.${name}.apiKey`, key, true);
        }
      }
    }

    if (body.models !== undefined) {
      await setSetting("ai.models", JSON.stringify(body.models));
    }
    if (body.defaultModel !== undefined) {
      await setSetting("ai.defaultModel", body.defaultModel as string);
    }

    // Agent management settings
    if (body.agentsSortBy !== undefined) {
      await setSetting("agents.sortBy", body.agentsSortBy as string);
    }
    if (body.agentsMaxConcurrent !== undefined) {
      await setSetting("agents.maxConcurrent", String(body.agentsMaxConcurrent));
    }
    if (body.agentsLimitStopBy !== undefined) {
      await setSetting("agents.limitStopBy", body.agentsLimitStopBy as string);
    }

    // Action behavior models
    if (body.actionModels !== undefined) {
      await setSetting("actions.models", JSON.stringify(body.actionModels));
    }

    // Per-action custom prompts
    if (body.actionPrompts && typeof body.actionPrompts === "object") {
      for (const [actionId, prompt] of Object.entries(body.actionPrompts)) {
        if (typeof prompt === "string") {
          if (prompt.trim() === "") {
            await deleteSetting(`actions.${actionId}.prompt`);
          } else {
            await setSetting(`actions.${actionId}.prompt`, prompt as string);
          }
        }
      }
    }

    // Review settings
    if (body.reviewOrchestratorModel !== undefined) {
      await setSetting("review.orchestratorModel", body.reviewOrchestratorModel as string);
    }
    if (body.reviewSubagentModel !== undefined) {
      await setSetting("review.subagentModel", body.reviewSubagentModel as string);
    }
    if (body.reviewMaxSubagents !== undefined) {
      await setSetting("review.maxSubagents", String(body.reviewMaxSubagents));
    }

    // Subagent settings
    if (body.subagentsMaxConcurrent !== undefined) {
      await setSetting("subagents.maxConcurrent", String(body.subagentsMaxConcurrent));
    }
    if (body.subagentsEnabled !== undefined) {
      await setSetting("subagents.enabled", body.subagentsEnabled ? "true" : "false");
    }
    if (body.subagentsTaskEnabled !== undefined) {
      await setSetting("subagents.taskEnabled", body.subagentsTaskEnabled ? "true" : "false");
    }
    if (body.subagentsExplorerEnabled !== undefined) {
      await setSetting("subagents.explorerEnabled", body.subagentsExplorerEnabled ? "true" : "false");
    }
    if (body.subagentsModel !== undefined) {
      await setSetting("subagents.model", body.subagentsModel as string);
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("[settings] PUT failed:", err);
    return NextResponse.json(
      { error: "Failed to save settings" },
      { status: 500 }
    );
  }
}