import { validateBaseUrl } from "../providers/factory";
import {
  SEARCH_TIMEOUT_MS,
  SearchRequestError,
  SearchTimeoutError,
  truncateSnippet,
  type BaseSearchProvider,
  type SearchResult,
} from "./base";

interface SearxngResultEntry {
  title?: unknown;
  url?: unknown;
  content?: unknown;
}

export class SearxngSearchProvider implements BaseSearchProvider {
  readonly id = "searxng";
  private readonly instanceUrl: string;
  private readonly timeoutMs: number;

  constructor(instanceUrl: string, timeoutMs: number = SEARCH_TIMEOUT_MS) {
    validateBaseUrl(instanceUrl);
    this.instanceUrl = instanceUrl.endsWith("/") ? instanceUrl : `${instanceUrl}/`;
    this.timeoutMs = timeoutMs;
  }

  async search(query: string, maxResults: number): Promise<SearchResult[]> {
    const url = new URL("search", this.instanceUrl);
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        throw new SearchRequestError(
          `SearXNG returned HTTP ${response.status} — check that the instance URL is correct and JSON output is enabled`,
        );
      }
      const payload: unknown = await response.json();
      const entries = Array.isArray((payload as { results?: unknown }).results)
        ? ((payload as { results: unknown[] }).results as SearxngResultEntry[])
        : [];
      return entries.slice(0, maxResults).map((entry) => ({
        title: typeof entry.title === "string" ? entry.title : "",
        url: typeof entry.url === "string" ? entry.url : "",
        snippet: typeof entry.content === "string" ? truncateSnippet(entry.content) : "",
      }));
    } catch (error) {
      if (error instanceof SearchRequestError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new SearchTimeoutError("SearXNG");
      }
      if (error instanceof SyntaxError) {
        throw new SearchRequestError(
          "SearXNG returned a non-JSON response — enable JSON output in the instance settings",
        );
      }
      throw new SearchRequestError(
        `SearXNG request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
