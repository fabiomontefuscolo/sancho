# Feature Specification: Fix Panel Disconnect (Agent Stops Responding After First Reply)

**Feature Branch**: `011-fix-panel-disconnect`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "After the first message and reply in a session, the agent stops responding. No error messages in the app or in the console. The user has to close and reopen the extension to get the agent working again. Make the chat panel and the settings page recover automatically when the extension's background service is suspended by the browser, keep the background service alive while a UI surface is connected, and never fail silently."

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Multi-Message Conversation Without Reopening the Panel (Priority: P1)

The user opens the side panel and chats with the agent. After receiving a reply, the user
gets distracted and comes back minutes (or hours) later — the panel still open — and sends
another message. The agent responds normally. The user never has to close and reopen the
panel or the extension to keep the conversation going, no matter how long the idle gap
between messages.

**Why this priority**: This is the reported bug and the core value: today every
conversation effectively dies after the first exchange once the browser suspends the
extension's background service, and the only workaround is reopening the extension.

**Independent Test**: Open the panel, send a message, receive a reply, wait beyond the
browser's background-service suspension threshold (or force the suspension), send a second
message, and verify a normal agent response arrives without reopening anything.

**Acceptance Scenarios**:

1. **Given** a completed first exchange in the side panel, **When** the browser suspends
   the extension's background service during the idle gap and the user sends another
   message, **Then** the panel re-establishes communication automatically and the agent
   responds as usual.
2. **Given** the panel has been idle for an arbitrarily long period, **When** the user
   sends a message, **Then** the conversation history visible before sending is preserved
   and the new exchange appends to the same conversation without duplication or loss.
3. **Given** the panel is open, **When** the background service is suspended and later
   re-engaged, **Then** the panel's conversation and conversation list reflect the
   authoritative saved state after recovery.

---

### User Story 2 - No Silent Failures: Visible Recovery and Errors (Priority: P2)

When communication between the panel and the background service is interrupted at the
worst possible moment — for example the user hits send exactly as the connection drops —
the message is not swallowed. Either it is delivered after automatic reconnection, or the
user sees a clear error and the composer returns to a usable state. An in-progress reply
that is cut off by a suspension is shown as interrupted instead of leaving the panel in a
permanent "Thinking…" state.

**Why this priority**: The defining trait of the reported bug is that it fails silently —
no error in the app, no error in the console, and a composer stuck on "Thinking…".
Recovering silently when possible and failing loudly when not is what makes the extension
trustworthy; but it builds on the reconnection channel of P1.

**Independent Test**: Interrupt the background service, then attempt to send a message in
the same instant (and separately, mid-reply), and verify each attempt ends in either a
delivered message or a visible error with a usable composer — never an indefinite busy
state.

**Acceptance Scenarios**:

1. **Given** the connection to the background service has just dropped, **When** the user
   sends a message, **Then** the message is either delivered transparently after
   reconnection or an error is shown, and in both cases the composer remains usable.
2. **Given** an agent reply is streaming, **When** the background service is terminated
   mid-reply, **Then** the partial reply is marked as interrupted (not spinning forever),
   and the user can retry or regenerate.
3. **Given** a message cannot be delivered even after reconnection attempts, **When** the
   failure is final, **Then** the user sees an actionable error message in the panel and
   is not left in a busy state.

---

### User Story 3 - Settings Changes Are Never Silently Lost (Priority: P3)

The user keeps the extension's settings page open for a long time — comparing provider
options, drafting a custom action — and then saves. The change is applied reliably even
though the page has been idle long enough for the browser to have suspended the background
service in the meantime. If a change genuinely cannot be delivered, the user sees an
error instead of believing the settings were saved.

**Why this priority**: The settings page shares the exact same fragile communication
channel as the chat panel, so it has the same latent silent-failure bug; it is P3 only
because its idle-then-save pattern is less frequent than chatting.

**Independent Test**: Open the settings page, wait beyond the suspension threshold (or
force suspension), change the provider or an action, save, and verify the change persists
after reopening the page.

**Acceptance Scenarios**:

1. **Given** the settings page has been open and idle past the suspension threshold,
   **When** the user saves a settings or action change, **Then** the change is delivered
   and persisted.
