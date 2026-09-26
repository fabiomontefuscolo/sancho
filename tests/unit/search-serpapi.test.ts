import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SerpApiSearchProvider } from "../../src/search/serpapi";
import { SearchRequestError, SearchTimeoutError } from "../../src/search/base";

const samplePayload = {
  organic_results: [
    { title: "First", link: "https://a.test/1", snippet: "alpha result" },
    { title: "Second", link: "https://a.test/2" },
  ],
};

function mockFetchJson(payload: unknown, init?: { ok?: boolean; status?: number }) {
  return vi.fn(async () => ({
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  })) as unknown as typeof fetch;
}

describe("SerpApiSearchProvider", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetchJson(samplePayload));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses organic_results into SearchResult entries", async () => {
    const provider = new SerpApiSearchProvider("test-key");
    const results = await provider.search("hello", 5);
    expect(results[0]).toEqual({
      title: "First",
      url: "https://a.test/1",
      snippet: "alpha result",
    });
    expect(results[1]).toEqual({ title: "Second", url: "https://a.test/2", snippet: "" });
  });

  it("sends engine, query, key, and result count", async () => {
    const fetchMock = mockFetchJson(samplePayload);
    vi.stubGlobal("fetch", fetchMock);
    const provider = new SerpApiSearchProvider("test-key");
    await provider.search("hello world", 7);
    const calledUrl = String((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(calledUrl).toContain("https://serpapi.com/search.json?");
    expect(calledUrl).toContain("engine=google");
    expect(calledUrl).toContain("q=hello+world");
    expect(calledUrl).toContain("api_key=test-key");
    expect(calledUrl).toContain("num=7");
  });

  it("caps the number of results", async () => {
    const many = {
      organic_results: Array.from({ length: 12 }, (_, index) => ({
        title: `R${index}`,
        link: `https://a.test/${index}`,
        snippet: "s",
      })),
    };
    vi.stubGlobal("fetch", mockFetchJson(many));
    const provider = new SerpApiSearchProvider("test-key");
    expect(await provider.search("hello", 3)).toHaveLength(3);
  });

  it("truncates long snippets", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchJson({
        organic_results: [{ title: "t", link: "https://a.test", snippet: "x".repeat(500) }],
      }),
    );
    const provider = new SerpApiSearchProvider("test-key");
    const [result] = await provider.search("hello", 5);
    expect(result?.snippet.length).toBeLessThanOrEqual(300);
  });

  it("returns an empty array when there are no organic results", async () => {
    vi.stubGlobal("fetch", mockFetchJson({}));
    const provider = new SerpApiSearchProvider("test-key");
    expect(await provider.search("hello", 5)).toEqual([]);
  });

  it("throws SearchRequestError with a key hint on HTTP 401", async () => {
    vi.stubGlobal("fetch", mockFetchJson({}, { ok: false, status: 401 }));
    const provider = new SerpApiSearchProvider("test-key");
    await expect(provider.search("hello", 5)).rejects.toBeInstanceOf(SearchRequestError);
    await expect(provider.search("hello", 5)).rejects.toThrow(/key/i);
  });

  it("throws SearchTimeoutError on abort", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("Aborted", "AbortError");
      }) as unknown as typeof fetch,
    );
    const provider = new SerpApiSearchProvider("test-key", 50);
    await expect(provider.search("hello", 5)).rejects.toBeInstanceOf(SearchTimeoutError);
  });
});
