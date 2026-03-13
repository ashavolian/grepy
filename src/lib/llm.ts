import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { parseModelId } from "./provider-models";
import { getSetting } from "./settings";

interface CallModelParams {
  model: string; // compound "Provider::model-id"
  system?: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  maxTokens?: number;
  /** Control reasoning for OpenRouter reasoning models. Set to "none" to disable. */
  reasoningEffort?: "none" | "low" | "medium" | "high";
}

/**
 * Make a streaming LLM call. Returns an async iterable of text chunks.
 */
export async function* callModelStream(params: CallModelParams): AsyncGenerator<string> {
  const { model, system, messages, maxTokens = 4096, reasoningEffort } = params;
  const { providerName, modelId } = parseModelId(model);

  const [apiKey, providersRaw] = await Promise.all([
    getSetting(`ai.provider.${providerName}.apiKey`),
    getSetting("ai.providers"),
  ]);
  if (!apiKey) {
    throw new Error(`No API key configured for provider "${providerName}"`);
  }

  let providers: Array<{ name: string; type: string; baseUrl?: string }>;
  try {
    providers = providersRaw ? JSON.parse(providersRaw) : [{ name: "Anthropic", type: "anthropic" }];
  } catch {
    providers = [{ name: "Anthropic", type: "anthropic" }];
  }
  const providerDef = providers.find((p) => p.name === providerName) || providers[0];

  if (providerDef.type === "anthropic") {
    const client = new Anthropic({ apiKey });
    const stream = client.messages.stream({
      model: modelId,
      max_tokens: maxTokens,
      ...(system ? { system } : {}),
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    });

    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        yield event.delta.text;
      }
    }
  } else {
    const client = new OpenAI({ apiKey, baseURL: providerDef.baseUrl });

    const openaiMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
    if (system) {
      openaiMessages.push({ role: "system", content: system });
    }
    for (const m of messages) {
      openaiMessages.push({ role: m.role, content: m.content });
    }

    const stream = await client.chat.completions.create({
      model: modelId,
      max_tokens: maxTokens,
      messages: openaiMessages,
      stream: true,
      ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
    } as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming);

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content;
      if (delta) yield delta;
    }
  }
}

export type StreamEvent =
  | { type: "thinking"; text: string }
  | { type: "text"; text: string };

/**
 * Streaming LLM call that yields both thinking and text events.
 * Enables extended thinking for Anthropic models that support it.
 */
export async function* callModelStreamWithThinking(
  params: CallModelParams & { thinkingBudget?: number }
): AsyncGenerator<StreamEvent> {
  const { model, system, messages, maxTokens = 8192, thinkingBudget = 4096 } = params;
  const { providerName, modelId } = parseModelId(model);

  const [apiKey, providersRaw] = await Promise.all([
    getSetting(`ai.provider.${providerName}.apiKey`),
    getSetting("ai.providers"),
  ]);
  if (!apiKey) throw new Error(`No API key configured for provider "${providerName}"`);

  let providers: Array<{ name: string; type: string; baseUrl?: string }>;
  try {
    providers = providersRaw ? JSON.parse(providersRaw) : [{ name: "Anthropic", type: "anthropic" }];
  } catch {
    providers = [{ name: "Anthropic", type: "anthropic" }];
  }
  const providerDef = providers.find((p) => p.name === providerName) || providers[0];

  if (providerDef.type === "anthropic") {
    const client = new Anthropic({ apiKey });

    // Try with extended thinking first; fall back to regular streaming if unsupported
    try {
      const stream = client.messages.stream({
        model: modelId,
        max_tokens: maxTokens,
        ...(system ? { system } : {}),
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        thinking: { type: "enabled", budget_tokens: thinkingBudget },
      });

      for await (const event of stream) {
        if (event.type === "content_block_delta") {
          if (event.delta.type === "thinking_delta") {
            yield { type: "thinking", text: event.delta.thinking };
          } else if (event.delta.type === "text_delta") {
            yield { type: "text", text: event.delta.text };
          }
        }
      }
      return;
    } catch (err: any) {
      // If thinking not supported for this model, fall through to regular streaming
      if (!err.message?.includes("thinking")) throw err;
    }

    // Regular streaming fallback
    const stream = client.messages.stream({
      model: modelId,
      max_tokens: maxTokens,
      ...(system ? { system } : {}),
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    });
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        yield { type: "text", text: event.delta.text };
      }
    }
  } else {
    // OpenAI-compat: use reasoning param if available for thinking support
    const client = new OpenAI({ apiKey, baseURL: providerDef.baseUrl });
    const openaiMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
    if (system) openaiMessages.push({ role: "system", content: system });
    for (const m of messages) openaiMessages.push({ role: m.role, content: m.content });

    const stream = await client.chat.completions.create({
      model: modelId,
      max_tokens: maxTokens,
      messages: openaiMessages,
      stream: true,
      reasoning: { effort: "high" },
    } as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming);
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      // OpenRouter returns reasoning in a separate field
      const reasoning = (delta as Record<string, unknown>)?.reasoning as string | undefined;
      if (reasoning) yield { type: "thinking", text: reasoning };
      if (delta?.content) yield { type: "text", text: delta.content };
    }
  }
}

export async function callModel(params: CallModelParams): Promise<string> {
  const { model, system, messages, maxTokens = 4096, reasoningEffort } = params;
  const { providerName, modelId } = parseModelId(model);

  // Load provider config
  const [apiKey, providersRaw] = await Promise.all([
    getSetting(`ai.provider.${providerName}.apiKey`),
    getSetting("ai.providers"),
  ]);
  if (!apiKey) {
    throw new Error(`No API key configured for provider "${providerName}"`);
  }

  let providers: Array<{ name: string; type: string; baseUrl?: string }>;
  try {
    providers = providersRaw ? JSON.parse(providersRaw) : [{ name: "Anthropic", type: "anthropic" }];
  } catch {
    providers = [{ name: "Anthropic", type: "anthropic" }];
  }
  const providerDef = providers.find((p) => p.name === providerName) || providers[0];

  if (providerDef.type === "anthropic") {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create({
      model: modelId,
      max_tokens: maxTokens,
      ...(system ? { system } : {}),
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    });

    return response.content
      .filter((b) => b.type === "text")
      .map((b) => (b as Anthropic.TextBlock).text)
      .join("");
  }

  // OpenAI-compat
  const client = new OpenAI({
    apiKey,
    baseURL: providerDef.baseUrl,
  });

  const openaiMessages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
  if (system) {
    openaiMessages.push({ role: "system", content: system });
  }
  for (const m of messages) {
    openaiMessages.push({ role: m.role, content: m.content });
  }

  const response = await client.chat.completions.create({
    model: modelId,
    max_tokens: maxTokens,
    messages: openaiMessages,
    ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
  } as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming);

  const choice = response.choices[0];
  const content = choice?.message?.content || "";
  if (!content && choice?.finish_reason === "length") {
    console.warn(`[llm] Empty response from ${modelId} (finish_reason=length). Model may need higher maxTokens or reasoning disabled.`);
  }
  return content;
}
