# Research: Fix Panel Disconnect

**Date**: 2026-12-08 | **Spec**: [spec.md](spec.md)

All Technical Context items were resolvable from the codebase, the reproduced bug
investigation, and Chrome platform documentation; no NEEDS CLARIFICATION remained.

## Decision 1: Root cause — worker termination vs. idle open port (platform facts)

- **Decision**: Treat Chrome's termination of the MV3 service worker as the confirmed
  trigger and design for it, not around it.
- **Findings** (Chrome for Developers, service worker lifecycle; chromium issue
  40733525):
  - The worker is terminated after ~30 seconds of inactivity; extension events and
    extension API calls reset the timer.
  - Since Chrome 114, _sending a message_ on a long-lived port resets the timer, but
    merely _holding an open port_ does not keep the worker alive. When the worker is
    terminated, the port is disconnected on both ends.
  - `chrome.runtime.connect` from a UI page (side panel, options) starts/wakes the
    worker, so reconnecting is always possible while the extension context is valid.
  - During an active run the existing `startKeepAlive()` ping (20s interval <
    30s timeout) keeps the worker alive; between runs only the ACP-only persistent
    keepalive exists, so API-key configurations always suspend ~30s after a reply.
- **Consequence**: the observed bug sequence is fully explained — reply completes →
  ~30s idle → worker killed → port dead → next `postMessage` throws _"Attempting to use
  a disconnected port object"_ after the UI already showed the user message and set the
  busy state → silent, permanent "Thinking…". Reopening the panel creates a fresh port
  and wakes the worker, which is why the workaround "works".

## Decision 2: One shared port manager — `src/bridge/ui-port.ts`

- **Decision**: Implement reconnection once in a framework-agnostic module consumed by
  both `useSanchoRuntime` (side panel) and `useOptionsBridge` (options page).
- **Rationale**: both hooks have the identical defect; duplicating reconnect logic would
  double the test burden and invite drift. Placing it in `src/bridge/` keeps it beside
  the envelope protocol it transports, and a pure-TypeScript module is directly
  unit-testable with a mocked `chrome.runtime`.
- **Alternatives considered**: (a) reconnect logic inline in each hook — rejected
  (duplication, inconsistent semantics). (b) Reconnect inside the assistant-ui adapter
  layer — rejected, the options page does not use assistant-ui. (c) Replacing ports with
  one-shot `chrome.runtime.sendMessage` per request — rejected, the streaming
  delta/tool/state events require a server-push channel, which is exactly what ports
  provide.

## Decision 3: Reconnect strategy — eager bounded backoff + lazy retry-on-send

- **Decision**: On `onDisconnect`, retry connecting immediately, then with backoff
  250ms → 1s → 2s → 5s, steady at 5s until success or terminal failure. Independently,
  `post()` on a dead port performs one synchronous reconnect attempt and a single retry
  of the message, returning a delivery boolean. Every successful (re)connect fires an
  `onConnect` callback so the consumer resynchronizes (panel: `conversation.get` +
  `conversations.list`; options: `actions.list` + `settings.get`).
