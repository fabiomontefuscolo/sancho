import { beforeEach, describe, expect, it, vi } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import { saveCopilotAuth } from "../../src/auth/copilot";
import {
  COPILOT_FALLBACK_PREFERENCE,
  listModelsForConfig,
  listOpenAIModels,
  orderFallbackCandidates,
} from "../../src/providers/models";
import type { ProviderConfig } from "../../src/types";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("listOpenAIModels", () => {
  it("parses the OpenAI data shape and sends the bearer key", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ data: [{ id: "x" }, { id: "y" }] }));
    const models = await listOpenAIModels({
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      fetchImpl,
    });
    expect(models).toEqual(["x", "y"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer sk-test");
  });

  it("strips trailing slashes from the base URL", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ data: [] }));
    await listOpenAIModels({ baseUrl: "http://127.0.0.1:9/v1/", apiKey: "k", fetchImpl });
    expect((fetchImpl.mock.calls[0] as unknown[])[0]).toBe("http://127.0.0.1:9/v1/models");
  });

  it("ignores non-string or empty ids", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ data: [{ id: "ok" }, { id: "" }, { id: 5 }, {}] }),
    );
    await expect(
      listOpenAIModels({ baseUrl: "https://x.test/v1", apiKey: "k", fetchImpl }),
    ).resolves.toEqual(["ok"]);
  });

  it("throws a plain Error on non-2xx responses", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "nope" }, 500));
    await expect(
      listOpenAIModels({ baseUrl: "https://x.test/v1", apiKey: "k", fetchImpl }),
    ).rejects.toThrow(/model list request failed \(500\)/);
  });

  it("throws a plain Error on malformed JSON", async () => {
    const fetchImpl = vi.fn(async () => new Response("not json", { status: 200 }));
    await expect(
      listOpenAIModels({ baseUrl: "https://x.test/v1", apiKey: "k", fetchImpl }),
    ).rejects.toThrow(/model list/);
  });

  it("throws a plain Error when the data array is missing", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ models: [] }));
    await expect(
      listOpenAIModels({ baseUrl: "https://x.test/v1", apiKey: "k", fetchImpl }),
    ).rejects.toThrow(/model list/);
  });
});

describe("listModelsForConfig", () => {
  beforeEach(() => installMockChrome());

  const apiConfig: ProviderConfig = {
    method: "api",
    providerId: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    apiKeyRef: "openai",
  };

  it("dispatches copilot configs to the Copilot lister", async () => {
    await saveCopilotAuth({
      githubToken: "gho_x",
      copilotToken: "ct_cached",
      copilotTokenExpiresAt: Math.floor(Date.now() / 1000) + 600,
    });
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        data: [
          {
            id: "gpt-4.1",
            capabilities: { type: "chat" },
            supported_endpoints: ["/chat/completions"],
          },
          { id: "embed-1", capabilities: { type: "embedding" } },
          { id: "gpt-4o" },
        ],
      }),
    );
    const config: ProviderConfig = {
      method: "copilot",
      providerId: "copilot",
      baseUrl: "https://api.githubcopilot.com",
      model: "gpt-4.1",
      apiKeyRef: "copilot",
    };
    const models = await listModelsForConfig(config, null, fetchImpl);
    expect(models).toEqual(["gpt-4.1", "gpt-4o"]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.githubcopilot.com/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer ct_cached");
  });

  it("lists api configs against the configured base URL with the given key", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ data: [{ id: "gpt-4o-mini" }] }));
    const models = await listModelsForConfig(apiConfig, "sk-live", fetchImpl);
    expect(models).toEqual(["gpt-4o-mini"]);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/models");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer sk-live");
  });

  it("rejects api configs without a key using a plain-language message", async () => {
    await expect(listModelsForConfig(apiConfig, null, vi.fn())).rejects.toThrow(
      /save the API key first/,
    );
  });

  it("rejects the acp method as unsupported", async () => {
    const config: ProviderConfig = {
      method: "acp",
      providerId: "acp",
      baseUrl: "",
      model: "",
      apiKeyRef: "acp",
      acp: { hostName: "com.sancho.acp_host" },
    };
    await expect(listModelsForConfig(config, null, vi.fn())).rejects.toThrow(/local agent|ACP/);
  });
});

describe("orderFallbackCandidates", () => {
  it("removes every excluded id", () => {
    expect(orderFallbackCandidates("openai", ["a", "b", "c"], new Set(["b"]))).toEqual(["a", "c"]);
  });

  it("orders copilot candidates by the built-in preference list first", () => {
    const ordered = orderFallbackCandidates(
      "copilot",
      ["m1", "gpt-4o", "m2", "gpt-4.1"],
      new Set(),
    );
    expect(ordered).toEqual(["gpt-4.1", "gpt-4o", "m1", "m2"]);
  });

  it("skips stale preference entries that are not in the live list", () => {
    const ordered = orderFallbackCandidates("copilot", ["m1"], new Set());
    expect(ordered).toEqual(["m1"]);
    expect(COPILOT_FALLBACK_PREFERENCE.length).toBeGreaterThan(0);
  });

  it("applies the exclusion to preference matches too", () => {
    const ordered = orderFallbackCandidates(
      "copilot",
      ["gpt-4.1", "gpt-4o", "m1"],
      new Set(["gpt-4.1"]),
    );
    expect(ordered).toEqual(["gpt-4o", "m1"]);
  });

  it("keeps pure list order for other providers", () => {
    expect(orderFallbackCandidates("kimi", ["m2", "m1", "m3"], new Set(["m1"]))).toEqual([
      "m2",
      "m3",
    ]);
  });
});
