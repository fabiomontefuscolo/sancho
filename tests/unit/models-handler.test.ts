import { beforeEach, describe, expect, it, vi } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import { makeModelsHandlers } from "../../src/agent/models-handler";
import type { ModelsStatePayload } from "../../src/bridge/messages";
import { getModelsCacheEntry, saveApiKey, saveModelsCacheEntry } from "../../src/storage/local";
import { saveProviderConfig } from "../../src/storage/settings";
import type { ProviderConfig } from "../../src/types";

function fakePort() {
  const postMessage = vi.fn();
  const port = { postMessage } as unknown as chrome.runtime.Port;
  const states = () =>
    postMessage.mock.calls
      .map((call) => call[0] as { type: string; payload: unknown })
      .filter((msg) => msg.type === "settings.models.state")
      .map((msg) => msg.payload as ModelsStatePayload);
  return { port, postMessage, states };
}

const apiConfig: ProviderConfig = {
  method: "api",
  providerId: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4o-mini",
  apiKeyRef: "openai",
};

const cacheKey = "openai|https://api.openai.com/v1";

describe("models handler", () => {
  beforeEach(() => installMockChrome());

  it("answers refresh:false from the cache without fetching", async () => {
    await saveProviderConfig(apiConfig);
    await saveApiKey("openai", "sk-x");
    await saveModelsCacheEntry(cacheKey, ["cached-1", "cached-2"]);
    const cached = await getModelsCacheEntry(cacheKey);
    const listModels = vi.fn();
    const { port, states } = fakePort();

    await makeModelsHandlers({ listModels }).handleModelsList({ refresh: false }, port);

    expect(states()).toEqual([{ models: ["cached-1", "cached-2"], fetchedAt: cached?.fetchedAt }]);
    expect(listModels).not.toHaveBeenCalled();
  });

  it("falls through to a live fetch on a cache miss and writes the cache", async () => {
    await saveProviderConfig(apiConfig);
    await saveApiKey("openai", "sk-x");
    const listModels = vi.fn(async () => ["live-1"]);
    const { port, states } = fakePort();

    await makeModelsHandlers({ listModels }).handleModelsList({ refresh: false }, port);

    expect(listModels).toHaveBeenCalledTimes(1);
    expect(listModels).toHaveBeenCalledWith(apiConfig, "sk-x");
    const payload = states()[0];
    expect(payload?.models).toEqual(["live-1"]);
    expect(typeof payload?.fetchedAt).toBe("number");
    expect((await getModelsCacheEntry(cacheKey))?.models).toEqual(["live-1"]);
  });

  it("always fetches live on refresh:true and rewrites the cache", async () => {
    await saveProviderConfig(apiConfig);
    await saveApiKey("openai", "sk-x");
    await saveModelsCacheEntry(cacheKey, ["old"]);
    const listModels = vi.fn(async () => ["new"]);
    const { port, states } = fakePort();

    await makeModelsHandlers({ listModels }).handleModelsList({ refresh: true }, port);

    expect(listModels).toHaveBeenCalledTimes(1);
    expect(states()[0]?.models).toEqual(["new"]);
    expect((await getModelsCacheEntry(cacheKey))?.models).toEqual(["new"]);
  });

  it("keeps the cached list and reports the error when a live refresh fails", async () => {
    await saveProviderConfig(apiConfig);
    await saveApiKey("openai", "sk-x");
    await saveModelsCacheEntry(cacheKey, ["stale"]);
    const cached = await getModelsCacheEntry(cacheKey);
    const listModels = vi.fn(async () => {
      throw new Error("boom");
    });
    const { port, states } = fakePort();

    await makeModelsHandlers({ listModels }).handleModelsList({ refresh: true }, port);

    expect(states()).toEqual([{ models: ["stale"], fetchedAt: cached?.fetchedAt, error: "boom" }]);
    expect((await getModelsCacheEntry(cacheKey))?.models).toEqual(["stale"]);
  });

  it("reports an empty list with the error when nothing was ever cached", async () => {
    await saveProviderConfig(apiConfig);
    await saveApiKey("openai", "sk-x");
    const listModels = vi.fn(async () => {
      throw new Error("endpoint has no /models");
    });
    const { port, states } = fakePort();

    await makeModelsHandlers({ listModels }).handleModelsList({ refresh: true }, port);

    expect(states()).toEqual([{ models: [], fetchedAt: null, error: "endpoint has no /models" }]);
  });

  it("rejects the acp method with a plain-language error", async () => {
    await saveProviderConfig({
      method: "acp",
      providerId: "acp",
      baseUrl: "",
      model: "",
      apiKeyRef: "acp",
      acp: { hostName: "com.sancho.acp_host" },
    });
    const listModels = vi.fn();
    const { port, states } = fakePort();

    await makeModelsHandlers({ listModels }).handleModelsList({}, port);

    expect(listModels).not.toHaveBeenCalled();
    expect(states()).toHaveLength(1);
    expect(states()[0]?.models).toEqual([]);
    expect(states()[0]?.fetchedAt).toBeNull();
    expect(states()[0]?.error).toMatch(/local agent|ACP/);
  });

  it("asks to save the API key first for api configs without a key", async () => {
    await saveProviderConfig(apiConfig);
    const listModels = vi.fn();
    const { port, states } = fakePort();

    await makeModelsHandlers({ listModels }).handleModelsList({}, port);

    expect(listModels).not.toHaveBeenCalled();
    expect(states()).toHaveLength(1);
    expect(states()[0]?.error).toMatch(/save the API key first/);
  });

  it("reports when no provider is configured at all", async () => {
    const listModels = vi.fn();
    const { port, states } = fakePort();

    await makeModelsHandlers({ listModels }).handleModelsList({}, port);

    expect(listModels).not.toHaveBeenCalled();
    expect(states()).toHaveLength(1);
    expect(states()[0]?.error).toMatch(/no provider configured/);
  });

  it("posts exactly one state event per request", async () => {
    await saveProviderConfig(apiConfig);
    await saveApiKey("openai", "sk-x");
    const listModels = vi.fn(async () => ["a"]);
    const { port, states } = fakePort();
    const handlers = makeModelsHandlers({ listModels });

    await handlers.handleModelsList({ refresh: false }, port);
    await handlers.handleModelsList({ refresh: true }, port);

    expect(states()).toHaveLength(2);
  });

  it("stores cache entries per providerId|baseUrl independently", async () => {
    const customConfig: ProviderConfig = {
      method: "api",
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "local-model",
      apiKeyRef: "custom",
    };
    const listModels = vi.fn(async (config: ProviderConfig) =>
      config.providerId === "custom" ? ["local-model"] : ["gpt-4o-mini"],
    );
    const handlers = makeModelsHandlers({ listModels });
    const first = fakePort();

    await saveProviderConfig(apiConfig);
    await saveApiKey("openai", "sk-x");
    await handlers.handleModelsList({ refresh: true }, first.port);
    expect(first.states()).toEqual([{ models: ["gpt-4o-mini"], fetchedAt: expect.any(Number) }]);

    const second = fakePort();
    await saveProviderConfig(customConfig);
    await saveApiKey("custom", "sk-local");
    await handlers.handleModelsList({ refresh: true }, second.port);
    expect(second.states()[0]?.models).toEqual(["local-model"]);

    expect((await getModelsCacheEntry("openai|https://api.openai.com/v1"))?.models).toEqual([
      "gpt-4o-mini",
    ]);
    expect((await getModelsCacheEntry("custom|http://127.0.0.1:9/v1"))?.models).toEqual([
      "local-model",
    ]);

    const third = fakePort();
    await handlers.handleModelsList({ refresh: false }, third.port);
    expect(third.states()[0]?.models).toEqual(["local-model"]);
    expect(listModels).toHaveBeenCalledTimes(2);
  });

  it("accepts loopback http base URLs for api configs", async () => {
    await saveProviderConfig({
      method: "api",
      providerId: "custom",
      baseUrl: "http://localhost:8080/v1",
      model: "m",
      apiKeyRef: "custom",
    });
    await saveApiKey("custom", "sk-local");
    const listModels = vi.fn(async () => ["m"]);
    const { port, states } = fakePort();

    await makeModelsHandlers({ listModels }).handleModelsList({ refresh: true }, port);

    expect(listModels).toHaveBeenCalledTimes(1);
    expect(states()[0]?.models).toEqual(["m"]);
    expect(states()[0]?.error).toBeUndefined();
  });
});