- **Rationale**: eager backoff makes recovery invisible when the user is idle (the
  common case — SC-002's ≤ 2s perceived overhead), while retry-on-send covers the race
  where the user hits send before the eager path has run (FR-003). Resync-on-connect
  honors the constitution's "service worker is the single source of truth" (Art. V).
  5s steady-state polling is negligible load and bounded.
- **Alternatives considered**: (a) reconnect only on next user action — rejected, the
  panel would show stale state after a worker restart and `chat.cancel`/permission
  responses could target a dead run. (b) `chrome.alarms`-based wake — rejected,
  alarms have ≥ 30s granularity and are a background-side tool; they cannot revive a
  port held by a UI page. (c) unlimited fast retries — rejected, spin risk; backoff
  cap bounds churn.

## Decision 4: Terminal failure detection — extension context invalidation

- **Decision**: Before each connect attempt, check `chrome.runtime.id`; treat a missing
  id or a throwing `chrome.runtime.connect` as terminal. The manager enters a `dead`
  status, stops retrying, and `post()` returns `false`; consumers render the "extension
  was reloaded — reopen this panel/page" guidance (FR-009).
- **Rationale**: after an extension reload/update the old page's messaging context is
  permanently invalid — retrying would spin forever. `chrome.runtime.id` becoming
  `undefined` is the documented signal for an invalidated context.
- **Alternatives considered**: retry-with-max-attempts without context detection —
  rejected, it cannot distinguish "worker temporarily down" from "context gone" and
  either gives up too early or spins too long.

## Decision 5: Mid-run interruption semantics — mark interrupted locally, never auto-resume

- **Decision**: If the port disconnects while the panel believes a run is active
  (`isRunning`), the panel finalizes the in-flight assistant entry locally: settles open
  tool entries, appends an interruption notice ("interrupted — the background service
  restarted; regenerate to retry"), clears the busy state, and keeps the partial text
  visible as a local-only entry across the subsequent resync (until the conversation
  changes). The run is never resumed automatically; the existing regenerate affordance
  retries (spec assumption).
- **Rationale**: the run's state (`runAborts`, provider stream) lived in the terminated
  worker and is unrecoverable by design (Art. I forbids persistent in-memory agent
  state). Honest local marking satisfies FR-005 without inventing a resume protocol.
- **Alternatives considered**: (a) auto-resend the last user message on reconnect —
  rejected, silently re-running tools (page clicks, form fills) is dangerous. (b) rely
  on the background watchdog — rejected, the watchdog dies with the worker.
- **Hardening rider**: after a mid-run kill, the persisted `AgentSession`
  (`chrome.storage.local`) can be left in a non-terminal state (`planning`/`acting`)
  with a partially consumed iteration budget; both `chat.send` and `chat.regenerate`
  currently reuse a stored session whose conversation matches. `runConversation` will
  treat a stored session in a non-terminal state as stale and start a fresh session, so
  a killed run cannot silently shrink the 25-iteration safety budget of the next run.

## Decision 6: Keepalive holds — refcounted worker liveness while any UI is connected

- **Decision**: Extend `src/agent/keepalive.ts` with `holdKeepAlive(token)` /
  `releaseKeepAlive(token)` backed by a `Set`. The 20s ping interval runs while (holds
  are non-empty) OR (the existing ACP grace is active); the ACP 15-minute grace timer
  may stop the interval only when no holds exist. The background holds on every UI port
  connect and releases on disconnect (token = the port object).
- **Rationale**: satisfies FR-006 (worker normally stays responsive while a panel or
  the options page is open, so most interactions never need reconnection) while keeping
  the reconnection path as the guaranteed safety net. Refcounting handles the
  panel-plus-options case (edge case in spec). Reuses the established
  `getPlatformInfo` ping pattern already proven in this codebase.
- **Alternatives considered**: (a) persistent keepalive for all provider configs —
  rejected, it would keep the worker alive 24/7 even with no UI open, wasting resources
  for zero user benefit. (b) relying solely on reconnection — viable but rejected by
  the chosen scope (keepalive included), and reconnect churn on every 30s idle gap
  would be visible. (c) `chrome.alarms` periodic wake — rejected, 30s+ granularity
  races the 30s timeout and cannot hold a port open.

## Decision 7: Testing strategy — deterministic unit/component coverage, best-effort e2e

- **Decision**: (a) Unit-test the port manager with a scripted mock `chrome.runtime`
  (fake timers for backoff; context-invalidation cases). (b) Extend
  `tests/component/helpers/mock-port.ts` with `simulateDisconnect()` and multi-port
  `connect` so component tests can drive full suspend/recover cycles for both the panel
  and the options page. (c) Unit-test keepalive holds and the stale-session guard.
  (d) Add a Playwright e2e that kills the worker via CDP (`ServiceWorker` domain) if
  stable under CI; otherwise the manual quickstart scenarios are the acceptance path.
- **Rationale**: the failure mode is timing-dependent; deterministic mocks reproduce it
  exactly (30s waits are unacceptable in tests). The existing mock-port helper already
  models `onDisconnect` (currently a no-op), so extension cost is low.
- **Alternatives considered**: e2e-only validation — rejected, flaky and slow for a
  state machine best verified at unit level; real 30s idle waits — rejected for suite
  runtime.

## Decision 8: Error surfacing — reuse existing UI channels

- **Decision**: Panel delivery failures render through the existing inline
  `chat.error`-style assistant message (status `incomplete`/`error`); the
  context-invalidated state renders a persistent banner with reopen guidance. Options
  page failures reuse the existing `error` field already displayed by the settings UI.
- **Rationale**: zero new visual language; the panel already knows how to render error
  states on assistant messages, and the options page already surfaces `chat.error`
  payloads. Keeps the change surgical (Art. VI, minimal intrusions).
- **Alternatives considered**: toast/notification system — rejected, new UI machinery
  for a problem the existing channels already express.
