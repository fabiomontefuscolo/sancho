---
description: "Task list for Model Fallback & Availability Refresh (012)"
---

# Tasks: Model Fallback & Availability Refresh

**Input**: Design documents from `/specs/012-model-fallback-refresh/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/models-messages.md, quickstart.md

**Tests**: INCLUDED — the project constitution (Principle VI + Quality Gates) mandates unit
tests for provider/orchestration changes and component tests for UI changes, with a ≥80%
coverage gate on `src/{agent,providers,search,storage}`. Write tests first; ensure they fail
before implementing.

**Organization**: Tasks grouped by user story (spec.md) for independent implementation/testing.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable (different files, no dependency on incomplete tasks)
- **[Story]**: [US1]/[US2]/[US3] mapping to spec.md user stories

## Phase 1: Setup (Shared Infrastructure)

- [x] T001 Confirm baseline is green on a clean tree: run `pnpm typecheck && pnpm lint && pnpm test` (no file changes; establishes the pre-feature reference)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The model lister is shared by US1 (fallback candidates) and US2 (settings listing)

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [x] T002 [P] Write failing unit tests in `tests/unit/models.test.ts` for the new lister module: (a) `listOpenAIModels` parses `{ "data": [{ "id": "x" }] }` into `["x"]`, sends `authorization: Bearer <key>`, throws plain `Error` on non-2xx / malformed JSON / missing `data`; (b) `listModelsForConfig` dispatches `method:"copilot"` → `listCopilotModels`, `method:"api"` → generic lister against `config.baseUrl` with the passed key, `method:"acp"` → throws unsupported; (c) `orderFallbackCandidates(providerId, models, exclude)` removes every excluded id, for `"copilot"` emits live-list entries matching `COPILOT_FALLBACK_PREFERENCE` first then remaining list order, for other providerIds returns pure list order
- [x] T003 Implement `src/providers/models.ts` to make T002 pass: export `listOpenAIModels({ baseUrl, apiKey, headers?, fetchImpl? })`, `listModelsForConfig(config: ProviderConfig, apiKey: string | null, fetchImpl?)`, `orderFallbackCandidates(providerId, models, exclude: ReadonlySet<string>)`, and the `COPILOT_FALLBACK_PREFERENCE` constant (small ordered list, e.g. `["gpt-4.1", "gpt-4o", "gpt-4.1-mini"]` — intersected with the live list so stale entries are harmless); reuse `listCopilotModels` from `src/auth/copilot.ts`; injectable `fetchImpl` for tests (pattern from `src/auth/copilot.ts`)

**Checkpoint**: lister + ordering available — user story implementation can begin

---

## Phase 3: User Story 1 — Automatic fallback when the selected model is unavailable (Priority: P1) 🎯 MVP

**Goal**: A chat request whose selected model was retired by the provider silently retries with
an available model (≤3 distinct models, only before content is emitted), persists the working
model as the saved selection, and shows an in-conversation notice; exhaustion yields a
plain-language error pointing to settings.

**Independent Test**: quickstart.md Scenario A + B — stub server 404s `dead-model`, serves
`good-model`; message gets a complete answer, notice `[model dead-model unavailable — switched
to good-model]` appears and persists, `providerConfig.model` becomes `good-model`, next message
makes a single chat call; with no alternatives, a plain-language error appears (no raw JSON).

### Tests for User Story 1 (write first, must FAIL)

- [x] T004 [P] [US1] Write classifier tests in `tests/unit/model-errors.test.ts`: `isModelUnavailableError` returns true for `APICallError` instances (construct via the `ai` export or mock shape accepted by `APICallError.isInstance`) with status 400/404/422 and bodies containing model-failure patterns (`"The model 'x' does not exist"`, `model_not_found`, `model_not_supported`, `"has been retired"`, `"no longer available"`); returns false for statuses 401/403/429/500, for non-API errors, for 400s whose body does not mention a model (e.g. content-filter), and for `undefined` status
- [x] T005 [P] [US1] Extend `tests/unit/openai-compatible.test.ts` with fallback suites using the existing global-fetch mock + `sseBody` helpers: (a) first call 404 model-error for `dead-model`, second call SSE success — assert exactly two chat requests whose JSON bodies carry `model:"dead-model"` then `model:"good-model"`, deltas delivered once, `onFallback("dead-model","good-model")` called exactly once; (b) no retry when a delta was already emitted before the error; (c) non-model error (401) → no retry; (d) budget: with candidates `["a","b","c","d"]` all failing, at most 3 distinct models attempted and the failed model never repeated across two `streamChat` calls on the same provider instance; (e) `candidates()` throwing or returning only the failed model → `onError` receives the plain-language message ("model … unavailable … settings") and no raw response body
- [x] T006 [P] [US1] Extend `tests/unit/factory.test.ts`: for `method:"api"` and `method:"copilot"` the returned provider receives fallback wiring (candidates sourced from `listModelsForConfig` minus attempted, ordered per T003); invoking the composed fallback hook persists `providerConfig.model` via `saveProviderConfig` with every other field preserved verbatim and then invokes the caller-supplied `onModelFallback`; `method:"acp"` providers get no fallback wiring; `createProvider()` without hooks still works (signature stays backward compatible)
- [x] T007 [P] [US1] Extend `tests/unit/chat-flow.test.ts`: when the provider switches models mid-run, a `chat.delta` envelope with text `[model <from> unavailable — switched to <to>]` is posted and the note is included in the persisted assistant message; when fallback is exhausted the port receives `chat.error` whose message is the plain-language settings-pointing text

### Implementation for User Story 1

- [x] T008 [US1] Implement `src/providers/model-errors.ts` (makes T004 pass): export `isModelUnavailableError(error: unknown): boolean` using `APICallError.isInstance` from `ai`, requiring `statusCode ∈ {400, 404, 422}` AND a case-insensitive match on `responseBody`/`data`/`message` of `model` plus one of `not found | not supported | not available | does not exist | unknown | invalid | retired | disabled | deprecated | no longer` (incl. code tokens `model_not_found`, `model_not_supported`); explicitly false for 401/403/429/5xx; conservative — ambiguous ⇒ false (spec assumption)
- [x] T009 [US1] Implement the retry loop in `src/providers/openai-compatible.ts` (makes T005 pass): add optional `fallbacks?: { candidates: () => Promise<string[]>; onFallback?: (from: string, to: string) => void | Promise<void> }` to `OpenAICompatibleOptions`; track per-instance `attempted: Set<string>` and lazily-fetched `candidates` (fetched at most once per instance — FR-006); wrap the existing `streamChat` body in an attempt loop with an `emitted` flag set by `onDelta`/`onReasoningDelta`/`onToolCall`; retry only when `!emitted && isModelUnavailableError(err) && budget remains` (max 3 distinct models per instance — FR-004); on switch, await `onFallback(from, to)` (its own errors must not break the retry) and rebuild the chat model with the new id; terminal failure emits the original error, or the plain-language `model <id> is unavailable and no replacement could be determined — open the settings page to pick an available model` when candidates are unavailable/empty (FR-009)
- [x] T010 [US1] Wire fallback + persistence in `src/providers/factory.ts` (makes T006 pass): `createProvider(hooks?: { onModelFallback?: (from: string, to: string) => void | Promise<void> })`; for `method:"copilot"` and `method:"api"` pass `fallbacks` whose `candidates` calls `listModelsForConfig(config, apiKey)` + `orderFallbackCandidates(config.providerId, models, attempted)` and whose `onFallback` first `saveProviderConfig({ ...config, model: to })` then calls `hooks?.onModelFallback`; leave the `acp` branch untouched (FR-010)
- [x] T011 [US1] Post the in-conversation notice in `src/agent/chat-handler.ts` (makes T007 pass): in `runConversation`, call `createProvider({ onModelFallback })` where the hook builds the note `\n\n[model ${from} unavailable — switched to ${to}]\n\n`, appends it to `assistantText`, and posts it as a `chat.delta` envelope (same shape as existing deltas, FR-008)

**Checkpoint**: US1 fully functional and independently testable — this is the MVP

---

## Phase 4: User Story 2 — Refreshable, truthful model list in settings (Priority: P2)

**Goal**: Settings shows the cached model list instantly with its retrieval time, a Refresh
control forces a live fetch, failures are visible without clearing the last-known list, and a
saved selection missing from the list stays selectable but marked `(unavailable)`.

**Independent Test**: quickstart.md Scenario C — instant cached render + timestamp, Refresh
updates list/time, failed refresh shows an error line while the list stays, dropped saved model
remains selectable labeled `(unavailable)`.

### Tests for User Story 2 (write first, must FAIL)

- [x] T012 [P] [US2] Write `tests/unit/models-handler.test.ts` (deps injected like `makeCopilotAuthHandlers`): `refresh:false` with cache hit answers from cache with stored `fetchedAt` and performs no fetch; cache miss falls through to live fetch and writes cache; `refresh:true` always fetches live and rewrites cache; live failure answers `{ models: <cached or []>, fetchedAt: <cached or null>, error }` leaving the stored cache untouched; `method:"acp"` and missing-API-key (`api`) produce plain-language error payloads ("save the API key first" for the latter); exactly one `settings.models.state` event per request
- [x] T013 [P] [US2] Extend `tests/unit/messages.test.ts`: `settings.models.list` request payload `{ refresh?: boolean }` and `settings.models.state` payload `{ models: string[]; fetchedAt: number | null; error?: string }` pass `isEnvelope`/type checks; the removed `copilot.models.list` / `copilot.models.state` types are gone from `UiToBackground`/`BackgroundToUi` (compile-level assertions via `@ts-expect-error` assignments to the envelope unions, enforced by `pnpm typecheck`)
- [x] T014 [P] [US2] Extend `tests/component/options.test.tsx` (copilot method): cached list renders immediately with an "updated …" line; the Refresh button issues `settings.models.list` with `{ refresh: true }` and shows a busy state until the state event arrives; a state payload with `error` renders the error line while keeping the list; the saved selection absent from `models` appears as an option labeled `<id> (unavailable)` and stays selected; update the existing bridge mocks in that file (`CopilotModelsPayload` import, `copilotModels`/`copilotModelsList` stubs) to the new `models`/`modelsList` API so the suite compiles against the renamed hook

### Implementation for User Story 2

- [x] T015 [P] [US2] Add cache helpers to `src/storage/local.ts`: `getModelsCache(): Promise<Record<string, { models: string[]; fetchedAt: number }>>`, `getModelsCacheEntry(key)`, `saveModelsCacheEntry(key, models)` writing under the single `chrome.storage.local` key `modelsCache` with cache key format `` `${providerId}|${baseUrl}` `` (data-model.md); `fetchedAt` = `Date.now()` epoch ms; entries never auto-expire
- [x] T016 [P] [US2] Update `src/bridge/messages.ts` per contracts/models-messages.md: remove `copilot.models.list`/`copilot.models.state` and `CopilotModelsPayload`; add `Envelope<"settings.models.list", { refresh?: boolean }>` to `UiToBackground` and `Envelope<"settings.models.state", { models: string[]; fetchedAt: number | null; error?: string }>` to `BackgroundToUi`
- [x] T017 [US2] Implement `src/agent/models-handler.ts` exporting `handleModelsList(payload: { refresh?: boolean }, port)` per T012 semantics (uses saved `getProviderConfig`, `getApiKey(config.apiKeyRef)`, `listModelsForConfig`, cache helpers from T015; `acp` → error payload); register `"settings.models.list"` in `entrypoints/background.ts` and add it to `SEQUENTIAL_OPS` so the mount pair (`refresh:false` then `refresh:true`) is dispatched in order; remove `handleModels` from `src/agent/copilot-auth-handler.ts`, its `"copilot.models.list"` registration in `entrypoints/background.ts`, and the superseded `handleModels` suites in `tests/unit/copilot-auth-handler.test.ts` (must land together with T016 to keep the build green)
- [x] T018 [US2] Update `src/ui/hooks/useOptionsBridge.ts`: replace `copilotModels`/`copilotModelsList` with `models: { models: string[]; fetchedAt: number | null; error: string | null; loading: boolean }` fed by `settings.models.state`, and `modelsList(refresh?: boolean)` posting `settings.models.list` (sets `loading:true` until the state event arrives, cleared on arrival and when the post fails); apply last-write-wins by `fetchedAt` — ignore an incoming `settings.models.state` whose non-null `fetchedAt` is older than the currently held one, so a stale cache response can never overwrite fresh live data; keep the `postOrError` failure path; rewire `entrypoints/options/main.tsx` to pass the new `models`/`modelsList` bridge props into `SettingsPanel` (replaces `copilotModels`/`copilotModelsList`)
- [x] T019 [US2] Update the copilot section of `src/ui/components/settings-panel.tsx`: send `modelsList(false)` then `modelsList(true)` (instant cache paint + auto-refresh, preserving current behavior) only when the saved config from `settings.state` has `method:"copilot"` and auth is connected — the list always describes the saved connection, never unsaved form edits; render the dropdown from bridge `models` with the saved selection merged in and suffixed ` (unavailable)` when absent from the live list; add a Refresh button (disabled while `loading`), the `error` line, and an "Updated <time>" caption from `fetchedAt`; keep the free-text fallback when no list has ever been retrieved

**Checkpoint**: US1 and US2 both work independently; copilot settings UX is truthful and refreshable

---

## Phase 5: User Story 3 — Model picker for API-key providers (Priority: P3)

**Goal**: The API-key method gets the same picker (dropdown + refresh + freshness + unavailable
marking), degrading to free-text entry when listing is impossible (no saved key, endpoint
without listing support); the local ACP method is unchanged.

**Independent Test**: quickstart.md Scenario D — with a saved key the model field lists the
provider's models and refreshes; without a key (or with `/models` 404) it is a text input with
a "save the API key to list models" hint; settings save flow unaffected.

### Tests for User Story 3 (write first, must FAIL)

- [x] T020 [P] [US3] Extend `tests/component/options.test.tsx` (api method): with `hasApiKey:true` and a delivered list the model field is a `<select>` with Refresh + updated-at + `(unavailable)` marking parity with copilot; for `providerId === "custom"` with a delivered list, manual entry remains possible (FR-016 "always") — text input with the retrieved models as suggestions; with `hasApiKey:false` it renders the text input plus the "save the API key to list models" hint and issues no list request; when the state event carries an `error` (e.g. endpoint without `/models`) the text input remains with the error line; saving a config with a different `providerId|baseUrl` re-requests the list for the new saved connection (unsaved form edits issue no requests)
- [x] T021 [P] [US3] Extend `tests/unit/models-handler.test.ts` for the `api` path: listing uses the saved `config.baseUrl` + stored key; cache keys `openai|https://api.openai.com/v1` and `custom|http://127.0.0.1:9/v1` are stored/read independently; loopback `http` base URLs are accepted (reuse `isLoopbackUrl` semantics — no new validation)

