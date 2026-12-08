import { afterEach, describe, expect, it, vi } from "vitest";
import { APICallError } from "ai";
import { OpenAICompatibleProvider } from "../../src/providers/openai-compatible";
import type { StreamEvents } from "../../src/providers/base";

function sseBody(text: string): string {
  const chunk = {
    id: "x",
    object: "chat.completion.chunk",
    created: 0,
    model: "m",
    choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
  };
  const done = {
    id: "x",
    object: "chat.completion.chunk",
    created: 0,
    model: "m",
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
  };
  return `data: ${JSON.stringify(chunk)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`;
}

function sseReasoningBody(reasoning: string, text: string): string {
  const reasoningChunk = {
    id: "x",
    object: "chat.completion.chunk",
    created: 0,
    model: "m",
    choices: [{ index: 0, delta: { reasoning_content: reasoning }, finish_reason: null }],
  };
  const textChunk = {
    id: "x",
    object: "chat.completion.chunk",
    created: 0,
    model: "m",
    choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
  };
  const done = {
    id: "x",
    object: "chat.completion.chunk",
    created: 0,
    model: "m",
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
  };
  return `data: ${JSON.stringify(reasoningChunk)}\n\ndata: ${JSON.stringify(textChunk)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`;
}

function collect() {
  const deltas: string[] = [];
  const reasoning: string[] = [];
  let done = false;
  let error: Error | null = null;
  const events: StreamEvents = {
    onDelta: (text) => deltas.push(text),
    onReasoningDelta: (text) => reasoning.push(text),
    onToolCall: () => {},
    onDone: () => {
      done = true;
    },
    onError: (err) => {
      error = err;
    },
  };
  return { events, deltas, reasoning, isDone: () => done, getError: () => error };
}

describe("OpenAICompatibleProvider", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("streams SSE deltas from the configured endpoint", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(sseBody("hello from mock"), { status: 200 })),
    );
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "m",
      apiKey: "sk-x",
    });
    const { events, deltas, isDone } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);
    expect(deltas).toEqual(["hello from mock"]);
    expect(isDone()).toBe(true);
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe("http://127.0.0.1:9/v1/chat/completions");
  });

  it("sends custom headers on the wire request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(sseBody("ok"), { status: 200 })),
    );
    const provider = new OpenAICompatibleProvider({
      providerId: "copilot",
      baseUrl: "https://api.githubcopilot.com",
      model: "gpt-4.1",
      apiKey: "session-token",
      headers: {
        "copilot-integration-id": "vscode-chat",
        "openai-intent": "conversation-panel",
      },
    });
    const { events, isDone } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);
    expect(isDone()).toBe(true);
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get("copilot-integration-id")).toBe("vscode-chat");
    expect(headers.get("openai-intent")).toBe("conversation-panel");
    expect(headers.get("authorization")).toBe("Bearer session-token");
  });

  it("maps all message roles and image parts onto the wire format", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(sseBody("ok"), { status: 200 })),
    );
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "m",
      apiKey: "sk-x",
    });
    const { events } = collect();
    await provider.streamChat(
      [
        { role: "system", content: "be terse" },
        { role: "assistant", content: "earlier reply" },
        { role: "tool", content: '{"ok":true}', toolCallId: "readPage" },
        { role: "user", content: "look", imageBase64: "QUJD" },
      ],
      [],
      events,
    );
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)) as {
      messages: Array<{ role: string; content: unknown }>;
    };
    expect(body.messages.map((message) => message.role)).toEqual([
      "system",
      "assistant",
      "tool",
      "user",
    ]);
    const userContent = body.messages[3]?.content as Array<{
      type: string;
      image_url?: { url: string };
    }>;
    expect(userContent[1]?.type).toBe("image_url");
  });

  it("extracts reasoning_content deltas into onReasoningDelta", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(sseReasoningBody("thinking hard", "answer"), { status: 200 })),
    );
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "m",
      apiKey: "sk-x",
    });
    const { events, deltas, reasoning, isDone } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);
    expect(reasoning).toEqual(["thinking hard"]);
    expect(deltas).toEqual(["answer"]);
    expect(isDone()).toBe(true);
  });

  it("never calls onReasoningDelta when the stream has no reasoning", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(sseBody("plain"), { status: 200 })),
    );
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "m",
      apiKey: "sk-x",
    });
    const { events, deltas, reasoning } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);
    expect(deltas).toEqual(["plain"]);
    expect(reasoning).toEqual([]);
  });

  it("surfaces HTTP failures via onError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("unauthorized", { status: 401 })),
    );
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "m",
      apiKey: "bad",
    });
    const { events, getError } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);
    expect(getError()).toBeTruthy();
  });
});

function modelNotFoundBody(model: string): string {
  return JSON.stringify({
    error: { message: `The model '${model}' does not exist`, code: "model_not_found" },
  });
}

function requestedModels(fetchMock: ReturnType<typeof vi.fn>): string[] {
  return fetchMock.mock.calls.map(
    (call) => (JSON.parse(String((call[1] as RequestInit).body)) as { model: string }).model,
  );
}

