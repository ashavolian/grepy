export const SETTINGS_DEFAULTS = {
  defaultModel: "Anthropic::claude-sonnet-4-20250514",
  agents: {
    sortBy: "lastUsed",
    maxConcurrent: 5,
    limitStopBy: "pause",
  },
  review: {
    orchestratorModel: "",
    subagentModel: "",
    maxSubagents: 5,
  },
  subagents: {
    maxConcurrent: 3,
    model: "",
  },
  providers: [
    { name: "Anthropic", type: "anthropic" },
    { name: "OpenRouter", type: "openai-compat", baseUrl: "https://openrouter.ai/api/v1" },
  ],
};
