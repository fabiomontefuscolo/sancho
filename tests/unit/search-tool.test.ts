import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import { saveWebSearchConfig } from "../../src/storage/settings";
import { executeTool, getAvailableToolDefinitions, webSearchArgs } from "../../src/agent/tools";

function mockFetchJson(payload: unknown, init?: { ok?: boolean; status?: number }) {
  return vi.fn(async () => ({
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  })) as unknown as typeof fetch;
}

const searxngPayload = {
  results: Array.from({ length: 12 }, (_, index) => ({
    title: `Result ${index + 1}`,
    url: `https://a.test/${index + 1}`,
    content: `snippet ${index + 1}`,
  })),
};

describe("webSearch tool", () => {
  beforeEach(() => {
    installMockChrome();
    vi.stubGlobal("fetch", mockFetchJson(searxngPayload));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("validates arguments: query required, maxResults default 5, cap 10", () => {
    expect(webSearchArgs.parse({ query: "q" }).maxResults).toBe(5);
    expect(webSearchArgs.parse({ query: "q", maxResults: 7 }).maxResults).toBe(7);
    expect(() => webSearchArgs.parse({})).toThrow();
    expect(() => webSearchArgs.parse({ query: "" })).toThrow();
    expect(() => webSearchArgs.parse({ query: "q", maxResults: 0 })).toThrow();
    expect(() => webSearchArgs.parse({ query: "q", maxResults: 11 })).toThrow();
  });

  it("returns web_search_disabled when the toggle is off", async () => {
    const result = (await executeTool("webSearch", { query: "q" }, 1)) as {
      ok: boolean;
      error: string;
    };
    expect(result).toEqual({ ok: false, error: "web_search_disabled" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns web_search_not_configured when the provider config is incomplete", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "searxng" });
    const result = (await executeTool("webSearch", { query: "q" }, 1)) as {
      ok: boolean;
      error: string;
    };
    expect(result).toEqual({ ok: false, error: "web_search_not_configured" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns web_search_unsupported for the llm-native provider", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "llm-native" });
    const result = (await executeTool("webSearch", { query: "q" }, 1)) as {
      ok: boolean;
      error: string;
    };
    expect(result).toEqual({ ok: false, error: "web_search_unsupported" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("searches via the configured provider and defaults to 5 results", async () => {
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
    const result = (await executeTool("webSearch", { query: "q" }, 1)) as {
      ok: boolean;
      results: unknown[];
      truncated: boolean;
    };
    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(5);
    expect(result.truncated).toBe(false);
  });

  it("caps maxResults at the schema maximum of 10", async () => {
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
    const result = (await executeTool("webSearch", { query: "q", maxResults: 10 }, 1)) as {
      ok: boolean;
      results: unknown[];
    };
    expect(result.results).toHaveLength(10);
  });

  it("returns an empty result set instead of an error when nothing matches", async () => {
    vi.stubGlobal("fetch", mockFetchJson({ results: [] }));
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
    const result = (await executeTool("webSearch", { query: "q" }, 1)) as {
      ok: boolean;
      results: unknown[];
      truncated: boolean;
    };
    expect(result).toEqual({ ok: true, results: [], truncated: false });
  });

  it("maps provider HTTP failures to web_search_failed", async () => {
    vi.stubGlobal("fetch", mockFetchJson({}, { ok: false, status: 500 }));
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
    const result = (await executeTool("webSearch", { query: "q" }, 1)) as {
      ok: boolean;
      error: string;
    };
    expect(result).toEqual({ ok: false, error: "web_search_failed" });
  });

  it("maps aborts to web_search_timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("Aborted", "AbortError");
      }) as unknown as typeof fetch,
    );
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
    const result = (await executeTool("webSearch", { query: "q" }, 1)) as {
      ok: boolean;
      error: string;
    };
    expect(result).toEqual({ ok: false, error: "web_search_timeout" });
  });
});

describe("getAvailableToolDefinitions", () => {
  beforeEach(() => installMockChrome());

  it("excludes webSearch while disabled", async () => {
    const tools = await getAvailableToolDefinitions();
    expect(tools.map((tool) => tool.name)).not.toContain("webSearch");
  });

  it("includes webSearch once enabled and configured", async () => {
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
    const tools = await getAvailableToolDefinitions();
    expect(tools.map((tool) => tool.name)).toContain("webSearch");
  });

  it("excludes webSearch when the provider config is incomplete", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "searxng" });
    const tools = await getAvailableToolDefinitions();
    expect(tools.map((tool) => tool.name)).not.toContain("webSearch");
  });

  it("excludes webSearch in llm-native mode (handled by provider augmentation)", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "llm-native" });
    const tools = await getAvailableToolDefinitions();
    expect(tools.map((tool) => tool.name)).not.toContain("webSearch");
  });
});
