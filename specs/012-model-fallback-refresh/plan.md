# Implementation Plan: Model Fallback & Availability Refresh

**Branch**: `012-model-fallback-refresh` | **Date**: 2026-12-08 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/012-model-fallback-refresh/spec.md`

## Summary

When a cloud provider retires the user's selected model, chat requests fail with a raw provider
error and the extension appears broken; the settings model list is stale with no way to refresh
it. This feature adds (1) automatic, bounded fallback to an available model — detected via a
conservative `APICallError` classifier, retried inside `OpenAICompatibleProvider` before any
content is emitted, persisted as the new selection, and announced inline in the conversation —
and (2) a cached, on-demand-refreshable model list in settings for every cloud connection
method, with visible fetch errors, a retrieval timestamp, and unavailable-selection marking.
The local ACP agent method is explicitly out of scope for both.

## Technical Context

**Language/Version**: TypeScript 5.6 (`strict: true`, no `any`), React 18

**Primary Dependencies**: WXT 0.19 (Chrome MV3), `ai` 5.0.260 (`streamText`, `APICallError`),
`@ai-sdk/openai-compatible` 1.0.54, zod 4

**Storage**: `chrome.storage.sync` (`providerConfig` — fallback persists the replacement model
here), `chrome.storage.local` (new `modelsCache` record; existing `copilotAuth`)

**Testing**: Vitest + Testing Library (`tests/unit`, `tests/component`), Playwright e2e;
coverage gate ≥ 80% statements/branches on `src/providers`, `src/storage`, `src/agent`, `src/search`

**Target Platform**: Chrome extension, Manifest V3 (ephemeral service worker + side panel/options UI)

**Project Type**: Browser extension (single package, WXT entrypoints + `src/` modules)

**Performance Goals**: Normal (non-fallback) requests add zero overhead; a fallback adds at most
one model-list request plus up to 2 retried chat requests per user message; settings model list
loads in < 5 s (SC-004), cached list renders instantly

**Constraints**: Stateless event-driven service worker (transient state in `chrome.storage.local`);
no new extension permissions; model-list requests go only to the already-configured provider with
existing credentials; ESLint strict + Prettier gates

**Scale/Scope**: ~6 source modules touched/added (`src/providers/{model-errors,models,openai-compatible,factory}.ts`,
`src/agent/{models-handler,chat-handler}.ts`, bridge + settings UI), ~10 test files

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Principle                         | Gate                                                                                                                                                                                                 | Status  |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| I. MV3 Core                       | Worker stays stateless; model-list cache lives in `chrome.storage.local`, not memory; UI↔worker sync via structured port envelopes                                                                   | ✅ PASS |
| II. Unified Provider Layer        | Fallback implemented inside the `BaseLLMProvider` subclass (`OpenAICompatibleProvider`), provider-agnostic; retry budget explicitly bounded (≤ 3 models per message) per the runaway-protection rule | ✅ PASS |
| III. Local Agent & ACP            | ACP provider untouched; fallback and listing exclude `method === "acp"`                                                                                                                              | ✅ PASS |
| IV. Browser Automation & Security | Not touched (no page content, screenshots, or DOM changes)                                                                                                                                           | ✅ N/A  |
| V. React UI & State Sync          | Model list, freshness, and errors flow from the worker via new bridge envelopes; no UI-local persistence                                                                                             | ✅ PASS |
| VI. Strict Typing & Quality Gates | No `any`; new logic unit-tested; 80% coverage gate preserved; provider changes ship with parser/retry tests as required for provider work                                                            | ✅ PASS |
| Privacy by Default                | Only new outbound call is `GET {provider base}/models` to the user's configured provider with their existing credentials                                                                             | ✅ PASS |

**Result**: no violations → Complexity Tracking not required.

_Post-design re-check (after Phase 1)_: design artifacts introduce no new persistence beyond
`chrome.storage.local` (Principle I ✅), no new permissions or outbound hosts beyond the
configured providers (Privacy ✅), no provider-contract changes outside the unified layer
(Principle II ✅), and every behavior above maps to a planned test in quickstart.md
(Principle VI ✅). Gates remain green.

## Project Structure

### Documentation (this feature)

```text
specs/012-model-fallback-refresh/
├── plan.md              # This file
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/           # Phase 1 output
│   └── models-messages.md
└── tasks.md             # Phase 2 output (/speckit.tasks - NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
src/
├── providers/
│   ├── base.ts                # unchanged (BaseLLMProvider contract)
│   ├── model-errors.ts        # NEW: isModelUnavailableError classifier (APICallError-based)
│   ├── models.ts              # NEW: generic GET {base}/models lister + listModelsForConfig dispatcher
│   │                          #      + fallback candidate ordering (Copilot preference list)
│   ├── openai-compatible.ts   # fallback retry loop (emitted-guard, ≤3 attempts, onFallback hook)
│   ├── factory.ts             # wires fallbacks + persistence for api/copilot; createProvider(hooks)
│   └── acp.ts                 # unchanged (out of scope)
├── agent/
│   ├── models-handler.ts      # NEW: settings.models.list handler (cache-first / live refresh)
│   ├── chat-handler.ts        # passes onModelFallback → inline transcript notice via chat.delta
│   └── copilot-auth-handler.ts# handleModels removed (superseded by models-handler)
├── auth/copilot.ts            # listCopilotModels unchanged (reused by models.ts)
├── bridge/messages.ts         # copilot.models.* → settings.models.* envelopes (+fetchedAt)
├── storage/local.ts           # modelsCache read/write helpers (chrome.storage.local)
└── ui/
    ├── hooks/useOptionsBridge.ts        # modelsList(refresh) action + {models,fetchedAt,error,loading} state
    └── components/settings-panel.tsx    # dropdown for api+copilot, refresh button, updated-at,
                                         # error line, "(unavailable)" marker, free-text degradation

tests/
├── unit/        # model-errors, models lister, provider fallback, factory wiring,
│                # models-handler, messages contract, chat-handler notice (+ update copilot-auth-handler, factory)
└── component/   # settings-panel refresh/error/marker/degradation flows (+ update existing)
```

**Structure Decision**: Single existing WXT extension package; changes slot into the current
`src/providers` / `src/agent` / `src/bridge` / `src/storage` / `src/ui` layout and the existing
`tests/unit` + `tests/component` split. No new top-level directories.

## Complexity Tracking

> No constitution violations — section intentionally empty.
