---
description: "Task list for feature implementation"
---

# Tasks: Fix Panel Disconnect (Agent Stops Responding After First Reply)

**Input**: Design documents from `/specs/011-fix-panel-disconnect/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ui-port-channel.md, quickstart.md

**Tests**: Included — the constitution (Test-Driven Foundation + Development Workflow
gates) requires unit tests for orchestration logic and component tests for React UI
changes; plan.md and quickstart.md name the exact suites.

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (e.g., US1, US2, US3)
- Include exact file paths in descriptions

## Path Conventions

- Single project: `src/`, `entrypoints/`, `tests/` at repository root

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Test infrastructure shared by all stories' component tests

- [x] T001 Extend tests/component/helpers/mock-port.ts: track `onDisconnect` listeners, add `simulateDisconnect()`, make `chrome.runtime.connect` return a fresh MockPort per call and expose a `ports: MockPort[]` list of all created ports

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared port manager that both UI surfaces (US1 panel, US3 options) consume

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [x] T002 [P] Write failing unit tests for the port manager in tests/unit/ui-port.test.ts (fake timers, scripted mock `chrome.runtime`): state transitions `connecting → connected → reconnecting → dead` per data-model.md; backoff schedule exactly `0ms, 250ms, 1s, 2s, then steady 5s` resetting on success; `post()` never throws and returns `false` when undeliverable, with one immediate reconnect + single retry; `dead` only on context invalidation (missing `chrome.runtime.id` or throwing `connect`) and terminal; `onConnect(isReconnect)` false on first connect, true after; `dispose()` cancels pending timers and silences late callbacks
- [x] T003 Implement src/bridge/ui-port.ts exporting `UiPortStatus`, `UiPortManagerOptions`, `UiPortManager`, `createUiPortManager(options)` exactly per contracts/ui-port-channel.md §1 (depends on T002; keep envelope protocol imports from src/bridge/messages.ts unchanged)

**Checkpoint**: `pnpm vitest run tests/unit/ui-port.test.ts` green — user story implementation can now begin

---

## Phase 3: User Story 1 - Multi-Message Conversation Without Reopening the Panel (Priority: P1) 🎯 MVP

**Goal**: After any background-service suspension, the open side panel reconnects and
resynchronizes automatically, so follow-up messages always get answered; while the panel
is open the worker normally stays alive.

**Independent Test**: quickstart.md S1 + S5 — send, stop the worker (or wait 40s+), send
again: the reply arrives without reopening the panel, history intact; worker stays
active while the panel is open.

### Tests for User Story 1 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [x] T004 [P] [US1] Write failing component test in tests/component/port-reconnect.test.tsx: mount ChatPanel (via existing sidepanel test patterns + extended mock-port) → `simulateDisconnect()` → assert `chrome.runtime.connect` called again and resync requests `conversation.get` + `conversations.list` are posted on the new port (FR-002); a message sent after reconnect is delivered on the new port (FR-001); a same-conversation `conversation.state` resync preserves visible history without duplicates (SC-001)
- [x] T005 [P] [US1] Write failing unit tests in tests/unit/keepalive.test.ts (extend existing file): `holdKeepAlive(token)`/`releaseKeepAlive(token)` refcount via a Set; interval runs while holds non-empty OR ACP grace active; the 15-minute grace timer MUST NOT stop the interval while any hold exists; interval stops when the last hold is released and no grace is active; duplicate hold/release of the same token is a no-op (FR-006, data-model.md KeepaliveHoldRegistry)

### Implementation for User Story 1

- [x] T006 [US1] Rewire src/ui/hooks/useSanchoRuntime.ts to `createUiPortManager` (depends on T003, T004): one manager per mount; existing envelope listener moves into `onMessage`; `onConnect` posts `conversation.get` + `conversations.list`; route every outbound request (`onNew` chat.send, `onCancel`, `onReload`, thread-list adapter new/select/delete, screenshot/diagnostics consent, permission.response, selectConversation/newConversation/deleteConversation/requestConversations) through `manager.post`; `dispose()` in the effect cleanup (StrictMode-safe). PRESERVE the recently committed `action.result` branch (`Done — {actionName} replaced the selected text.`)
- [x] T007 [P] [US1] Implement `holdKeepAlive(token: object)` / `releaseKeepAlive(token: object)` in src/agent/keepalive.ts (depends on T005): Set-based holds; existing `startPersistentKeepAlive`/`touchKeepAlive`/grace semantics unchanged except grace expiry stops the interval only when no holds exist
- [x] T008 [US1] Wire holds in entrypoints/background.ts (depends on T007): in the `chrome.runtime.onConnect` handler call `holdKeepAlive(port)` for accepted UI ports and `releaseKeepAlive(port)` in that port's `onDisconnect` listener (contracts/ui-port-channel.md §2.3)

**Checkpoint**: quickstart S1 + S5 pass — User Story 1 fully functional and independently testable (MVP)

---

## Phase 4: User Story 2 - No Silent Failures: Visible Recovery and Errors (Priority: P2)

**Goal**: Messages are never silently swallowed (delivered after reconnect or a visible
error), an interrupted mid-run reply is marked interrupted instead of spinning forever,
and a permanently invalidated context tells the user to reopen the panel.

**Independent Test**: quickstart.md S2 + S3 — kill the worker mid-stream → partial reply
marked interrupted, composer usable, regenerate works with full iteration budget;
reload the extension with the panel open → reopen guidance instead of silent failure.

### Tests for User Story 2 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [x] T009 [P] [US2] Write failing component tests in tests/component/port-reconnect.test.tsx (extend T004 file): (a) when `post()` of `chat.send` ultimately fails, an inline error renders on the pending assistant entry, `isRunning` resets, composer stays usable (FR-003/FR-004, SC-003); (b) disconnect while `isRunning` settles open tool entries, marks the partial reply with the exact notice `interrupted — the background service restarted; regenerate to retry`, and retains the partial text as a local-only entry across a same-conversation resync until the active conversation changes (FR-005); (c) manager status `dead` renders the reopen-the-panel guidance (FR-009)
- [x] T010 [P] [US2] Write failing unit test in tests/unit/chat-flow.test.ts (extend existing file): when the stored AgentSession for the conversation is in a non-terminal state (`planning`/`acting`/`verifying`/`error`), `handleChatSend`/`handleChatRegenerate` start a fresh session with a full iteration budget instead of reusing it; terminal-clean sessions keep today's behavior (contracts/ui-port-channel.md §3, data-model.md AgentSession staleness rule)

### Implementation for User Story 2

- [x] T011 [US2] Delivery-failure and dead-state surfacing in src/ui/hooks/useSanchoRuntime.ts and src/ui/components/chat.tsx (depends on T006, T009): when `manager.post()` returns `false` for `chat.send`, render an inline error on the pending assistant entry via the existing `chat.error` rendering path and reset `isRunning`/`agentState`; expose manager status from the hook and render a persistent "extension was reloaded — reopen this panel" banner in ChatPanel when status is `dead`
- [x] T012 [US2] Mid-run interruption marking in src/ui/hooks/useSanchoRuntime.ts (depends on T011, same file — sequential): on disconnect while `isRunning`, settle all open tool entries, append the interruption notice to the live assistant entry, clear busy state, and retain the partial text as a local-only entry across same-conversation resyncs until the active conversation changes (never auto-resend — research Decision 5)
- [x] T013 [US2] Stale-session guard in src/agent/chat-handler.ts `runConversation` (depends on T010): discard the stored AgentSession and start fresh (`newAgentSession`) unless its state is terminal-clean, so a worker killed mid-run cannot leak a partially consumed iteration budget into the next run

**Checkpoint**: quickstart S2 + S3 pass — User Stories 1 AND 2 both work independently

---

## Phase 5: User Story 3 - Settings Changes Are Never Silently Lost (Priority: P3)

**Goal**: The options page recovers from background-service suspension exactly like the
panel; settings/action changes made after long idles are delivered or produce a visible
error.

**Independent Test**: quickstart.md S4 — open options, stop the worker (or idle 15+ min),
change and save a setting: the change persists after reopening the page, or a visible
error was shown instead of a false "saved".

### Tests for User Story 3 ⚠️

> **NOTE: Write these tests FIRST, ensure they FAIL before implementation**

- [x] T014 [P] [US3] Write failing component tests in tests/component/options-bridge.test.tsx (new file — options.test.tsx mocks useOptionsBridge itself, so the real hook cannot be tested there): `simulateDisconnect()` → auto-reconnect posts `actions.list` + `settings.get` on the new port (FR-007); `saveSettings` after reconnect is delivered; when `post()` ultimately fails the bridge exposes a visible error and does not present the change as saved (FR-008, SC-004)

### Implementation for User Story 3

- [x] T015 [US3] Rewire src/ui/hooks/useOptionsBridge.ts to `createUiPortManager` (depends on T003, T014): `onConnect` posts `actions.list` + `settings.get`; route all requests (actions.upsert/delete, settings.set, copilot.auth.*, copilot.models.list) through `manager.post`; on `false` return set the existing `error` state to `could not reach the background service — change not saved; please retry`; `dispose()` in the effect cleanup

**Checkpoint**: quickstart S4 passes — all user stories independently functional

---

## Phase 6: Polish & Cross-Cutting Concerns

**Purpose**: End-to-end validation and quality gates across all stories

- [ ] T016 [P] Add tests/e2e/panel-reconnect.spec.ts (best-effort): load extension, complete one exchange against the mock SSE server (existing fixtures pattern), stop the service worker via CDP `ServiceWorker` domain, send a second message and assert a reply renders without reopening the panel; skip gracefully when CDP worker control is unavailable in the environment
- [ ] T017 Execute the manual validation scenarios S1–S6 in specs/011-fix-panel-disconnect/quickstart.md, including the ACP regression check (S6) and the keepalive observation (S5)
- [ ] T018 Run full quality gates from package.json: `pnpm test` (390+ existing tests green, ≥80% statement/branch coverage on new code per constitution), `pnpm typecheck`, `pnpm lint`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately
- **Foundational (Phase 2)**: Depends on Setup completion — BLOCKS all user stories (T006, T011, T012, T015 all consume `createUiPortManager`)
- **User Stories (Phase 3+)**: All depend on Foundational phase completion
  - US1 and US3 touch disjoint files and can proceed in parallel; US2 edits the same hook file as US1 (`useSanchoRuntime.ts`) and should land after US1 to avoid churn
- **Polish (Final Phase)**: Depends on all desired user stories being complete

### User Story Dependencies

- **User Story 1 (P1)**: Starts after Phase 2 — no dependencies on other stories
- **User Story 2 (P2)**: Starts after Phase 2 — builds on US1's rewired hook (T011/T012 modify the same file); independently testable via its own failure/injection scenarios
- **User Story 3 (P3)**: Starts after Phase 2 — fully independent of US1/US2 (different hook, different surface)

### Within Each User Story

- Tests MUST be written and FAIL before implementation (constitution quality gate)
- T006 before T011/T012 (same file, sequential edits)
- T007 before T008 (API before wiring)
- Story checkpoint validated via quickstart before moving to next priority

### Parallel Opportunities

- T001 (mock-port helper) and T002 (ui-port unit tests) — different files
- T004 (component test) and T005 (keepalive unit tests) — different files
- T006 (panel hook) and T007 (keepalive module) — different files
- T009 (component tests) and T010 (chat-flow unit test) — different files
- US3 (Phase 5) entirely parallel to US1/US2 after Phase 2

---

## Parallel Example: User Story 1

```bash
# Launch both red-test tasks together:
Task: "Write failing component test in tests/component/port-reconnect.test.tsx"
Task: "Write failing unit tests in tests/unit/keepalive.test.ts"

