import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BraveSearchProvider } from "../../src/search/brave";
import { SearchRequestError, SearchTimeoutError } from "../../src/search/base";

const samplePayload = {
  web: {
    results: [
      { title: "First", url: "https://a.test/1", description: "alpha result" },
      { title: "Second", url: "https://a.test/2" },
    ],
  },
};

function mockFetchJson(payload: unknown, init?: { ok?: boolean; status?: number }) {
  return vi.fn(async () => ({
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  })) as unknown as typeof fetch;
}

describe("BraveSearchProvider", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetchJson(samplePayload));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses web.results into SearchResult entries", async () => {
    const provider = new BraveSearchProvider("test-key");
    const results = await provider.search("hello", 5);
    expect(results[0]).toEqual({
      title: "First",
      url: "https://a.test/1",
      snippet: "alpha result",
    });
    expect(results[1]).toEqual({ title: "Second", url: "https://a.test/2", snippet: "" });
  });

  it("sends the subscription token header and count param", async () => {
    const fetchMock = mockFetchJson(samplePayload);
    vi.stubGlobal("fetch", fetchMock);
    const provider = new BraveSearchProvider("test-key");
    await provider.search("hello world", 7);
    const call = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const calledUrl = String(call?.[0]);
    const headers = (call?.[1] as RequestInit).headers as Record<string, string>;
    expect(calledUrl).toContain("https://api.search.brave.com/res/v1/web/search?");
    expect(calledUrl).toContain("q=hello+world");
    expect(calledUrl).toContain("count=7");
    expect(headers["X-Subscription-Token"]).toBe("test-key");
    expect(headers.Accept).toBe("application/json");
  });

  it("caps the number of results", async () => {
    const many = {
      web: {
        results: Array.from({ length: 12 }, (_, index) => ({
          title: `R${index}`,
          url: `https://a.test/${index}`,
          description: "s",
        })),
      },
    };
    vi.stubGlobal("fetch", mockFetchJson(many));
    const provider = new BraveSearchProvider("test-key");
    expect(await provider.search("hello", 3)).toHaveLength(3);
  });

  it("truncates long descriptions", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchJson({
        web: { results: [{ title: "t", url: "https://a.test", description: "x".repeat(500) }] },
      }),
    );
    const provider = new BraveSearchProvider("test-key");
    const [result] = await provider.search("hello", 5);
    expect(result?.snippet.length).toBeLessThanOrEqual(300);
  });

  it("returns an empty array when there are no web results", async () => {
    vi.stubGlobal("fetch", mockFetchJson({}));
    const provider = new BraveSearchProvider("test-key");
    expect(await provider.search("hello", 5)).toEqual([]);
  });

  it("throws SearchRequestError with a key hint on HTTP 401/422", async () => {
    vi.stubGlobal("fetch", mockFetchJson({}, { ok: false, status: 401 }));
    const provider = new BraveSearchProvider("test-key");
    await expect(provider.search("hello", 5)).rejects.toBeInstanceOf(SearchRequestError);
    await expect(provider.search("hello", 5)).rejects.toThrow(/key/i);
    vi.stubGlobal("fetch", mockFetchJson({}, { ok: false, status: 422 }));
    await expect(provider.search("hello", 5)).rejects.toThrow(/key/i);
  });

  it("throws SearchTimeoutError on abort", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("Aborted", "AbortError");
      }) as unknown as typeof fetch,
    );
    const provider = new BraveSearchProvider("test-key", 50);
    await expect(provider.search("hello", 5)).rejects.toBeInstanceOf(SearchTimeoutError);
  });
});
