import {
  SEARCH_TIMEOUT_MS,
  SearchRequestError,
  SearchTimeoutError,
  truncateSnippet,
  type BaseSearchProvider,
  type SearchResult,
} from "./base";

const SERPAPI_ENDPOINT = "https://serpapi.com/search.json";

interface SerpApiResultEntry {
  title?: unknown;
  link?: unknown;
  snippet?: unknown;
}

export class SerpApiSearchProvider implements BaseSearchProvider {
  readonly id = "serpapi";
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(apiKey: string, timeoutMs: number = SEARCH_TIMEOUT_MS) {
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  async search(query: string, maxResults: number): Promise<SearchResult[]> {
    const url = new URL(SERPAPI_ENDPOINT);
    url.searchParams.set("engine", "google");
    url.searchParams.set("q", query);
    url.searchParams.set("api_key", this.apiKey);
    url.searchParams.set("num", String(maxResults));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        throw new SearchRequestError(
          response.status === 401 || response.status === 403
            ? `SerpAPI rejected the API key (HTTP ${response.status}) — check the key in settings`
            : `SerpAPI returned HTTP ${response.status}`,
        );
      }
      const payload: unknown = await response.json();
      const entries = Array.isArray((payload as { organic_results?: unknown }).organic_results)
        ? ((payload as { organic_results: unknown[] }).organic_results as SerpApiResultEntry[])
        : [];
      return entries.slice(0, maxResults).map((entry) => ({
        title: typeof entry.title === "string" ? entry.title : "",
        url: typeof entry.link === "string" ? entry.link : "",
        snippet: typeof entry.snippet === "string" ? truncateSnippet(entry.snippet) : "",
      }));
    } catch (error) {
      if (error instanceof SearchRequestError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new SearchTimeoutError("SerpAPI");
      }
      throw new SearchRequestError(
        `SerpAPI request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
