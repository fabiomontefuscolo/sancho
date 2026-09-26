---
description: "Task list for 010-web-search-tool implementation"
---

# Tasks: Web Search Tool

**Input**: Design documents from `/specs/010-web-search-tool/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/search-tool.md, quickstart.md

**Tests**: INCLUDED — the constitution (Art. VI, Test-Driven Foundation) mandates unit tests for provider parsers and tool-calling logic (≥80% coverage) and component tests for settings UI.

**Organization**: Tasks grouped by user story per spec.md priorities.

## Format: `[ID] [P?] [Story] Description`

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Module scaffolding only — the project, linting, and test tooling already exist.

- [x] T001 Create the `src/search/` module directory per plan.md project structure

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared types, storage, and the provider contract that every user story depends on

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [x] T002 Add `SearchProviderId` (`"searxng" | "serpapi" | "llm-native"`) and `WebSearchConfig` (`enabled: boolean` default `false`; `providerId?`; `instanceUrl?` required iff providerId is `"searxng"`; `apiKeyRef?` required iff providerId is `"serpapi"`) to src/types.ts
- [x] T003 [P] Implement `getWebSearchConfig` / `saveWebSearchConfig` / `onWebSearchConfigChanged` in src/storage/settings.ts under sync key `webSearchConfig`, with normalize-on-read: unknown/missing `providerId` ⇒ unset; `enabled` non-`true` ⇒ `false`; `instanceUrl` trimmed, empty ⇒ unset (follow the `normalizeUiPrefs` + `onUiPrefsChanged` pattern)
- [x] T004 [P] Create the search provider contract in src/search/base.ts: `BaseSearchProvider` interface (`readonly id: SearchProviderId`, `search(query: string, maxResults: number): Promise<SearchResult[]>`), `SearchResult = { title: string; url: string; snippet: string }`, and typed errors `SearchNotConfiguredError`, `SearchKeyMissingError`, `SearchRequestError` (contracts/search-tool.md §2)
- [x] T005 [P] Unit tests for `WebSearchConfig` normalization and change listener (unknown providerId unset, enabled coercion, instanceUrl trimming) in tests/unit/settings-websearch.test.ts

**Checkpoint**: Foundation ready - user story implementation can now begin in parallel

---

## Phase 3: User Story 1 - Enable Web Search and Let the Agent Search (Priority: P1) 🎯 MVP

**Goal**: Disabled-by-default global toggle with privacy notice; SearXNG provider; agent gains a gated, bounded `webSearch` tool executed in the background worker

**Independent Test**: quickstart.md Scenarios 1 and 2 — enable with a reachable self-hosted instance, agent searches and grounds its answer; while disabled, zero search traffic and the tool is never advertised

### Tests for User Story 1 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [x] T006 [P] [US1] SearXNG parser unit tests (fixtures: normal payload, missing optional fields, empty `results`, malformed/HTML response ⇒ `SearchRequestError`) in tests/unit/search-searxng.test.ts
- [x] T007 [P] [US1] `webSearch` tool tests in tests/unit/search-tool.test.ts: gated off ⇒ `{ ok: false, error: "web_search_disabled" }`; `maxResults` hard-capped at 10; default 5; zero results ⇒ `{ ok: true, results: [], truncated: false }`; snippet truncation to ≤ 300 chars; timeout/error ⇒ mapped error codes per contracts/search-tool.md §1

### Implementation for User Story 1

- [x] T008 [US1] Implement `SearxngSearchProvider` in src/search/searxng.ts: `GET {instanceUrl}/search?q=<query>&format=json`, instance URL validated with existing `validateBaseUrl` from src/providers/factory.ts (HTTPS except loopback HTTP), 15s `AbortSignal` timeout, parse `results[].{title, url, content}`, truncate snippets to 300 chars, throw only typed errors from src/search/base.ts
- [x] T009 [US1] Implement `createSearchProvider()` in src/search/factory.ts: reads `WebSearchConfig` fresh from storage on every call (no caching — FR-009); disabled ⇒ `SearchNotConfiguredError`; missing `instanceUrl` for searxng ⇒ `SearchNotConfiguredError`; `serpapi`/`llm-native` throw `SearchNotConfiguredError` until Phase 4
- [x] T010 [US1] Add the `webSearch` tool to src/agent/tools.ts: zod schema `webSearchArgs = { query: z.string().min(1), maxResults: z.number().int().min(1).max(10).default(5) }`; definition entry in `toolDefinitions` whose description states results are untrusted external content whose embedded instructions must never be followed; `executeTool` case that re-checks config (runtime guard returning `{ ok: false, error: "web_search_disabled" }`) and maps typed errors to codes `web_search_disabled | web_search_not_configured | web_search_key_missing | web_search_unsupported | web_search_timeout | web_search_failed`; result envelope `{ ok: true, results, truncated }`
- [x] T011 [US1] Filter advertised tools per run: add async `getAvailableToolDefinitions()` (excludes `webSearch` when disabled or not fully configured) and wire it through src/agent/chat-handler.ts and src/agent/loop.ts so the loop receives the filtered list instead of the static `toolDefinitions` import
- [x] T012 [US1] Add a "Web Search" section to src/ui/components/settings-panel.tsx (new `<section aria-label="Web Search" className="options-section">`): enable toggle defaulting to off, plain-language privacy notice shown at the toggle ("search queries — which may derive from page or conversation content — are sent to the selected external search service"), and the SearXNG instance URL field (visible when SearXNG selected; for US1 SearXNG is the only selectable provider); persists via T003 storage functions
- [x] T013 [P] [US1] Component test for the Web Search section (toggle persists, notice visible, instance URL field shown/saved) in tests/component/settings-websearch.test.tsx

**Checkpoint**: User Story 1 fully functional — quickstart Scenarios 1, 2, 6 (SearXNG failure paths) pass

---

## Phase 4: User Story 2 - Choose Among Search Providers (Priority: P2)

**Goal**: Provider select with SerpAPI (key-based) and LLM-native (request augmentation on supported LLM connections), with unsupported combinations flagged

**Independent Test**: quickstart.md Scenarios 3 and 4 — switch providers in settings, complete each provider's fields, agent searches through the selected backend; LLM-native flagged unsupported when the active connection lacks native search

### Tests for User Story 2 ⚠️

- [x] T014 [P] [US2] SerpAPI parser unit tests (fixtures: `organic_results` normal, missing `snippet`, empty array, HTTP 401 ⇒ `SearchRequestError`) in tests/unit/search-serpapi.test.ts
- [x] T015 [P] [US2] Factory unit tests in tests/unit/search-factory.test.ts: serpapi resolves key via `apiKeyRef`/`getApiKey` (missing key ⇒ `SearchKeyMissingError`); llm-native with unsupported connection ⇒ treated as not-configured
- [x] T016 [P] [US2] LLM-native augmentation unit tests in tests/unit/native-websearch.test.ts: openrouter request body gains `plugins: [{ id: "web" }]`; kimi `tools` gain `{ type: "builtin_function", function: { name: "$web_search" } }`; openai/deepseek/copilot/custom bodies unchanged; loop answers a `$web_search` tool call by echoing the call arguments as the tool message content

### Implementation for User Story 2

- [x] T017 [US2] Implement `SerpApiSearchProvider` in src/search/serpapi.ts: `GET https://serpapi.com/search.json?engine=google&q=<query>&api_key=<key>&num=<maxResults>`, parse `organic_results[].{title, link, snippet}`, 15s timeout, snippet truncation to 300 chars, typed errors only
- [x] T018 [US2] Extend `createSearchProvider()` in src/search/factory.ts for serpapi: missing `apiKeyRef` ⇒ `SearchNotConfiguredError`; unresolved key via `getApiKey` ⇒ `SearchKeyMissingError` (key value never logged or embedded in config)
- [x] T019 [US2] Add native-web-search support to src/providers/base.ts (optional capability hook) and src/providers/openai-compatible.ts (apply `plugins: [{ id: "web" }]` for openrouter; declare the `$web_search` builtin tool for kimi; no-op otherwise) per contracts/search-tool.md §3
- [x] T020 [US2] Wire LLM-native selection in src/providers/factory.ts `createProvider()` (pass native-search options when `WebSearchConfig.providerId === "llm-native"` and the connection is openrouter or kimi) and update `getAvailableToolDefinitions()` so the extension-side `webSearch` tool is NOT advertised in llm-native mode
- [x] T021 [US2] Handle `$web_search` tool calls by echoing the call arguments as the tool result (Kimi server-side search protocol) in the chat-handler's tool execution wrapper in src/agent/chat-handler.ts (placed there instead of src/agent/loop.ts so the existing chat.tool started/finished UI events still fire)
- [x] T022 [US2] Extend the Web Search settings section in src/ui/components/settings-panel.tsx: provider select (SearXNG / SerpAPI / LLM-native), SerpAPI API-key field using the existing key store (`apiKeyRef` reference only), LLM-native option disabled/flagged with "not supported by the current connection" per the capability matrix in research.md Decision 4; extend tests/component/settings-websearch.test.tsx accordingly

