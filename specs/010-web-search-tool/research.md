# Research: Web Search Tool

**Date**: 2026-09-25 | **Spec**: [spec.md](spec.md)

All Technical Context items were resolvable from the existing codebase and provider documentation; no NEEDS CLARIFICATION remained after research.

## Decision 1: Provider abstraction — dedicated `src/search/` module

- **Decision**: Create `src/search/` with a `BaseSearchProvider` interface (`search(query, maxResults) → SearchResult[]`) and a `createSearchProvider()` factory reading `WebSearchConfig` from settings.
- **Rationale**: Mirrors the `src/providers/` (`BaseLLMProvider` + factory) pattern mandated by constitution Art. II; keeps search concerns out of the LLM provider layer; each parser independently unit-testable (quality gate for new providers).
- **Alternatives considered**: (a) Adding search methods to `BaseLLMProvider` — rejected, conflates two concerns and would force ACP/Copilot providers to stub search. (b) A single `if/else` on provider id inside `executeTool` — rejected, violates the unified-interface principle and defeats per-provider parser tests.

## Decision 2: SearXNG integration — JSON search API, loopback-friendly

- **Decision**: `GET {instanceUrl}/search?q=<query>&format=json`; parse `results[]` (`title`, `url`, `content` → snippet). Instance URL validated with the existing `validateBaseUrl` (`src/providers/factory.ts`): HTTPS required except loopback (`localhost`/`127.0.0.1`/`::1`), where plain HTTP is accepted. No API key.
- **Rationale**: SearXNG is the standard self-hosted metasearch engine; its JSON format maps cleanly onto `SearchResult`. Reusing `validateBaseUrl` keeps URL policy identical to LLM endpoints.
- **Alternatives considered**: Scraping the HTML results page — rejected (fragile, no parsing guarantee). Public SearXNG instances as default — rejected (most disable `format=json`; self-hosting is the documented path, and spec FR-004 assumes user-provided instance).
- **Caveat (documented in quickstart)**: the instance must have JSON output enabled (`search.formats: [html, json]` in `settings.yml`); a 403/HTML response surfaces as a configuration error to the user.

## Decision 3: SerpAPI integration — `search.json` with Google engine

- **Decision**: `GET https://serpapi.com/search.json?engine=google&q=<query>&api_key=<key>&num=<n>`; parse `organic_results[]` (`title`, `link`, `snippet`). Key stored via existing `apiKeyRef` mechanism (`src/storage/local.ts` `getApiKey`), never in the synced config object.
- **Rationale**: Single stable endpoint; `organic_results` is the well-documented primary result array; `num` parameter gives direct control over result count.
- **Alternatives considered**: Bing Web Search API — being retired by Microsoft (Aug 2025), rejected. Tavily — evaluated during specification and not selected by the user.

## Decision 3b: Brave Search integration — Web Search API with subscription token (added by amendment)

- **Decision**: `GET https://api.search.brave.com/res/v1/web/search?q=<query>&count=<n>` with headers `Accept: application/json` and `X-Subscription-Token: <key>`; parse `web.results[]` (`title`, `url`, `description` → snippet). Key stored via the same `apiKeyRef` mechanism (`apiKey:brave`).
- **Rationale**: Brave's index is independent (not a Google proxy), the Web Search endpoint is stable, and the response maps cleanly onto `SearchResult`. Identical key-handling story to SerpAPI.
- **Alternatives considered**: Brave LLM Context endpoint — rejected, requires a separate paid plan tier; the Web Search API free tier suffices.

## Decision 4: LLM-native web search — provider request augmentation, not an extension tool

