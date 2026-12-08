# Data Model: Model Fallback & Availability Refresh

**Feature**: `specs/012-model-fallback-refresh` | **Date**: 2026-12-08

No new persisted domain entities beyond one storage record; the rest are in-memory or
transcript-level shapes. Types shown are descriptive, not final code.

## Persisted

### ProviderConfig (existing — `chrome.storage.sync`, key `providerConfig`)

| Field        | Type                          | Notes                                                                |
| ------------ | ----------------------------- | -------------------------------------------------------------------- |
| `method`     | `"api" \| "acp" \| "copilot"` | fallback/listing apply to `api` + `copilot` only                     |
| `providerId` | string                        | e.g. `openai`, `kimi`, `deepseek`, `openrouter`, `custom`, `copilot` |
| `baseUrl`    | string                        | used as the model-list base for `api`                                |
| `model`      | string                        | **mutated by fallback**: replaced with the working model (FR-007)    |
| `apiKeyRef`  | string                        | key lookup for `api` listing                                         |
| `acp?`       | `{ hostName, token? }`        | untouched                                                            |

**Validation**: unchanged (`handleSettingsSet` rules). Fallback writes preserve every other
field verbatim — only `model` changes.

### ModelsCacheEntry (new — `chrome.storage.local`, key `modelsCache`)

Single storage key holding a record keyed by connection:

```text
modelsCache: Record<CacheKey, ModelsCacheEntry>
CacheKey          = `${providerId}|${baseUrl}`        // e.g. "copilot|https://api.githubcopilot.com"
ModelsCacheEntry  = { models: string[]; fetchedAt: number }   // fetchedAt = epoch ms
```

| Rule                                                                            | Source     |
| ------------------------------------------------------------------------------- | ---------- |
| Written only on a successful live fetch                                         | FR-014, R6 |
| Never expires automatically; freshness is surfaced to the user instead          | R6         |
| Read on settings open (`refresh:false`) and never required for chat to function | FR-014     |
| Failed refresh leaves the previous entry untouched                              | FR-013     |

## In-memory (per user message / per provider instance)

### FallbackState (inside `OpenAICompatibleProvider`)

| Field        | Type               | Purpose                                                 |
| ------------ | ------------------ | ------------------------------------------------------- |
| `attempted`  | `Set<string>`      | models tried for this message; never retried (FR-004)   |
| `candidates` | `string[] \| null` | lazily fetched live list, fetched at most once (FR-006) |
| budget       | constant 3         | max distinct models per message (FR-004)                |

### Attempt-loop state transitions (one `streamChat` call)

```text
attempt(model) ── success ──▶ emit deltas → onDone
      │
      ├─ error, emitted content already?  ──▶ onError(original)          [FR-003: no switch]
      ├─ error, not model-unavailable?    ──▶ onError(original)          [R1 classifier]
      ├─ error, budget exhausted?         ──▶ onError(plain-language)    [FR-009]
      └─ error, model-unavailable, clean ──▶ candidates()?
                ├─ none / fetch failed    ──▶ onError(plain-language)    [FR-009]
                └─ next candidate ──▶ onFallback(from,to) → persist+notice → attempt(next)
```

## Transient / transcript-level

### Fallback notice (not a stored entity)

Rendered as assistant text inside the affected message and persisted with the conversation:

```text
[model <from> unavailable — switched to <to>]
```

### Bridge payloads (see contracts/models-messages.md)

| Payload                        | Fields                                                            |
| ------------------------------ | ----------------------------------------------------------------- |
| `settings.models.list` request | `{ refresh?: boolean }`                                           |
| `settings.models.state` event  | `{ models: string[]; fetchedAt: number \| null; error?: string }` |

## Relationships

```text
ProviderConfig.model ──(unavailable at request time)──▶ FallbackState ──(success)──▶ ProviderConfig.model (updated)
ModelsCacheEntry ◀──(written by)── settings.models.list handler ──(read by)──▶ settings panel picker
available-model list ──(ordered by)──▶ fallback candidates (excludes attempted, Copilot preference first)
```