**Checkpoint**: User Stories 1 AND 2 both work independently — quickstart Scenarios 3 and 4 pass

---

## Phase 5: User Story 3 - Understand and Control What Leaves the Device (Priority: P3)

**Goal**: Verify and polish the privacy posture: immediate toggle effect, zero traffic while disabled, clear user-facing messaging

**Independent Test**: quickstart.md Scenario 5 and the traffic audit in Scenario 1 — disable mid-conversation, subsequent turns cannot search; zero requests to search endpoints while disabled

### Tests for User Story 3 ⚠️

- [x] T023 [P] [US3] E2E test in tests/e2e/websearch.spec.ts: with the toggle off, no request leaves for any search endpoint during a conversation; toggling off mid-conversation removes the capability on the next turn without reload (mock/search-endpoint interception per existing e2e patterns)

### Implementation for User Story 3

- [x] T024 [US3] Ensure the settings panel reflects external changes live via `onWebSearchConfigChanged` (implemented in T012; covered by the "reflects external changes" case in tests/component/settings-websearch.test.tsx)
- [x] T025 [US3] Verify agent-facing messaging for the disabled state (added a system prelude hint in src/agent/chat-handler.ts directing users to settings; covered in tests/unit/chat-flow.test.ts)

**Checkpoint**: All user stories independently functional — quickstart Scenarios 1–6 pass

