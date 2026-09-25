# Quickstart: Web Search Tool Validation

**Spec**: [spec.md](spec.md) | **Contracts**: [contracts/search-tool.md](contracts/search-tool.md)

## Prerequisites

- Extension built and loaded (`pnpm dev` or `pnpm build` + load unpacked).
- At least one LLM connection configured (settings → Connection).
- For SearXNG: a reachable instance with JSON output enabled (`search.formats` includes `json` in its `settings.yml`); `http://localhost:8080` is fine.
- For SerpAPI: a valid API key.

## Automated checks

```bash
pnpm test            # unit: parsers, factory, gating, result capping
pnpm test:component  # settings Web Search section interactions
pnpm e2e             # smoke: toggle on → tool advertised; toggle off → absent
```

Coverage gate: new search module and tool gating at ≥ 80% statements/branches (constitution).

## Scenario 1 — Default-off privacy (FR-001/008, SC-002)

1. Fresh profile → open settings → **Web Search** section shows the toggle **off** with the privacy notice visible.
2. Chat: ask "What's the latest Node.js LTS version?" → agent answers without searching, and mentions web search can be enabled in settings.
3. DevTools network tab on the worker: zero requests to any search endpoint.

## Scenario 2 — SearXNG end-to-end (P1)

1. Settings → Web Search: enable, provider **SearXNG**, instance `http://localhost:8080` → saved without requiring a key.
2. Chat: "Search the web for today's top Hacker News story and summarize it."
3. Expect: `webSearch` tool call visible in the conversation, ≤ 5 results by default, agent's answer grounded in titles/snippets.
4. Repeat with "give me 20 results" phrasing → still capped at 10 (SC-004).

## Scenario 3 — SerpAPI key flow (FR-005)

1. Provider **SerpAPI** without a stored key → settings shows key-required state; chat search request yields the `web_search_key_missing` path, agent directs to settings.
2. Enter key → search succeeds; key never appears in conversation, logs, or synced settings export.

## Scenario 4 — LLM-native gating (FR-006)

1. With an OpenRouter connection: **LLM-native** is selectable → chat "search the web for …" works with no search-provider fields.
2. Switch the connection to OpenAI → reopen settings: **LLM-native** is flagged unsupported; agent cannot search until provider choice changes.

## Scenario 5 — Live toggle (FR-009)

1. Mid-conversation with search working, open settings in another tab, disable the toggle.
2. Next message: agent no longer searches (tool absent; if attempted, `web_search_disabled`), no reload performed.

## Scenario 6 — Failure paths (FR-011, SC-005)

1. SearXNG URL pointing at a dead port → agent relays a check-the-instance message; conversation continues.
2. Invalid SerpAPI key → agent relays a check-the-key message.
3. (Optional) throttle network to >15s → timeout surfaces as a explainable failure, loop not stalled.
