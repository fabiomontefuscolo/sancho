import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearxngSearchProvider } from "../../src/search/searxng";
import { SearchRequestError, SearchTimeoutError } from "../../src/search/base";

const samplePayload = {
  results: [
    { title: "First", url: "https://a.test/1", content: "alpha result" },
    { title: "Second", url: "https://a.test/2", content: "beta result" },
    { title: "Third", url: "https://a.test/3" },
  ],
};

function mockFetchJson(payload: unknown, init?: { ok?: boolean; status?: number }) {
  return vi.fn(async () => ({
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => payload,
    text: async () => (typeof payload === "string" ? payload : JSON.stringify(payload)),
  })) as unknown as typeof fetch;
}

describe("SearxngSearchProvider", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetchJson(samplePayload));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses results into SearchResult entries", async () => {
    const provider = new SearxngSearchProvider("http://localhost:8080");
    const results = await provider.search("hello", 5);
    expect(results[0]).toEqual({
      title: "First",
      url: "https://a.test/1",
      snippet: "alpha result",
    });
    expect(results[1]).toEqual({
      title: "Second",
      url: "https://a.test/2",
      snippet: "beta result",
    });
  });

  it("tolerates missing content field", async () => {
    const provider = new SearxngSearchProvider("http://localhost:8080");
    const results = await provider.search("hello", 5);
    expect(results[2]).toEqual({ title: "Third", url: "https://a.test/3", snippet: "" });
  });

  it("caps the number of results", async () => {
    const provider = new SearxngSearchProvider("http://localhost:8080");
    expect(await provider.search("hello", 2)).toHaveLength(2);
  });

  it("truncates long snippets", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchJson({ results: [{ title: "t", url: "https://a.test", content: "x".repeat(500) }] }),
    );
    const provider = new SearxngSearchProvider("http://localhost:8080");
    const [result] = await provider.search("hello", 5);
    expect(result?.snippet.length).toBeLessThanOrEqual(300);
  });

  it("requests the JSON format from the instance", async () => {
    const fetchMock = mockFetchJson(samplePayload);
    vi.stubGlobal("fetch", fetchMock);
    const provider = new SearxngSearchProvider("http://localhost:8080/");
    await provider.search("hello world", 5);
    const calledUrl = String((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(calledUrl).toContain("http://localhost:8080/search?");
    expect(calledUrl).toContain("format=json");
    expect(calledUrl).toContain("q=hello+world");
  });

  it("returns an empty array when the payload has no results", async () => {
    vi.stubGlobal("fetch", mockFetchJson({ results: [] }));
    const provider = new SearxngSearchProvider("http://localhost:8080");
    expect(await provider.search("hello", 5)).toEqual([]);
  });

  it("rejects invalid instance URLs at construction", () => {
    expect(() => new SearxngSearchProvider("http://example.com")).toThrow();
    expect(() => new SearxngSearchProvider("not a url")).toThrow();
    expect(() => new SearxngSearchProvider("http://localhost:8080")).not.toThrow();
    expect(() => new SearxngSearchProvider("https://search.example.com")).not.toThrow();
  });

  it("throws SearchRequestError on HTTP errors", async () => {
    vi.stubGlobal("fetch", mockFetchJson("<html>forbidden</html>", { ok: false, status: 403 }));
    const provider = new SearxngSearchProvider("http://localhost:8080");
    await expect(provider.search("hello", 5)).rejects.toBeInstanceOf(SearchRequestError);
  });

  it("throws SearchRequestError on malformed JSON payloads", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError("Unexpected token");
        },
        text: async () => "<html></html>",
      })) as unknown as typeof fetch,
    );
    const provider = new SearxngSearchProvider("http://localhost:8080");
    await expect(provider.search("hello", 5)).rejects.toBeInstanceOf(SearchRequestError);
  });

  it("throws SearchTimeoutError when the request is aborted by the timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: unknown, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            );
          }),
      ) as unknown as typeof fetch,
    );
    const provider = new SearxngSearchProvider("http://localhost:8080", 50);
    await expect(provider.search("hello", 5)).rejects.toBeInstanceOf(SearchTimeoutError);
  });
});
