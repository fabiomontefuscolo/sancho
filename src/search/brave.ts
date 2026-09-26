import {
  SEARCH_TIMEOUT_MS,
  SearchRequestError,
  SearchTimeoutError,
  truncateSnippet,
  type BaseSearchProvider,
  type SearchResult,
} from "./base";

const BRAVE_ENDPOINT = "https://api.search.brave.com/res/v1/web/search";

interface BraveResultEntry {
  title?: unknown;
  url?: unknown;
  description?: unknown;
}

export class BraveSearchProvider implements BaseSearchProvider {
  readonly id = "brave";
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(apiKey: string, timeoutMs: number = SEARCH_TIMEOUT_MS) {
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  async search(query: string, maxResults: number): Promise<SearchResult[]> {
    const url = new URL(BRAVE_ENDPOINT);
    url.searchParams.set("q", query);
    url.searchParams.set("count", String(maxResults));

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: "application/json", "X-Subscription-Token": this.apiKey },
      });
      if (!response.ok) {
        throw new SearchRequestError(
          response.status === 401 || response.status === 422
            ? `Brave Search rejected the API key (HTTP ${response.status}) — check the key in settings`
            : `Brave Search returned HTTP ${response.status}`,
        );
      }
      const payload: unknown = await response.json();
      const web = (payload as { web?: { results?: unknown } }).web;
      const entries = Array.isArray(web?.results) ? (web.results as BraveResultEntry[]) : [];
      return entries.slice(0, maxResults).map((entry) => ({
        title: typeof entry.title === "string" ? entry.title : "",
        url: typeof entry.url === "string" ? entry.url : "",
        snippet: typeof entry.description === "string" ? truncateSnippet(entry.description) : "",
      }));
    } catch (error) {
      if (error instanceof SearchRequestError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new SearchTimeoutError("Brave Search");
      }
      throw new SearchRequestError(
        `Brave Search request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
