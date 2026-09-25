# Implementation Plan: Web Search Tool

**Branch**: `010-web-search-tool` | **Date**: 2026-09-25 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/010-web-search-tool/spec.md`

## Summary

Give the agent a `webSearch` capability with user-selectable providers — self-hosted SearXNG, hosted SerpAPI, or the active LLM connection's native web search — gated behind a disabled-by-default global settings toggle with a privacy notice (constitution Art. IV). A new `src/search/` module mirrors the existing `src/providers/` pattern (`BaseSearchProvider` interface + factory); the tool reuses the established `toolDefinitions` + `executeTool` wiring, filtered out of the advertised tool list when disabled. LLM-native search is implemented as provider request augmentation (OpenRouter `plugins`, Kimi `$web_search` builtin), not an extension-executed tool. No new permissions, no manifest changes.

## Technical Context

**Language/Version**: TypeScript (strict, `any` barred)

**Primary Dependencies**: WXT (MV3 framework), React, zod (tool arg schemas), chrome.storage APIs

**Storage**: `chrome.storage.sync` for `WebSearchConfig` (toggle, provider, instance URL, key reference); SerpAPI key via existing `apiKeyRef` storage in `chrome.storage.local` (`src/storage/local.ts`)

**Testing**: Vitest (unit: parsers, factory, gating), React Testing Library (settings section), Playwright (e2e smoke)

**Target Platform**: Chrome extension, Manifest V3 (background service worker executes all search traffic)

**Project Type**: browser extension (single project, `src/` + `tests/`)

**Performance Goals**: search request timeout 15s; results bounded (default 5, hard cap 10; snippets ≤ 300 chars) to protect context window

**Constraints**: no new permissions/host access; all network calls from background worker; declarative tool logic only (no dynamic execution); 80% coverage gate on new orchestration logic

**Scale/Scope**: 1 new tool, 3 provider implementations, 1 settings section, ~6 new source files

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Article | Principle                      | Verdict                                                                                                                                                                                                   |
| ------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I       | MV3 core architecture          | PASS — all search traffic from the background service worker; no persistent in-memory state (config read from `chrome.storage` per run); no content-script involvement                                    |
| II      | Unified provider & tool layer  | PASS — new `BaseSearchProvider` interface + factory mirrors `BaseLLMProvider` pattern; `webSearch` joins the deterministic loop with existing iteration caps                                              |
| III     | Local agent & ACP              | PASS (N/A) — ACP connections don't gain an extension-side search tool; local agents keep their own tools. Loopback HTTP for SearXNG reuses existing `validateBaseUrl` rule                                |
| IV      | Browser automation & security  | PASS — search is off by default, requires explicit global opt-in with privacy notice declared in spec.md (FR-001/002); queries bounded; results treated as untrusted external content in tool description |
| V       | React UI & state sync          | PASS — settings section is React with hooks; config persisted in `chrome.storage.sync`, UI syncs via storage listeners                                                                                    |
| VI      | Typing, hygiene, quality gates | PASS — strict types, zod-validated tool args, no `eval`, parser unit tests per provider, pre-commit lint gates apply                                                                                      |
| —       | Test-Driven Foundation         | PASS — unit tests for both parsers, factory, gating, settings normalization; component test for the settings section                                                                                      |
| —       | Least Privilege                | PASS — no new permissions; `host_permissions` already `<all_urls>`                                                                                                                                        |
| —       | Privacy by Default             | PASS — disabled by default; explicit opt-in; zero search traffic while disabled (SC-002)                                                                                                                  |

**Gate result: PASS — no violations, no Complexity Tracking entries required.**

## Project Structure

### Documentation (this feature)

```text
specs/010-web-search-tool/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── search-tool.md   # Phase 1 output
└── tasks.md             # Phase 2 output (/speckit.tasks — NOT created here)
```

### Source Code (repository root)

```text
src/
├── search/                  # NEW — mirrors src/providers/
│   ├── base.ts              # BaseSearchProvider interface, SearchResult, typed errors
│   ├── searxng.ts           # SearXNG JSON API client + parser
│   ├── serpapi.ts           # SerpAPI client + parser
│   └── factory.ts           # createSearchProvider() from WebSearchConfig
├── agent/
│   ├── tools.ts             # MOD — webSearch definition, args schema, execute case, runtime guard
│   └── chat-handler.ts      # MOD — advertise filtered tool list (exclude webSearch when disabled)
├── providers/
│   ├── base.ts              # MOD — optional native-web-search capability hook
│   ├── openai-compatible.ts # MOD — OpenRouter plugins / Kimi $web_search augmentation
│   └── factory.ts           # MOD — pass native-search options when llm-native selected
├── storage/
│   └── settings.ts          # MOD — get/save/onChanged for WebSearchConfig
├── types.ts                 # MOD — WebSearchConfig, SearchProviderId
└── ui/components/
    └── settings-panel.tsx   # MOD — "Web Search" section (toggle, notice, provider select, fields)

tests/
├── unit/
│   ├── search-searxng.test.ts    # NEW — parser fixtures, error paths
│   ├── search-serpapi.test.ts    # NEW — parser fixtures, error paths
│   ├── search-factory.test.ts    # NEW — config resolution, typed errors
│   └── search-tool.test.ts       # NEW — gating, result capping, error envelope
└── component/
    └── settings-websearch.test.tsx # NEW — toggle, provider switching, conditional fields
```

**Structure Decision**: Single-project layout (existing). New code lives in a dedicated `src/search/` module paralleling `src/providers/`; all other changes are surgical edits to established files. No new entrypoints, no manifest changes.

## Complexity Tracking

No constitution violations — table omitted.

## Post-Design Constitution Re-Check

Re-evaluated after Phase 1 design (research.md, data-model.md, contracts/, quickstart.md): all gates remain **PASS**. Notably:

- LLM-native augmentation is declarative request configuration (Art. VI compliant — no dynamic execution).
- Kimi `$web_search` echo handling is a named, unit-tested branch in the agent loop, not generic code execution.
- Untrusted-content labeling in the tool description addresses prompt-injection concerns (Art. IV) for externally sourced snippets.
