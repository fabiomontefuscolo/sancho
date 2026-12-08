import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import { saveCopilotAuth } from "../../src/auth/copilot";
import {
  ApiKeyMissingError,
  createProvider,
  isLoopbackUrl,
  ProviderNotConfiguredError,
  validateBaseUrl,
} from "../../src/providers/factory";
import { AcpProvider } from "../../src/providers/acp";
import { OpenAICompatibleProvider } from "../../src/providers/openai-compatible";
import type { StreamEvents } from "../../src/providers/base";
import { getProviderConfig, saveProviderConfig } from "../../src/storage/settings";
import { saveApiKey } from "../../src/storage/local";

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

function collect() {
  const deltas: string[] = [];
  let done = false;
  let error: Error | null = null;
  const events: StreamEvents = {
    onDelta: (text) => deltas.push(text),
    onToolCall: () => {},
    onDone: () => {
      done = true;
    },
    onError: (err) => {
      error = err;
    },
  };
  return { events, deltas, isDone: () => done, getError: () => error };
}

describe("validateBaseUrl", () => {
  it("accepts https and loopback http", () => {
    expect(() => validateBaseUrl("https://api.openai.com/v1")).not.toThrow();
    expect(() => validateBaseUrl("http://127.0.0.1:8080/v1")).not.toThrow();
    expect(() => validateBaseUrl("http://localhost:11434/v1")).not.toThrow();
  });

  it("rejects non-https remote endpoints and garbage", () => {
    expect(() => validateBaseUrl("http://example.com/v1")).toThrow(/https/);
    expect(() => validateBaseUrl("not a url")).toThrow(/invalid/);
  });

  it("detects loopback hosts", () => {
    expect(isLoopbackUrl("http://127.0.0.1:1")).toBe(true);
    expect(isLoopbackUrl("http://localhost")).toBe(true);
    expect(isLoopbackUrl("https://example.com")).toBe(false);
    expect(isLoopbackUrl("garbage")).toBe(false);
  });
});

describe("createProvider", () => {
  beforeEach(() => installMockChrome());

  it("throws when nothing is configured", async () => {
    await expect(createProvider()).rejects.toBeInstanceOf(ProviderNotConfiguredError);
  });

  it("creates an OpenAI-compatible provider when api method with key", async () => {
    await saveProviderConfig({
      method: "api",
      providerId: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      apiKeyRef: "openai",
    });
    await saveApiKey("openai", "sk-x");
    const provider = await createProvider();
    expect(provider).toBeInstanceOf(OpenAICompatibleProvider);
    expect(provider.id).toBe("openai");
  });

  it("throws ApiKeyMissingError when the key is absent", async () => {
    await saveProviderConfig({
      method: "api",
      providerId: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      apiKeyRef: "openai",
    });
    await expect(createProvider()).rejects.toBeInstanceOf(ApiKeyMissingError);
  });

  it("creates an ACP provider for the acp method", async () => {
    await saveProviderConfig({
      method: "acp",
      providerId: "acp",
      baseUrl: "",
      model: "",
      apiKeyRef: "acp",
      acp: { hostName: "sancho-host", token: "t" },
    });
    const provider = await createProvider();
    expect(provider).toBeInstanceOf(AcpProvider);
  });

  it("rejects acp without a host name", async () => {
    await saveProviderConfig({
      method: "acp",
      providerId: "acp",
      baseUrl: "",
      model: "",
      apiKeyRef: "acp",
    });
    await expect(createProvider()).rejects.toBeInstanceOf(ProviderNotConfiguredError);
  });
});

describe("createProvider copilot method", () => {
  beforeEach(() => installMockChrome());
  afterEach(() => vi.unstubAllGlobals());

  const copilotConfig = {
    method: "copilot" as const,
    providerId: "copilot",
    baseUrl: "https://api.githubcopilot.com",
    model: "gpt-4.1",
    apiKeyRef: "copilot",
  };

  it("builds an OpenAI-compatible provider from the cached session token", async () => {
    await saveProviderConfig(copilotConfig);
    await saveCopilotAuth({
      githubToken: "gho_abc",
      copilotToken: "ct_cached",
      copilotTokenExpiresAt: Math.floor(Date.now() / 1000) + 600,
    });
    const provider = await createProvider();
    expect(provider).toBeInstanceOf(OpenAICompatibleProvider);
    expect(provider.id).toBe("copilot");
  });

  it("throws ProviderNotConfiguredError when GitHub is not connected", async () => {
    await saveProviderConfig(copilotConfig);
    await expect(createProvider()).rejects.toBeInstanceOf(ProviderNotConfiguredError);
    await expect(createProvider()).rejects.toThrow(/connect with GitHub/);
  });

  it("refreshes an expiring session token before constructing the provider", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ token: "ct_new", expires_at: Math.floor(Date.now() / 1000) + 1800 }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchImpl);
    await saveProviderConfig(copilotConfig);
    await saveCopilotAuth({
      githubToken: "gho_abc",
      copilotToken: "ct_old",
      copilotTokenExpiresAt: Math.floor(Date.now() / 1000) + 5,
    });
    const provider = await createProvider();
    expect(provider).toBeInstanceOf(OpenAICompatibleProvider);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://api.github.com/copilot_internal/v2/token");
  });

  it("requires a model", async () => {
    await saveProviderConfig({ ...copilotConfig, model: "" });
    await expect(createProvider()).rejects.toBeInstanceOf(ProviderNotConfiguredError);
  });
});

