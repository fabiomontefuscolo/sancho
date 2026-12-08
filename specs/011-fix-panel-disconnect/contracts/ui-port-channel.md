# Contract: UI Port Channel & Keepalive

**Date**: 2026-12-08 | **Spec**: [spec.md](spec.md) | **Model**: [data-model.md](data-model.md)

Two contracts are defined: the client-side channel module consumed by both UI surfaces,
and the background keepalive-hold behavior. The wire protocol itself
(`src/bridge/messages.ts` envelopes) is **unchanged**; this contract governs how the
channel carrying those envelopes behaves across service-worker suspensions.

## 1. Module contract — `src/bridge/ui-port.ts`

```ts
import type { AnyEnvelope } from "./messages";

export type UiPortStatus = "connecting" | "connected" | "reconnecting" | "dead";

export type UiPortPost = (envelope: AnyEnvelope) => boolean;

export interface UiPortManagerOptions {
  /** Called for every well-formed envelope arriving on the live port. */
  onMessage: (envelope: AnyEnvelope) => void;
  /**
   * Called after every successful (re)connect.
   * isReconnect=false on first connect, true afterwards.
   * Consumers MUST resynchronize their state here.
   * May fire synchronously during createUiPortManager(); use the provided
   * post function (not the manager variable) to issue resync requests.
   */
  onConnect: (isReconnect: boolean, post: UiPortPost) => void;
  /** Optional status observer (e.g. to render the dead-context banner). */
  onStatusChange?: (status: UiPortStatus) => void;
}

export interface UiPortManager {
  /**
   * Delivers an envelope on the live port.
   * If the port is dead it performs one immediate reconnect attempt and a
   * single retry. Never throws.
   * @returns true iff the envelope was handed to a live port.
   */
  post(envelope: AnyEnvelope): boolean;
  status(): UiPortStatus;
  /** Idempotent teardown: cancels timers, disconnects, silences callbacks. */
  dispose(): void;
}

export function createUiPortManager(options: UiPortManagerOptions): UiPortManager;
```

### Behavioral guarantees

1. **Auto-recovery**: after any non-terminal disconnect the manager reconnects with
   backoff `0ms, 250ms, 1s, 2s, 5s, 5s, …` until success, terminal failure, or
   `dispose()` (research Decision 3).
2. **Resync obligation**: consumers MUST issue their state-resync requests from
   `onConnect` — side panel: `conversation.get` + `conversations.list`; options page:
   `actions.list` + `settings.get` (FR-002, FR-007).
3. **No silent loss**: a `false` return from `post()` obliges the caller to surface a
   user-visible error and leave its UI in a usable, non-busy state (FR-003, FR-004,
   FR-008).
4. **Terminal honesty**: `status() === "dead"` (invalidated extension context) means
   no further recovery is possible; the UI MUST instruct the user to reopen the
   surface (FR-009).
5. **Single instance per surface**: each UI surface owns exactly one manager;
   managers do not coordinate with each other (multi-surface independence, spec edge
   case).
6. **StrictMode safety**: `dispose()` fully cancels pending timers and late callbacks,
   so React 18 double-mount effects cannot leak duplicate ports.

### Consumer obligations (side panel specifics)

- If `post()` fails for `chat.send`: render the inline error on the pending assistant
  entry and reset the busy state (never a stuck "Thinking…", SC-003).
- If a disconnect occurs while a run is active (`isRunning`): settle open tool
  entries, mark the partial assistant reply as interrupted
  ("interrupted — the background service restarted; regenerate to retry"), clear the
  busy state, and retain the partial text as a local-only entry across resyncs until
  the conversation changes (FR-005; never auto-resend).

## 2. Background contract — keepalive holds

```ts
// src/agent/keepalive.ts (extensions to the existing module)
export function holdKeepAlive(token: object): void;
export function releaseKeepAlive(token: object): void;
```

1. The 20-second liveness ping runs while **(at least one hold exists) OR (the ACP
   grace window is active)** (FR-006).
2. The ACP 15-minute grace expiry MUST NOT stop the ping while any hold exists.
3. `entrypoints/background.ts` MUST call `holdKeepAlive(port)` for every accepted UI
   port and `releaseKeepAlive(port)` on that port's disconnect; tokens are the port
   objects themselves, making duplicate hold/release a no-op (refcounting across the
   panel + options page, spec edge case).
4. Holds carry no agent or conversation state — liveness metadata only
   (constitution Art. I).

## 3. Background contract — stale agent session guard

`runConversation` (in `src/agent/chat-handler.ts`) MUST start a fresh `AgentSession`
whenever the stored session for the conversation is in a non-terminal state
(`planning`, `acting`, `verifying`, or `error`), instead of reusing it. This bounds a
worker kill's blast radius to the run it interrupted: the next run always receives its
full 25-iteration safety budget (data-model.md, AgentSession staleness rule).

## 4. Explicitly unchanged

- `src/bridge/messages.ts` — envelope shapes, `UI_PORT_NAME`, `postToPort`,
  `onPortEnvelope`.
- Background request routing, sequential-op queue, and all message handlers' payloads.
- ACP native-messaging transport and its own disconnect handling.
- Conversation persistence schema — resync reads today's records as-is.