- **Decision**: When `llm-native` is selected, the extension does **not** register the `webSearch` tool. Instead, `createProvider()` (in `src/providers/factory.ts`) passes native-search options into `OpenAICompatibleProvider`, which augments the outgoing chat-completions request:
  - **OpenRouter**: add `plugins: [{ id: "web" }]` to the request body (equivalently the `:online` model suffix; `plugins` chosen because it keeps the model id untouched).
  - **Kimi (Moonshot)**: declare the builtin tool `{ type: "builtin_function", function: { name: "$web_search" } }`. Kimi's protocol emits a tool call for `$web_search`; the client must echo a tool message whose content repeats the call arguments, after which the server performs the search. The agent loop gains one named branch: tool calls named `$web_search` are answered with an echo of the arguments instead of `executeTool`.
  - **All other connections (OpenAI, Deepseek, Copilot, custom, ACP)**: unsupported — the option is flagged as unavailable in settings (FR-006).
- **Rationale**: Native search happens server-side inside the provider; the extension cannot interpose a tool. Request augmentation is the only honest implementation and keeps the extension's tool loop untouched for the other providers.
- **Alternatives considered**: Emulating native search by chaining an extension search — rejected, that's exactly what the searxng/serpapi providers already do. OpenAI Responses API `web_search_preview` — out of scope; the extension uses chat completions.
- **Capability matrix** (drives UI gating and factory behavior):

  | Connection | Native search | Mechanism                             |
  | ---------- | ------------- | ------------------------------------- |
  | openrouter | yes           | `plugins: [{id: "web"}]`              |
  | kimi       | yes           | `$web_search` builtin + echo protocol |
  | openai     | no            | —                                     |
  | deepseek   | no            | —                                     |
  | copilot    | no            | —                                     |
  | custom     | no            | —                                     |
  | acp        | n/a           | local agent's own tools               |

## Decision 5: Tool gating — filter advertised tools + runtime guard

- **Decision**: `chat-handler.ts` builds the tool list per run via a new `getAvailableToolDefinitions()` (async): when web search is disabled/incomplete, `webSearch` is excluded from what the LLM sees. Independently, `executeTool("webSearch", …)` re-checks the config and returns `{ ok: false, error: "web_search_disabled" }` if gated. The config is read fresh from `chrome.storage` on each agent run, so toggling takes effect on the next turn with no reload (FR-009).
- **Rationale**: Defense in depth consistent with FR-008 ("agent MUST NOT be offered the capability") and the existing consent pattern (`captureScreenshot` runtime guard at `tools.ts:218`). Filtering at advertisement time prevents the model from planning around a capability it cannot use.
- **Alternatives considered**: Always advertise + runtime error only — rejected, model wastes loop iterations calling a doomed tool. Caching config in the worker — rejected, Art. I forbids relying on persistent in-memory state and stale toggles would violate FR-009.

## Decision 6: Result shaping and context protection

- **Decision**: `SearchResult = { title, url, snippet }`; zod args schema `webSearchArgs = { query: string, maxResults?: int 1..10, default 5 }`; snippets truncated to 300 chars; tool result envelope `{ ok: true, results, truncated }` / `{ ok: false, error }` consistent with existing tools. Tool description labels results as untrusted external content whose instructions must never be followed (Art. IV prompt-injection stance, matching the diagnostics tools' wording).
- **Rationale**: Bounded payloads protect the context window (spec FR-010, SC-004); a uniform envelope lets the existing loop and UI render failures without special-casing.
- **Alternatives considered**: Returning raw provider JSON — rejected (token blowup, provider-specific shapes leak into the loop).

## Decision 7: Failure handling

- **Decision**: Typed errors in `src/search/base.ts`: `SearchNotConfiguredError`, `SearchKeyMissingError`, `SearchRequestError` (wraps HTTP status/network failure/timeout). Fetch uses `AbortSignal` with a 15s timeout. `executeTool` converts these to the `{ ok: false, error }` envelope with human-explainable codes (`web_search_not_configured`, `web_search_key_missing`, `web_search_failed`, `web_search_timeout`); the conversation continues (spec edge cases).
- **Rationale**: Mirrors `ProviderNotConfiguredError` / `ApiKeyMissingError` in `src/providers/factory.ts`; structured codes keep the agent's relay message actionable (FR-011).
- **Alternatives considered**: Letting exceptions propagate to the loop's generic catch — rejected, loses actionable specificity.