describe("createProvider fallback wiring", () => {
  beforeEach(() => installMockChrome());
  afterEach(() => vi.unstubAllGlobals());

  function stubChatAndModels(options: {
    models: string[];
    modelBodies?: Record<string, { status: number; body: string }>;
  }) {
    const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/models")) {
        return new Response(JSON.stringify({ data: options.models.map((id) => ({ id })) }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      const model = (JSON.parse(String(init?.body)) as { model: string }).model;
      const stub = options.modelBodies?.[model];
      if (stub) return new Response(stub.body, { status: stub.status });
      return new Response(sseBody("hello"), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function chatModels(fetchMock: ReturnType<typeof vi.fn>): string[] {
    return fetchMock.mock.calls
      .filter((call) => !String(call[0]).endsWith("/models"))
      .map(
        (call) => (JSON.parse(String((call[1] as RequestInit).body)) as { model: string }).model,
      );
  }

  it("wires api providers: retries, persists the switch, and notifies the caller", async () => {
    await saveProviderConfig({
      method: "api",
      providerId: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "dead",
      apiKeyRef: "openai",
    });
    await saveApiKey("openai", "sk-x");
    const fetchMock = stubChatAndModels({
      models: ["good"],
      modelBodies: {
        dead: {
          status: 404,
          body: JSON.stringify({
            error: { message: "The model 'dead' does not exist", code: "model_not_found" },
          }),
        },
      },
    });
    const onModelFallback = vi.fn();
    const provider = await createProvider({ onModelFallback });
    const { events, deltas, isDone } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(isDone()).toBe(true);
    expect(deltas).toEqual(["hello"]);
    expect(chatModels(fetchMock)).toEqual(["dead", "good"]);
    expect(onModelFallback).toHaveBeenCalledTimes(1);
    expect(onModelFallback).toHaveBeenCalledWith("dead", "good");
    const persisted = await getProviderConfig();
    expect(persisted).toEqual({
      method: "api",
      providerId: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "good",
      apiKeyRef: "openai",
    });
  });

  it("orders copilot candidates with the built-in preference list first", async () => {
    await saveProviderConfig({
      method: "copilot",
      providerId: "copilot",
      baseUrl: "https://api.githubcopilot.com",
      model: "dead",
      apiKeyRef: "copilot",
    });
    await saveCopilotAuth({
      githubToken: "gho_x",
      copilotToken: "ct_cached",
      copilotTokenExpiresAt: Math.floor(Date.now() / 1000) + 600,
    });
    const fetchMock = stubChatAndModels({
      models: ["zzz-custom", "gpt-4o"],
      modelBodies: {
        dead: {
          status: 404,
          body: JSON.stringify({
            error: { message: "The model 'dead' does not exist", code: "model_not_found" },
          }),
        },
      },
    });
    const onModelFallback = vi.fn();
    const provider = await createProvider({ onModelFallback });
    const { events, isDone } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(isDone()).toBe(true);
    expect(chatModels(fetchMock)).toEqual(["dead", "gpt-4o"]);
    expect(onModelFallback).toHaveBeenCalledWith("dead", "gpt-4o");
    expect((await getProviderConfig())?.model).toBe("gpt-4o");
  });

  it("still persists the switch when no caller hook is supplied", async () => {
    await saveProviderConfig({
      method: "api",
      providerId: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "dead",
      apiKeyRef: "openai",
    });
    await saveApiKey("openai", "sk-x");
    stubChatAndModels({
      models: ["good"],
      modelBodies: {
        dead: {
          status: 404,
          body: JSON.stringify({
            error: { message: "The model 'dead' does not exist", code: "model_not_found" },
          }),
        },
      },
    });
    const provider = await createProvider();
    const { events, isDone } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(isDone()).toBe(true);
    expect((await getProviderConfig())?.model).toBe("good");
  });

  it("leaves acp providers without fallback wiring", async () => {
    await saveProviderConfig({
      method: "acp",
      providerId: "acp",
      baseUrl: "",
      model: "",
      apiKeyRef: "acp",
      acp: { hostName: "sancho-host", token: "t" },
    });
    const provider = await createProvider();
    expect(provider).toBeInstanceOf(AcpProvider);
    expect("fallbacks" in provider).toBe(false);
  });
});
