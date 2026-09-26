import type { SearchProviderId } from "../types";

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface BaseSearchProvider {
  readonly id: SearchProviderId;
  search(query: string, maxResults: number): Promise<SearchResult[]>;
}

export const SEARCH_SNIPPET_MAX_CHARS = 300;
export const SEARCH_TIMEOUT_MS = 15_000;

export type SearchNotConfiguredReason = "disabled" | "incomplete" | "unsupported";

export class SearchNotConfiguredError extends Error {
  readonly reason: SearchNotConfiguredReason;

  constructor(message: string, reason: SearchNotConfiguredReason = "incomplete") {
    super(message);
    this.name = "SearchNotConfiguredError";
    this.reason = reason;
  }
}

export class SearchKeyMissingError extends Error {
  constructor(ref: string) {
    super(`search API key missing for ${ref} — add it on the settings page`);
    this.name = "SearchKeyMissingError";
  }
}

export class SearchRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchRequestError";
  }
}

export class SearchTimeoutError extends SearchRequestError {
  constructor(provider: string) {
    super(`${provider} search timed out`);
    this.name = "SearchTimeoutError";
  }
}

export function truncateSnippet(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= SEARCH_SNIPPET_MAX_CHARS) return collapsed;
  return `${collapsed.slice(0, SEARCH_SNIPPET_MAX_CHARS - 1)}…`;
}