# Then implement in parallel (different files):
Task: "Rewire src/ui/hooks/useSanchoRuntime.ts to createUiPortManager"
Task: "Implement holdKeepAlive/releaseKeepAlive in src/agent/keepalive.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup (T001)
2. Complete Phase 2: Foundational (T002–T003) — port manager green
3. Complete Phase 3: User Story 1 (T004–T008)
4. **STOP and VALIDATE**: quickstart S1 + S5 — the original bug is already fixed
5. Commit (suggested: `feat(011): …` referencing T-ids, per repo convention)

### Incremental Delivery

1. Setup + Foundational → shared channel ready
2. - US1 → bug fixed for the panel (MVP) → validate S1/S5
3. - US2 → failure honesty (errors, interruption, dead-context) → validate S2/S3
4. - US3 → options page parity → validate S4
5. Polish → e2e + manual S1–S6 + gates → final commit including specs/011 artifacts

### Suggested commit points (repo convention: `type(011): summary (Txxx)`)

- After T003: `feat(011): shared UI port manager with reconnect (T001-T003)`
- After T008: `feat(011): panel reconnect + keepalive holds (T004-T008)`
- After T013: `feat(011): visible failures and stale-session guard (T009-T013)`
- After T015: `feat(011): options bridge reconnect (T014, T015)`
- After T018: `test(011): e2e + quality gates, spec artifacts (T016-T018)`

---

## Notes

- [P] tasks = different files, no dependencies
- [Story] label maps task to specific user story for traceability
- Each user story is independently completable and testable
- Verify tests fail before implementing (TDD per constitution)
- Preserve the selection-action feedback branch committed in e96f1a6 when editing src/ui/hooks/useSanchoRuntime.ts
- Commit after each task group; stop at any checkpoint to validate a story independently
