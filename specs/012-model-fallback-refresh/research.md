# Research: Model Fallback & Availability Refresh

**Feature**: `specs/012-model-fallback-refresh` | **Date**: 2026-12-08

All Technical Context items were resolvable from the repository and installed dependencies —
no open NEEDS CLARIFICATION remains.

## R1 — How provider "model unavailable" failures surface through the AI SDK

- **Decision**: Classify with `APICallError.isInstance(error)` (imported from `ai`), requiring
  `statusCode ∈ {400, 404, 422}` AND a body/message match of model-related patterns
  (`model` + `not found | not supported | not available | does not exist | unknown | invalid |
retired | disabled | deprecated | no longer`, plus code-style tokens like `model_not_found`,
  `model_not_supported`). Statuses 401/403/429 and 5xx are explicitly excluded. Ambiguous
  errors are treated as NOT model-unavailable (spec assumption: err on not falling back).
- **Rationale**: Verified in installed `@ai-sdk/provider@2.0.4`: `APICallError` exposes
  `statusCode?`, `responseBody?`, `data?`, `isRetryable`, and `static isInstance()`; it is
  re-exported from `ai@5.0.260`. Because 400/404 are non-retryable, the SDK's internal
  `maxRetries` (default 2) does not delay or duplicate our own fallback attempts.
- **Alternatives considered**: Matching on message text only (rejected: brittle across
  providers); probing availability with a cheap pre-request (rejected in spec: adds latency
  to every message).

## R2 — Where the retry belongs

- **Decision**: Inside `OpenAICompatibleProvider.streamChat`, guarded by an "emitted" flag —
  retry only if no `onDelta`/`onReasoningDelta`/`onToolCall` has fired for the current call.
  Attempt budget (≤ 3 distinct models) and the fetched candidate list are instance state;
  since `createProvider()` runs per user message, instance scope == per-message scope
  (spec FR-004/FR-006).
- **Rationale**: The provider sees the raw error object (status + body) before it is flattened
  to a string; model-unavailable failures occur at request time, so the emitted-guard makes
  retry safe; every round of the agent tool loop is covered automatically by the same
  instance. Model errors mid-loop (after tool calls) still retry because the guard is
  per-`streamChat`-call, while the budget is per-instance.
- **Alternatives considered**: Retry in `runAgentLoop` (rejected: error arrives pre-flattened
  via `onError`; would need error-type plumbing through `StreamEvents`); retry in
  `chat-handler` (rejected: only sees the final session error string).

## R3 — Listing models across providers

- **Decision**: New `src/providers/models.ts` with `listOpenAIModels({baseUrl, apiKey, headers?})`
  parsing the OpenAI-style `{ data: [{ id }] }` shape, and `listModelsForConfig(config, apiKey?)`
  dispatching: `copilot` → existing `listCopilotModels()` (keeps its chat-capability and
  `/chat/completions` endpoint filters plus Copilot auth headers); `api` → generic lister with
  the stored key; `acp` → unsupported. Non-OK responses and malformed payloads throw with a
  clear message (drives the settings error line and the fallback "no candidates" path).
- **Rationale**: OpenAI, Kimi, Deepseek, and OpenRouter all expose OpenAI-compatible
  `GET {base}/models`; the generic parser covers them, and Copilot's stricter filtering is
  already implemented and tested in `src/auth/copilot.ts`.
- **Alternatives considered**: Per-provider listers (rejected: duplicated code for identical
  shapes); capability filtering for generic providers (rejected: metadata is inconsistent
  outside Copilot — return all ids).

## R4 — Fallback candidate selection

- **Decision**: `orderFallbackCandidates(providerId, models, exclude)` — removes excluded
  (already-attempted) models; for `copilot` first emits live-list entries matching a small
  built-in preference constant (e.g. `gpt-4.1` family first), then the remaining list order;
  other providers use pure list order. Candidates are fetched lazily once per provider
  instance and cached on the instance.
- **Rationale**: Satisfies FR-005 with zero user configuration; intersecting the preference
  list with the live list makes stale preference entries harmless.
- **Alternatives considered**: User-configured fallback chain (rejected for v1 per spec
  assumptions); random/first-only pick (rejected: unpredictable UX).

## R5 — Persisting and announcing a successful fallback

- **Decision**: The factory composes the provider's `onFallback(from, to)` hook to (a)
  `saveProviderConfig({...config, model: to})` and (b) invoke the caller-supplied hook.
  `chat-handler.runConversation` supplies that hook: it appends a note
  (`[model <from> unavailable — switched to <to>]`) to the assistant transcript and posts it
  as a normal `chat.delta`, so it renders live and persists with the message.
- **Rationale**: `providerConfig` lives in `chrome.storage.sync` and `createProvider` already
  reads it per message, so persistence automatically takes effect on the next message
  (SC-005); reusing `chat.delta` avoids a new envelope and UI renderer (constitution V stays
  satisfied because the worker remains the source of truth and the note is persisted into the
  conversation record).
- **Alternatives considered**: New `chat.notice` envelope + transient banner (rejected: more
  surface, and the notice would not persist in history); silent switch (rejected by spec
  FR-008).

## R6 — Refresh protocol and caching for the settings model list

- **Decision**: Replace `copilot.models.list` / `copilot.models.state` with
  `settings.models.list` (request payload `{ refresh?: boolean }`) and `settings.models.state`
  (payload `{ models, fetchedAt, error? }`). Single request → single response:
  `refresh: false` answers from the `chrome.storage.local` cache when present (else fetches
  live); `refresh: true` always fetches live and rewrites the cache. The settings panel issues
  `{refresh:false}` then `{refresh:true}` on mount (instant paint + fresh data, preserving
  today's auto-fetch behavior); the refresh button sends `{refresh:true}`. Cache key:
  `providerId|baseUrl`. Handler lives in a new `src/agent/models-handler.ts`;
  `copilot-auth-handler.handleModels` is removed.
- **Rationale**: Both bridge ends ship together so the rename is safe; single-response
  semantics keep the port protocol trivially testable; the cache satisfies FR-13/FR-14
  (instant render, last-known list survives failures and offline opens).
- **Alternatives considered**: One request emitting two state events (cache then live) —
  rejected: harder to reason about and to test; TTL-based auto-expiry (rejected: explicit
  freshness display + manual refresh is simpler and matches the spec).

## R7 — Settings UI degradation rules

- **Decision**: One shared picker component path for `api` and `copilot`: dropdown when a
  non-empty list is available; free-text input otherwise (custom endpoints without listing,
  missing saved API key, or fetch failure). The saved selection is always merged into the
  options and labeled `(unavailable)` when absent from the live list. For `api`, listing is
  only attempted when `hasApiKey` is true; otherwise a hint tells the user to save the key.
  `acp` shows no model field (unchanged).
- **Rationale**: Mirrors the existing Copilot degradation behavior, generalized; keeps FR-16/17
  testable as pure component states.
- **Alternatives considered**: Always-dropdown with disabled state (rejected: blocks custom
  endpoints that legitimately lack `/models`).
