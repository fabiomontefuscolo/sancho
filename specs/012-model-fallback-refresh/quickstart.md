# Quickstart: Validating Model Fallback & Availability Refresh

**Feature**: `specs/012-model-fallback-refresh` | **Date**: 2026-12-08

Prerequisites: repo deps installed (`pnpm install`, then `pnpm postinstall` for `.wxt/`).

## 1. Automated checks (must all pass)

```bash
pnpm typecheck     # strict TS, no any
pnpm lint          # eslint + hooks rules
pnpm test          # vitest incl. new suites; enforces ≥80% coverage gate on
                   # src/{agent,providers,search,storage}
pnpm build         # WXT production build succeeds
```

New/updated suites that prove the feature (see plan.md § Source Code for paths):

| Suite                                             | Proves                                                                                                                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/model-errors.test.ts`                 | classifier: 400/404/422 + model patterns → true; 401/403/429/5xx, non-API errors, ambiguous bodies → false (FR-001)                                                       |
| `tests/unit/models.test.ts`                       | generic `/models` parser, Copilot delegation, candidate ordering & exclusion (FR-005)                                                                                     |
| `tests/unit/openai-compatible.test.ts` (extended) | retry-before-first-delta only; ≤3 models; failed model never retried; `onFallback` fired; plain error when candidates unavailable (FR-002/3/4/9)                          |
| `tests/unit/factory.test.ts` (extended)           | api + copilot wired; ACP untouched; successful fallback persists `providerConfig.model` (FR-007/FR-010)                                                                   |
| `tests/unit/models-handler.test.ts`               | cache-first vs `refresh:true`; cache written on success, retained on failure; no-key and ACP error payloads (FR-011…14, FR-17)                                            |
| `tests/unit/chat-flow.test.ts` (extended)         | fallback notice appears as `chat.delta` and persists in the conversation (FR-008)                                                                                         |
| `tests/unit/loopback-validation.test.ts`          | Scenarios A + B against a real loopback HTTP stub: live-list fallback, ≤3 attempts, plain-language exhaustion error                                                       |
| `tests/component/options.test.tsx` (extended)     | dropdown for api+copilot; refresh button issues `refresh:true`; error line; updated-at; `(unavailable)` marker; custom-endpoint free-text; no-key degradation (FR-011…17) |

## 2. Manual end-to-end validation (dev build)

Setup: `pnpm dev`, load the extension, open the side panel.

### Scenario A — automatic fallback (User Story 1)

1. Run a stub OpenAI-compatible server on loopback that:
   - answers `GET /v1/models` with `{ "data": [{ "id": "good-model" }] }`;
   - answers `POST /v1/chat/completions` with HTTP 404
     `{"error":{"message":"The model 'dead-model' does not exist","code":"model_not_found"}}`
     when the request body's `model` is `dead-model`, and a normal SSE stream otherwise.
2. Settings → API key method → endpoint `http://127.0.0.1:<port>/v1`, model `dead-model`, any key → Save.
3. Send any chat message.
4. **Expect**: a complete answer streams; the message contains
   `[model dead-model unavailable — switched to good-model]`; reopening Settings shows
   `good-model` as the saved selection; the next message succeeds with no 404 attempt first
   (stub logs show a single chat call).

### Scenario B — fallback exhaustion (User Story 1, error path)

Same stub, but `/v1/models` returns only `dead-model`. **Expect**: no retry storm (≤ 3
attempts), and the chat shows the plain-language "model unavailable — pick a model in
Settings" error, not a raw JSON dump.

### Scenario C — refresh & freshness (User Story 2)

1. Settings with a working provider: model list renders immediately with an "updated …"
   timestamp (from cache on second open).
2. Press **Refresh**: list and timestamp update; stub log shows one `GET /v1/models`.
3. Stop the stub, press **Refresh** again: an error line appears and the previous list stays.
4. Edit the stub list to drop the saved model, refresh: the saved model remains selectable,
   labeled `(unavailable)`.

### Scenario D — API provider degradation (User Story 3)

1. Remove the saved API key (or select a fresh provider id **and save it**): the model field is a
   text input with a "save the API key to list models" hint.
2. Point at a stub without `/v1/models` (404): text input remains; chat + fallback error
   path still behave per Scenario B.

## 3. Regression spot-checks

- Copilot connection (real account): connect, refresh list, chat — unchanged happy path.
- ACP method: settings show no model picker; chat unaffected.
- `pnpm test:e2e` — existing Playwright flows still green.
