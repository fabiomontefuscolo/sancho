import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText, type ModelMessage, type ToolSet } from "ai";
import { jsonSchema } from "ai";
import {
  BaseLLMProvider,
  type ProviderMessage,
  type StreamEvents,
  type ToolDefinition,
} from "./base";

export interface OpenAICompatibleOptions {
  providerId: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  headers?: Record<string, string>;
  nativeWebSearch?: boolean;
}

export const KIMI_BUILTIN_WEB_SEARCH_TOOL = "$web_search";

export function supportsNativeWebSearch(providerId: string): boolean {
  return providerId === "openrouter" || providerId === "kimi";
}

interface ChatCompletionRequestBody {
  plugins?: Array<{ id: string } & Record<string, unknown>>;
  tools?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export function augmentBodyForNativeWebSearch(
  providerId: string,
  body: ChatCompletionRequestBody,
): ChatCompletionRequestBody {
  if (providerId === "openrouter") {
    const plugins = Array.isArray(body.plugins) ? [...body.plugins] : [];
    if (!plugins.some((plugin) => plugin.id === "web")) plugins.push({ id: "web" });
    return { ...body, plugins };
  }
  if (providerId === "kimi") {
    const tools = Array.isArray(body.tools) ? [...body.tools] : [];
    const declared = tools.some(
      (tool) =>
        (tool as { function?: { name?: unknown } }).function?.name === KIMI_BUILTIN_WEB_SEARCH_TOOL,
    );
    if (!declared) {
      tools.push({ type: "builtin_function", function: { name: KIMI_BUILTIN_WEB_SEARCH_TOOL } });
    }
    return { ...body, tools };
  }
  return body;
}

function nativeWebSearchFetch(providerId: string): typeof fetch {
  return async (input, init) => {
    let nextInit = init;
    if (typeof init?.body === "string") {
      try {
        const parsed = JSON.parse(init.body) as ChatCompletionRequestBody;
        nextInit = {
          ...init,
          body: JSON.stringify(augmentBodyForNativeWebSearch(providerId, parsed)),
        };
      } catch {
        nextInit = init;
      }
    }
    return fetch(input, nextInit);
  };
}

export class OpenAICompatibleProvider extends BaseLLMProvider {
  readonly id: string;
  private readonly options: OpenAICompatibleOptions;

  constructor(options: OpenAICompatibleOptions) {
    super();
    this.id = options.providerId;
    this.options = options;
  }

  async streamChat(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    events: StreamEvents,
    signal?: AbortSignal,
  ): Promise<void> {
    try {
      const provider = createOpenAICompatible({
        name: this.options.providerId,
        baseURL: this.options.baseUrl,
        apiKey: this.options.apiKey,
        ...(this.options.headers ? { headers: this.options.headers } : {}),
        ...(this.options.nativeWebSearch && supportsNativeWebSearch(this.options.providerId)
          ? { fetch: nativeWebSearchFetch(this.options.providerId) }
          : {}),
      });

      const toolSet: ToolSet = {};
      for (const tool of tools) {
        toolSet[tool.name] = {
          description: tool.description,
          inputSchema: jsonSchema(this.toWireTool(tool).parametersJsonSchema),
        };
      }

      const result = streamText({
        model: provider.chatModel(this.options.model),
        messages: messages.map(toModelMessage),
        tools: toolSet,
        ...(signal ? { abortSignal: signal } : {}),
      });

      for await (const part of result.fullStream) {
        if (part.type === "text-delta") {
          events.onDelta(part.text);
        } else if (part.type === "reasoning-delta") {
          events.onReasoningDelta?.(part.text);
        } else if (part.type === "tool-call") {
          events.onToolCall({
            id: part.toolCallId,
            name: part.toolName,
            arguments: (part.input ?? {}) as Record<string, unknown>,
            tabId: 0,
          });
        } else if (part.type === "error") {
          throw part.error instanceof Error ? part.error : new Error(String(part.error));
        }
      }
      events.onDone();
    } catch (error) {
      events.onError(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

function toModelMessage(message: ProviderMessage): ModelMessage {
  if (message.role === "tool") {
    return {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: message.toolCallId ?? "unknown",
          toolName: message.toolName ?? "unknown",
          output: { type: "text", value: message.content },
        },
      ],
    };
  }
  if (message.role === "assistant" && message.toolCalls?.length) {
    return {
      role: "assistant",
      content: [
        ...(message.content ? [{ type: "text" as const, text: message.content }] : []),
        ...message.toolCalls.map((call) => ({
          type: "tool-call" as const,
          toolCallId: call.id ?? call.name,
          toolName: call.name,
          input: call.arguments,
        })),
      ],
    };
  }
  if (message.imageBase64) {
    return {
      role: "user",
      content: [
        { type: "text", text: message.content },
        { type: "image", image: message.imageBase64 },
      ],
    };
  }
  if (message.role === "assistant") return { role: "assistant", content: message.content };
  if (message.role === "system") return { role: "system", content: message.content };
  return { role: "user", content: message.content };
}