2. **Given** delivery of a settings change ultimately fails, **When** the failure is
   final, **Then** the page shows an error and does not present the change as saved.

---

### Edge Cases

- Idle gap of seconds to hours between chat messages: recovery must work across the whole
  range, including repeated suspend/recover cycles within one panel session.
- Message sent in the exact moment the connection drops (race): must resolve to delivery
  or a visible error, never silent loss.
- Suspension during an active agent run: the run cannot be resumed; the partial reply is
  marked interrupted and the user can retry.
- Local agent (ACP) configurations, whose background service currently survives longer
  but still suspends after its grace period: same recovery guarantees apply.
- Extension reloaded or updated while the panel is open (communication context permanently
  invalidated): the panel must detect this unrecoverable state and tell the user to reopen
  the panel, instead of failing silently.
- Multiple UI surfaces open at once (panel plus settings page): each recovers
  independently; closing one must not break the other.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: The chat panel MUST keep a working communication channel with the
  extension's background service for as long as the panel is open, automatically
  re-establishing the channel whenever it is interrupted by background-service suspension.
- **FR-002**: After every re-establishment, the chat panel MUST resynchronize its visible
  state (active conversation, conversation list) from the saved authoritative state,
  without losing, duplicating, or reordering messages.
- **FR-003**: A user message submitted while the channel is broken MUST NOT be silently
  discarded: it MUST be delivered after automatic reconnection, or the user MUST be shown
  a visible error.
- **FR-004**: When message delivery ultimately fails, the chat panel MUST return the
  composer to a usable, non-busy state and display an actionable error.
- **FR-005**: If the background service is interrupted during an in-progress agent reply,
  the panel MUST mark the partial reply as interrupted and MUST NOT remain in an
  indefinite "thinking" state; the user MUST be able to retry.
- **FR-006**: The extension MUST take measures to keep the background service responsive
  while at least one UI surface (chat panel or settings page) is connected, so that
  follow-up interactions normally do not depend on reconnection; automatic reconnection
  (FR-001) remains the safety net when suspension happens anyway.
- **FR-007**: The settings page MUST deliver settings and action changes reliably
  regardless of how long the page has been idle, applying the same automatic
  reconnection behavior as the chat panel.
- **FR-008**: A settings or action change that cannot be delivered MUST surface a visible
  error on the settings page and MUST NOT be presented as saved.
- **FR-009**: When the panel detects that its communication context is permanently gone
  (extension reloaded or updated), it MUST tell the user to reopen the panel rather than
  retrying forever or failing silently.
- **FR-010**: Recovery MUST apply equally to both provider modes (cloud API key and
  local agent), which today suspend after different idle periods.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: 100% of chat messages sent after an idle gap of any length (tested at 1
  minute, 15 minutes, and 60 minutes with the panel open) receive an agent response or a
  visible error — zero silently lost messages.
- **SC-002**: Users can sustain a multi-message conversation across arbitrary idle gaps
  without ever closing and reopening the panel; recovery adds no more than 2 seconds of
  perceived delay to the first message after a suspension.
- **SC-003**: No chat session ever remains in a busy/"thinking" state for more than 90
  seconds without resolving into a response, an interruption notice, or an error.
- **SC-004**: 100% of settings changes saved after at least 15 minutes of settings-page
  idleness are persisted correctly, or produce a visible error.
- **SC-005**: Support-worthy recurrences of "agent stops responding until the extension
  is reopened" drop to zero after the fix.

## Assumptions

- Browser-initiated suspension of the extension's background service is expected platform
  behavior and will not be prevented; the feature makes the UI resilient to it, and
  keep-alive measures (FR-006) only reduce how often recovery is needed.
- An agent run interrupted mid-reply is not automatically resumed; the existing
  regenerate/retry affordance covers continuing, and the partial reply is preserved as
  interrupted.
- Saved conversation history remains the single source of truth for resynchronization;
  this feature does not change how conversations are persisted.
- The suspension behavior and recovery guarantees are identical for cloud API-key and
  local agent (ACP) provider modes; only the idle time before suspension differs.
- Recovery is scoped to the currently open panel/page session; restoring a panel that was
  closed during a suspension is already handled by normal startup loading.
