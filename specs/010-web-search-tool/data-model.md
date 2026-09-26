# Data Model: Web Search Tool

**Date**: 2026-09-25 | **Spec**: [spec.md](spec.md)

## Entities

### WebSearchConfig (persisted, `chrome.storage.sync`, key `webSearchConfig`)

| Field         | Type               | Required    | Notes                                                                                                                                                     |
| ------------- | ------------------ | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`     | `boolean`          | yes         | Default `false` (FR-001). Master gate for all search traffic.                                                                                             |
| `providerId`  | `SearchProviderId` | no          | Required to search; absent ⇒ "not fully configured".                                                                                                      |
| `instanceUrl` | `string`           | conditional | Required iff `providerId === "searxng"`. Validated by `validateBaseUrl` (HTTPS, or HTTP on loopback).                                                     |
| `apiKeyRef`   | `string`           | conditional | Required iff `providerId` is `"serpapi"` or `"brave"`. Indirect reference; the key itself lives in `chrome.storage.local` via the existing API-key store. |

```ts
type SearchProviderId = "searxng" | "serpapi" | "brave" | "llm-native";
```

**Validation rules** (normalized on read, same pattern as `normalizeUiPrefs`):

- Unknown/missing `providerId` ⇒ treated as unset.
- `enabled` coerced to boolean; anything non-`true` ⇒ `false`.
- `instanceUrl` trimmed; empty string ⇒ unset.
- `llm-native` is only _effective_ when the active LLM connection supports native search (capability matrix in research.md Decision 4); storage may hold the selection, but gating logic treats unsupported combinations as not-configured (FR-006).

**State transitions**: none (plain settings record). Writes: settings panel only. Reads: settings panel, `chat-handler` (tool filtering), `executeTool` (runtime guard), search factory.

### SearchResult (transient, never persisted)

| Field     | Type     | Notes                                |
| --------- | -------- | ------------------------------------ |
| `title`   | `string` | From provider payload; may be empty. |
| `url`     | `string` | Result link.                         |
| `snippet` | `string` | Truncated to ≤ 300 chars.            |

Produced by provider parsers (`searxng.ts`, `serpapi.ts`); consumed only by the tool result envelope. Bounded per query: default 5, hard cap 10 (FR-010).

### SearchProvider (interface, not data)

Implementations: `SearxngSearchProvider`, `SerpApiSearchProvider`, `BraveSearchProvider`. LLM-native is **not** a `SearchProvider` implementation — it is request augmentation on the LLM provider (research.md Decision 4).

## Relationships

```text
WebSearchConfig ──(factory)──▶ SearchProvider ──(search)──▶ SearchResult[]
      │
      ├── enabled=false ──▶ webSearch tool hidden + runtime-guarded
      └── providerId=llm-native ──▶ options injected into LLM provider at creation
```

## Storage keys touched

| Key                         | Area                   | Change                  |
| --------------------------- | ---------------------- | ----------------------- |
| `webSearchConfig`           | `chrome.storage.sync`  | NEW                     |
| `apiKeys` (via `apiKeyRef`) | `chrome.storage.local` | reused, unchanged shape |

No changes to `Conversation`, `AgentSession`, or message models.