describe("OpenAICompatibleProvider model fallback", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("retries with the next candidate when the selected model is unavailable", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(modelNotFoundBody("dead-model"), { status: 404 }))
      .mockResolvedValueOnce(new Response(sseBody("answer"), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const onFallback = vi.fn();
    const candidates = vi.fn(async () => ["good-model"]);
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "dead-model",
      apiKey: "k",
      fallbacks: { candidates, onFallback },
    });
    const { events, deltas, isDone, getError } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestedModels(fetchMock)).toEqual(["dead-model", "good-model"]);
    expect(deltas).toEqual(["answer"]);
    expect(isDone()).toBe(true);
    expect(getError()).toBeNull();
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith("dead-model", "good-model");
    expect(candidates).toHaveBeenCalledTimes(1);
  });

  it("fetches candidates at most once per provider instance", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(modelNotFoundBody("dead-model"), { status: 404 }))
      .mockResolvedValue(new Response(sseBody("ok"), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const candidates = vi.fn(async () => ["good-model"]);
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "dead-model",
      apiKey: "k",
      fallbacks: { candidates },
    });
    const first = collect();
    await provider.streamChat([{ role: "user", content: "one" }], [], first.events);
    const second = collect();
    await provider.streamChat([{ role: "user", content: "two" }], [], second.events);

    expect(first.isDone()).toBe(true);
    expect(second.isDone()).toBe(true);
    expect(candidates).toHaveBeenCalledTimes(1);
    expect(requestedModels(fetchMock)).toEqual(["dead-model", "good-model", "good-model"]);
  });

  it("does not retry once content has been emitted", async () => {
    const midStreamError = new APICallError({
      message: "model gone",
      url: "http://127.0.0.1:9/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 404,
      responseBody: modelNotFoundBody("dead-model"),
    });
    const encoder = new TextEncoder();
    const chunk = {
      id: "x",
      object: "chat.completion.chunk",
      created: 0,
      model: "m",
      choices: [{ index: 0, delta: { content: "partial" }, finish_reason: null }],
    };
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
        setTimeout(() => controller.error(midStreamError), 0);
      },
    });
    const fetchMock = vi.fn(async () => new Response(body, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const onFallback = vi.fn();
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "dead-model",
      apiKey: "k",
      fallbacks: { candidates: async () => ["good-model"], onFallback },
    });
    const { events, deltas, getError } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(deltas).toEqual(["partial"]);
    expect(getError()).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onFallback).not.toHaveBeenCalled();
  });

  it("does not retry non-model errors", async () => {
    const fetchMock = vi.fn(async () => new Response("unauthorized", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const candidates = vi.fn(async () => ["good-model"]);
    const onFallback = vi.fn();
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "dead-model",
      apiKey: "bad",
      fallbacks: { candidates, onFallback },
    });
    const { events, getError } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(getError()).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(candidates).not.toHaveBeenCalled();
    expect(onFallback).not.toHaveBeenCalled();
  });

  it("stops after three distinct models and never repeats a failed model", async () => {
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const model = (JSON.parse(String(init?.body)) as { model: string }).model;
      return new Response(modelNotFoundBody(model), { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "m",
      apiKey: "k",
      fallbacks: { candidates: async () => ["a", "b", "c", "d"] },
    });

    const first = collect();
    await provider.streamChat([{ role: "user", content: "one" }], [], first.events);
    expect(requestedModels(fetchMock)).toEqual(["m", "a", "b"]);
    expect(first.getError()?.message).toMatch(/model .* unavailable/);
    expect(first.getError()?.message).toMatch(/settings/);

    const second = collect();
    await provider.streamChat([{ role: "user", content: "two" }], [], second.events);
    expect(second.getError()?.message).toMatch(/model .* unavailable/);
    expect(requestedModels(fetchMock)).toEqual(["m", "a", "b"]);
  });

  it("emits a plain-language error when candidates cannot be fetched", async () => {
    const fetchMock = vi.fn(
      async () => new Response(modelNotFoundBody("dead-model"), { status: 404 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "dead-model",
      apiKey: "k",
      fallbacks: {
        candidates: async () => {
          throw new Error("network down");
        },
      },
    });
    const { events, getError } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    const message = getError()?.message ?? "";
    expect(message).toMatch(/model .* unavailable/);
    expect(message).toMatch(/settings/);
    expect(message).not.toContain("model_not_found");
    expect(message).not.toContain("network down");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("emits a plain-language error when the list contains only the failed model", async () => {
    const fetchMock = vi.fn(
      async () => new Response(modelNotFoundBody("dead-model"), { status: 404 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "dead-model",
      apiKey: "k",
      fallbacks: { candidates: async () => ["dead-model"] },
    });
    const { events, getError } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(getError()?.message).toMatch(/model .* unavailable/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps retrying when the onFallback hook itself fails", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(modelNotFoundBody("dead-model"), { status: 404 }))
      .mockResolvedValueOnce(new Response(sseBody("answer"), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "dead-model",
      apiKey: "k",
      fallbacks: {
        candidates: async () => ["good-model"],
        onFallback: () => {
          throw new Error("persist failed");
        },
      },
    });
    const { events, deltas, isDone } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(deltas).toEqual(["answer"]);
    expect(isDone()).toBe(true);
  });
});

describe("tool-call message conversion", () => {
  it("serializes assistant tool-calls and tool results as a valid sequence", async () => {
    const fetchMock = vi.fn(async () => new Response(sseBody("ok"), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "m",
      apiKey: "k",
    });
    const { events } = collect();

    await provider.streamChat(
      [
        { role: "user", content: "read the page" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call-1", name: "readPage", arguments: {}, tabId: 1 }],
        },
        {
          role: "tool",
          toolCallId: "call-1",
          toolName: "readPage",
          content: '{"ok":true}',
        },
      ],
      [],
      events,
    );

    const body = JSON.parse(
      ((fetchMock.mock.calls[0] as unknown[])[1] as { body: string }).body,
    ) as {
      messages: Array<Record<string, unknown>>;
    };
    const assistant = body.messages[1]!;
    const tool = body.messages[2]!;
    expect(assistant.tool_calls).toEqual([
      expect.objectContaining({ id: "call-1", type: "function" }),
    ]);
    expect(tool.role).toBe("tool");
    expect(tool.tool_call_id).toBe("call-1");
  });
});