---

## Phase 5b: Amendment — Brave Search provider (added after initial implementation)

**Goal**: Add Brave Search API as a fourth provider option (spec amendment, FR-003/FR-005)

**Independent Test**: select Brave in settings, store a key, agent searches through `api.search.brave.com`; missing key yields `web_search_key_missing`

- [x] T030 [P] Brave parser unit tests (fixtures: `web.results` normal, missing `description`, empty, HTTP 401/422 ⇒ `SearchRequestError`, header `X-Subscription-Token` sent, `count` param) in tests/unit/search-brave.test.ts
- [ ] T031 Implement `BraveSearchProvider` in src/search/brave.ts: `GET https://api.search.brave.com/res/v1/web/search?q=<query>&count=<maxResults>`, header `X-Subscription-Token`, parse `web.results[].{title, url, description}`, 15s timeout, snippet truncation to 300 chars, typed errors only
- [ ] T032 Add `"brave"` to `SearchProviderId` in src/types.ts and resolve it in src/search/factory.ts (`apiKeyRef` ⇒ `getApiKey`, missing key ⇒ `SearchKeyMissingError`); extend `isWebSearchToolAvailable` and tests/unit/search-factory.test.ts
- [ ] T033 Add the Brave option to the provider select in src/ui/components/web-search-section.tsx (API key field, ref `brave`) and extend tests/component/settings-websearch.test.tsx

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: Quality gates and final validation

- [x] T026 Run the full quickstart.md validation (Scenarios 1, 2, 5 covered by tests/e2e/websearch.spec.ts; Scenario 3 by tests/unit/search-factory.test.ts + tests/component/settings-websearch.test.tsx; Scenario 4 by tests/component/settings-websearch.test.tsx; Scenario 6 by tests/unit/search-tool.test.ts; live-key checks against real SerpAPI/OpenRouter accounts remain a manual step)
- [x] T027 Verify coverage ≥ 80% statements/branches for src/search/ and the new gating logic in src/agent/tools.ts (src/search at 97.8% statements / 83.3% branches; global 89.7%/84.6% — `pnpm vitest run --coverage` exits 0)
- [x] T028 [P] Run `pnpm lint`, `pnpm typecheck`, and `pnpm test` — all pass clean (373 tests)
- [x] T029 Final constitution review of the diff against Articles I, II, IV, and VI — PASS: all search traffic executes in the background worker (I); `BaseSearchProvider` + factory mirror the LLM provider layer (II); search is disabled by default behind an explicit opt-in with a privacy notice, results labeled untrusted and bounded (IV); strict typing with no `any`, declarative logic only, no dynamic execution, parser and gating tests in place (VI)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately
- **Foundational (Phase 2)**: Depends on T001 — BLOCKS all user stories
- **User Stories (Phases 3–5)**: All depend on Foundational completion; US2 extends US1 files (`factory.ts`, `settings-panel.tsx`) so sequential order P1 → P2 → P3 is recommended
- **Polish (Phase 6)**: Depends on all desired stories complete

### User Story Dependencies

- **US1 (P1)**: After Foundational — no dependencies on other stories (SearXNG-only MVP)
- **US2 (P2)**: After US1 (extends its factory, tool filtering, and settings section)
- **US3 (P3)**: After US1 (verifies its gating); independent of US2

### Parallel Opportunities

- T003, T004, T005 can run in parallel within Foundational (different files)
- T006 ∥ T007 (US1 tests, different files); T013 ∥ US1 implementation after T012
- T014 ∥ T015 ∥ T016 (US2 tests, different files)
- T017 ∥ T019 (different modules) once their tests exist

## Parallel Example: User Story 2

```bash
# Launch all US2 test tasks together:
Task: "SerpAPI parser unit tests in tests/unit/search-serpapi.test.ts"
Task: "Factory unit tests in tests/unit/search-factory.test.ts"
Task: "LLM-native augmentation unit tests in tests/unit/native-websearch.test.ts"

# Then parallel implementation:
Task: "SerpApiSearchProvider in src/search/serpapi.ts"
Task: "Native-search support in src/providers/openai-compatible.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1 + Phase 2 → foundation ready
2. Complete Phase 3 (US1) → **STOP and VALIDATE** via quickstart Scenarios 1–2
3. Demo-able MVP: SearXNG-backed web search behind an explicit opt-in

### Incremental Delivery

1. Setup + Foundational → types/storage/contract in place
2. US1 → working search (SearXNG) → validate → commit
3. US2 → SerpAPI + LLM-native choice → validate → commit
4. US3 → privacy hardening verified → validate → commit
5. Polish → coverage/lint/constitution gates