### Implementation for User Story 3

- [x] T022 [US3] Generalize the model picker in `src/ui/components/settings-panel.tsx` for `method === "api"` (makes T020 pass): extract the copilot picker block into a shared render path used by both methods; issue `modelsList(false)` then `modelsList(true)` only when the saved config has `method:"api"` and a saved key, keyed on the saved `providerId|baseUrl` — when the form diverges from the saved config, keep showing the saved connection's list without issuing requests; for `providerId === "custom"` free-text entry MUST remain available even when a list loads — render the text input with the retrieved models as suggestions (e.g. `<datalist>`) instead of a select-only picker (FR-016); free-text `<input>` remains for the no-key / error / never-listed cases with the hint copy; ACP branch untouched
- [x] T023 [US3] Update `src/ui/hooks/useOptionsBridge.ts` (makes T020's provider-switch case pass): reset `models` state (`{ models: [], fetchedAt: null, error: null, loading: false }`) when a new `modelsList` request is issued for a different connection than the last delivered state, so stale lists never render for the wrong provider

**Checkpoint**: all three user stories independently functional

---

## Phase 6: Polish & Cross-Cutting Concerns

- [x] T024 Run the full quality gate: `pnpm typecheck && pnpm lint && pnpm test` — strict TS clean, ESLint clean, ≥80% statements/branches coverage gate green on `src/{agent,providers,search,storage}`; fix any gaps with focused tests (not coverage hacks)
- [x] T025 [P] Execute quickstart.md manual validation: Scenarios A–D against a loopback stub server with `pnpm dev`, plus `pnpm build` succeeds; record outcomes in the PR description
- [x] T026 [P] Regression: `pnpm test:e2e` green; verify `AGENTS.md` needs no update (no new top-level layout/commands were introduced — confirm and note in PR)

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: none — start immediately
- **Foundational (Phase 2)**: after T001 — BLOCKS all user stories (lister shared by US1 + US2)
- **US1 (Phase 3)**: after Phase 2 — no dependency on US2/US3
- **US2 (Phase 4)**: after Phase 2 — independent of US1 (shares only the Phase-2 lister); T017 must land together with T016 (envelope rename is atomic)
- **US3 (Phase 5)**: after US2 (extends the same panel/hook files: T019→T022, T018→T023)
- **Polish (Phase 6)**: after all targeted stories

### User Story Dependencies

- **US1 (P1)**: standalone after Foundational — delivers the MVP (chat keeps working)
- **US2 (P2)**: standalone after Foundational — delivers truthful/refreshable copilot list
- **US3 (P3)**: builds on US2's UI files — generalizes the picker to api providers

### Within Each User Story

- Tests first, confirmed failing → implementation → suite green
- US1 chain: T008 → T009 → T010 → T011 (each imports the previous)
- US2 chain: (T015 ∥ T016) → T017 → T018 → T019
- US3 chain: T022 and T023 after their US2 predecessors

### Parallel Opportunities

- Phase 2: T002 alone (test-first)
- US1: T004, T005, T006, T007 in parallel (four different test files)
- US2: T012, T013, T014 in parallel; then T015 ∥ T016
- US3: T020 ∥ T021
- Polish: T025 ∥ T026

---

## Parallel Example: User Story 1

```bash
# All US1 test files at once (different files, no interdependency):
Task: "Classifier tests in tests/unit/model-errors.test.ts"            # T004
Task: "Provider retry suites in tests/unit/openai-compatible.test.ts"  # T005
Task: "Factory wiring suites in tests/unit/factory.test.ts"            # T006
Task: "Notice suites in tests/unit/chat-flow.test.ts"                  # T007

# Then the implementation chain (sequential):
Task: "src/providers/model-errors.ts"        # T008
Task: "src/providers/openai-compatible.ts"   # T009
Task: "src/providers/factory.ts"             # T010
Task: "src/agent/chat-handler.ts"            # T011
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. T001 baseline → Phase 2 (T002–T003) → Phase 3 (T004–T011)
2. **STOP and VALIDATE**: quickstart Scenarios A + B
3. Deliverable: the extension never "just stops working" on model retirement again

### Incremental Delivery

1. Setup + Foundational → shared lister ready
2. - US1 → automatic fallback (MVP) → demo
3. - US2 → refreshable truthful copilot list → demo
4. - US3 → picker parity for API-key providers → demo
5. Polish → gates + manual + e2e validation

### Parallel Team Strategy

After Phase 2: one track takes US1 (providers/agent), another takes US2 (bridge/storage/UI);
US3 follows US2; Polish last.

---

## Notes

- [P] tasks = different files, no incomplete-task dependencies
- Commit per logical group using Conventional Commits scoped to the spec: `feat(012): …`, `test(012): …` (AGENTS.md); pre-commit hook runs lint-staged
- The `copilot.models.*` → `settings.models.*` envelope rename (T016+T017) must land atomically — both bridge ends ship together
- Do not edit `.output/` or `.wxt/`; run `pnpm postinstall` if `.wxt/` types are stale
