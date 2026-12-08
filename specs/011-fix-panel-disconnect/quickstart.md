# Quickstart: Validating the Panel-Disconnect Fix

**Date**: 2026-12-08 | **Spec**: [spec.md](spec.md) | **Contracts**: [contracts/ui-port-channel.md](contracts/ui-port-channel.md)

Runnable validation that the extension survives background-service suspension without
silent failures. Automated checks first, then manual end-to-end scenarios mapped to the
spec's success criteria.

## Prerequisites

```bash
pnpm install
pnpm build          # emits .output/chrome-mv3/
```

Load the extension once: `chrome://extensions` → Developer mode → **Load unpacked** →
select `.output/chrome-mv3/`. Configure an API-key provider on the options page (the
mode that reproduces the original bug fastest).

## Automated validation

```bash
pnpm test           # unit + component, incl. new port-manager and reconnect suites
pnpm typecheck      # strict TypeScript
pnpm lint           # ESLint
```

Targeted suites (during development):

```bash
pnpm vitest run tests/unit/ui-port.test.ts          # channel state machine, backoff, retry-on-send, dead-context
pnpm vitest run tests/unit/keepalive.test.ts        # hold/release refcount, grace interaction
pnpm vitest run tests/component/port-reconnect.test.tsx  # panel suspend/recover cycles
pnpm vitest run tests/component/options.test.tsx    # options reconnect + save-after-idle
pnpm test:e2e                                        # includes worker-kill spec where CDP support is stable
```

Expected: all suites green; the new suites fail if reconnection, resync, or the
stale-session guard (see [data-model.md](data-model.md)) are removed.

## Manual scenarios

Force a suspension on demand instead of waiting: open `chrome://serviceworker-internals`,
find the Sancho worker, click **Stop** (equivalent to Chrome's ~30s idle kill; natural
waiting works too).

### S1 — Follow-up message after suspension (SC-001, SC-002, US1)

1. Open the side panel, send "hello", wait for the full reply.
2. Stop the worker (or wait 40s+).
3. Send "are you still there?" **without** reopening the panel.

**Expected**: a normal agent reply arrives; any recovery overhead is imperceptible
(≤ ~2s); history intact, no duplicates. Repeat with a 15-minute idle gap.

### S2 — Send racing the disconnect (SC-003, US2)

1. Send a message and immediately stop the worker mid-stream (DevTools on the worker,
   or serviceworker-internals while tokens are arriving).
2. Observe the panel; then use **regenerate**.

**Expected**: the partial reply is marked interrupted (no endless "Thinking…"); the
composer is usable; regenerate produces a fresh full reply (full iteration budget —
stale-session guard).

### S3 — Undeliverable message surfaces an error (SC-003, FR-003/004)

1. Reload the extension from `chrome://extensions` while the panel is open (simulates
   the permanently-invalidated context), then try to send.

**Expected**: the panel shows the reopen-the-panel guidance instead of failing
silently; it never sits in a busy state.

### S4 — Settings save after long idle (SC-004, US3)

1. Open the options page; stop the worker (or leave the page idle 15+ minutes).
2. Change the model name (or toggle a custom action) and save.
3. Close and reopen the options page.

**Expected**: the change persisted; if delivery had failed, an error would have been
shown instead of a false "saved".

### S5 — Worker stays alive while a UI surface is open (FR-006)

1. Open the side panel and leave it idle.
2. Watch `chrome://extensions` → Sancho → "Service worker" link for 2+ minutes.

**Expected**: the worker remains active (no "(inactive)" state) while the panel is
open; after closing all panels/pages it suspends normally within ~30s of the last
activity (plus the ACP grace window when a local-agent config is active).

### S6 — Local agent (ACP) regression check (FR-010)

1. Switch to a local-agent (ACP) connection; chat; stop the worker; chat again.

**Expected**: same recovery guarantees as S1; the agent reconnects per the existing
"local agent stopped — it will restart on your next message" behavior.
