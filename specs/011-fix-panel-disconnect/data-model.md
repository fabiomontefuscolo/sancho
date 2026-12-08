# Data Model: Fix Panel Disconnect

**Date**: 2026-12-08 | **Spec**: [spec.md](spec.md)

This feature introduces no persisted data. Its "model" is two transient state machines
(the UI port manager and the keepalive hold registry) plus one validation rule on the
already-persisted `AgentSession`. Persisted conversations remain the resync source of
truth and are unchanged.

## Entity: UiPortManager state (transient, one per UI surface)

Client-side lifecycle of the communication channel between a UI surface (side panel or
options page) and the background service worker.

| Field      | Type                                                      | Meaning                                               |
| ---------- | --------------------------------------------------------- | ----------------------------------------------------- |
| `status`   | `"connecting" \| "connected" \| "reconnecting" \| "dead"` | channel state                                         |
| `port`     | port handle or `null`                                     | current live channel; `null` whenever not `connected` |
| `attempt`  | integer                                                   | backoff step index within the current outage          |
| `disposed` | boolean                                                   | set by `dispose()`; makes all callbacks inert         |

### State transitions

| From             | Event                                                          | To             | Side effects                                                |
| ---------------- | -------------------------------------------------------------- | -------------- | ----------------------------------------------------------- |
| —                | manager created                                                | `connecting`   | open port                                                   |
| `connecting`     | port opened                                                    | `connected`    | fire `onConnect(isReconnect)`                               |
| `connected`      | port `onDisconnect`                                            | `reconnecting` | schedule retry step 0                                       |
| `reconnecting`   | retry timer fires                                              | `connecting`   | open port                                                   |
| `reconnecting`   | `post()` called                                                | `connecting`   | immediate connect attempt, then single retry of the message |
| any (not `dead`) | context invalid (`chrome.runtime.id` missing / connect throws) | `dead`         | cancel timers; fire `onStatusChange("dead")`                |
| `connected`      | `post()` throws                                                | `reconnecting` | drop port, immediate connect attempt, single retry          |
| any              | `dispose()`                                                    | (terminal)     | cancel timers, disconnect port, callbacks inert             |

**Validation rules**

- `dead` is reachable only via context invalidation and is terminal for the manager's
  lifetime (a reloaded extension means the page itself must be reopened — FR-009).
- Backoff steps: 0ms, 250ms, 1s, 2s, then steady 5s; reset to step 0 on every
  successful connect.
- At most one port and one pending retry timer exist at any time.
- `post()` never throws; it returns `true` only when the envelope was handed to a live
  port (FR-003: `false` obliges the caller to surface an error).

## Entity: KeepaliveHoldRegistry (transient, background worker)

Refcount of UI surfaces currently relying on a live worker, layered over the existing
ACP grace keepalive.

| Field             | Type         | Meaning                                        |
| ----------------- | ------------ | ---------------------------------------------- |
| `holds`           | `Set<token>` | one token per connected UI port                |
| `acpGraceActive`  | boolean      | existing ACP persistent-keepalive grace window |
| `intervalRunning` | boolean      | 20s platform-info ping active                  |

### State transitions

| From         | Event                            | To               | Side effects                                       |
| ------------ | -------------------------------- | ---------------- | -------------------------------------------------- |
| empty        | UI port connect                  | holds = {port}   | start interval if not running                      |
| non-empty    | UI port disconnect               | holds minus port | stop interval only if holds empty AND no ACP grace |
| no grace     | ACP config applied / UI dispatch | grace active     | start interval, arm 15min grace timer              |
| grace active | grace timer fires                | grace inactive   | stop interval only if holds empty                  |
| any          | provider config leaves ACP       | grace inactive   | stop interval only if holds empty                  |

**Validation rules**

- The grace timer MUST NOT stop the interval while `holds` is non-empty (FR-006).
- Registry contents are liveness metadata only — never agent or conversation state
  (constitution Art. I).
- All transitions are idempotent: duplicate holds/releases for the same token are
  no-ops.

## Entity: AgentSession staleness rule (persisted, `chrome.storage.local`)

Existing entity; one new validation rule consumed by `runConversation`.

| Rule                                                                                                                                    | Behavior                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Stored session state is terminal-clean (`done` / `stopped`, or already cleared)                                                         | eligible for reuse (today's behavior: reuse only matches conversation id, and terminal sessions are cleared at run end) |
| Stored session state is non-terminal (`planning` / `acting` / `verifying` / `error`) — i.e. the previous run died mid-flight or errored | MUST be discarded; the new run starts from a fresh session with a full iteration budget                                 |

**Rationale**: a worker killed mid-run never executes the loop's terminal transitions,
so the stored session would otherwise leak its partially consumed 25-iteration safety
budget into the next run (research Decision 5).

## State the feature deliberately does NOT model

- No persisted "connection state" — connection liveness is inherently transient.
- No run-resume journal — interrupted runs are marked locally in the UI and retried via
  the existing regenerate flow, never auto-resumed (spec assumption).
- No queued-message outbox — delivery failure surfaces immediately to the user
  (FR-004) instead of deferring silently.
