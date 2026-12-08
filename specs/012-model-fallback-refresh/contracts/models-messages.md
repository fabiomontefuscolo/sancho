# Contracts: Model list bridge messages & provider HTTP dependencies

**Feature**: `specs/012-model-fallback-refresh` | **Date**: 2026-12-08

The extension's only "API" surface is the typed UI ↔ background port protocol
(`src/bridge/messages.ts`, envelopes over `chrome.runtime.Port`). This feature replaces the
Copilot-only model-list messages with generalized ones and adds an outbound HTTP dependency.

## 1. Bridge envelope changes

### Removed

| Envelope                      | Was                                    |
| ----------------------------- | -------------------------------------- |
| `request copilot.models.list` | `{}` → trigger Copilot model fetch     |
| `event copilot.models.state`  | `{ models: string[]; error?: string }` |

Both ends ship together; no compatibility shim is required.

### Added

#### `request settings.models.list` (UI → background)

```jsonc
{
  "kind": "request",
  "type": "settings.models.list",
  "id": "<uuid>",
  "payload": {
    "refresh": false, // optional; false/absent = cache-first, true = force live fetch
  },
}
```

Semantics:

- Uses the **saved** `ProviderConfig` (the panel saves before/asks user to save when config
  differs — listing never accepts ad-hoc credentials from the UI).
- `method: "acp"` → responds with an error payload (unsupported).
- `method: "api"` without a saved key → error payload instructing to save the key first.
- `refresh: false` with a cache hit → cached entry, no network I/O.
- `refresh: false` without cache, or `refresh: true` → live fetch; success rewrites the cache.

#### `event settings.models.state` (background → UI)

```jsonc
{
  "kind": "event",
  "type": "settings.models.state",
  "id": "<uuid>",
  "payload": {
    "models": ["gpt-4.1", "gpt-4o"], // last-known list; [] only if none was ever retrieved
    "fetchedAt": 1733683200000, // epoch ms of the shown list; null if never retrieved
    "error": "…", // optional; present when THIS request failed —
    // models/fetchedAt then describe the retained cache
  },
}
```

Invariants:

- Exactly one `settings.models.state` per `settings.models.list` request.
- A failed refresh never clears previously cached `models`/`fetchedAt` (FR-013/FR-014).
- `error` strings are plain language, safe to render directly.

### Unchanged but reused

- `event chat.delta` — carries the fallback notice text (see data-model.md); no schema change.
- `event chat.error` — carries the plain-language model-unavailable error on fallback
  exhaustion; no schema change.
- `event settings.state` — reflects the persisted `model` after a fallback on next
  `settings.get`; no schema change.

## 2. Outbound HTTP contract (background → provider)

### `GET {baseUrl}/models` (api providers) / `GET https://api.githubcopilot.com/models` (copilot)

Request:

- Headers: `authorization: Bearer <key-or-copilot-session-token>`; Copilot adds the existing
  editor/chat headers (unchanged from `src/auth/copilot.ts`).
- No body; no new permissions (hosts already covered by existing provider traffic).

Response consumed (OpenAI-compatible):

```jsonc
{ "data": [{ "id": "model-id" /* provider extras ignored */ }] }
```

- Generic providers: every string `id` is accepted.
- Copilot: existing filters apply (chat capability, `/chat/completions` endpoint support).

Failure mapping:

- non-2xx / malformed JSON / missing `data` → throw `Error("model list request failed (<status>)")`
  style plain message → becomes `settings.models.state.error` or the fallback
  "no candidates" path.

## 3. Provider module contract (internal, type-level)

```ts
// src/providers/openai-compatible.ts — new optional options
interface ModelFallbackHooks {
  // live list, ordered; the provider passes its attempted set so the caller of record
  // (factory) excludes already-tried models
  candidates: (attempted: ReadonlySet<string>) => Promise<string[]>;
  onFallback?: (from: string, to: string) => void | Promise<void>;
}

// src/providers/factory.ts
createProvider(hooks?: {
  onModelFallback?: (from: string, to: string) => void | Promise<void>;
}): Promise<BaseLLMProvider>
```

Guarantees:

- Retry only before first emitted event of the current call (FR-003).
- ≤ 3 distinct models per provider instance (FR-004); failed models never retried.
- `onFallback` fires exactly once per switch decision (from = the model that just failed,
  to = the candidate about to be tried), awaited before the retried attempt streams; a failing
  hook never breaks the retry, and persistence happens before the caller hook resolves.
- Classifier negatives (auth/rate-limit/network/ambiguous) never trigger a switch (FR-001, R1).
