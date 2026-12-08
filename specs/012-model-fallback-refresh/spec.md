# Feature Specification: Model Fallback & Availability Refresh

**Feature Branch**: `012-model-fallback-refresh`

**Created**: 2026-12-08

**Status**: Draft

**Input**: User description: "Sancho is authenticated with GitHub Copilot. Sometimes GitHub disables the models selected in Sancho, then the extension just stops working for no reason. The models listed in the drop down are stale, so it is not possible to know what models are really available. We need to fallback to another model when the selected model becomes unavailable, and a method to refresh the currently available models for selection."

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Automatic fallback when the selected model is unavailable (Priority: P1)

A user connected through a cloud provider (GitHub Copilot or an API-key provider) sends a chat message. Unbeknownst to them, the provider has retired or disabled the model they had selected. Instead of the extension failing with a cryptic error, the system detects that the selected model is no longer available, silently retries the request with a currently available model from that provider, and delivers the answer. A short notice inside the conversation tells the user which model was unavailable and which model answered instead. From then on, the working model is the user's saved selection, so subsequent messages succeed on the first attempt.

**Why this priority**: This is the core pain: today the extension appears to "just stop working" when a provider retires a model, and the user has no idea why or how to recover. Automatic recovery with a transparent notice removes a total product failure.

**Independent Test**: Configure a provider connection whose selected model no longer exists at the provider, send a chat message, and verify that (a) a complete answer is produced, (b) the conversation contains a notice naming the old and new model, and (c) the saved selection now reflects the new model. Delivers full value even if no settings-page changes ship.

**Acceptance Scenarios**:

1. **Given** a saved selection that the provider no longer offers, **When** the user sends a chat message, **Then** the reply is produced by an available model and a notice in the conversation names both the unavailable model and its replacement.
2. **Given** a fallback has succeeded, **When** the user sends a subsequent message, **Then** the request uses the replacement model directly without first attempting the unavailable one.
3. **Given** the first replacement candidate is also unavailable, **When** the system retries, **Then** it moves to the next available candidate without user involvement, up to the bounded attempt limit.
4. **Given** no available model can serve the request (or the provider's model list cannot be retrieved), **When** fallback is exhausted, **Then** the user sees a plain-language error explaining that the selected model is unavailable and directing them to the settings page — never a raw provider error dump.
5. **Given** a multi-step agent reply (tool use), **When** the selected model turns out to be unavailable at any step before content has been shown for that step, **Then** the step is retried with an available model and the reply continues with its prior context preserved.

---

### User Story 2 - Refreshable, truthful model list in settings (Priority: P2)

A user opens the settings page to check or change their model. The model picker shows the last-known list of models instantly, together with when that list was retrieved. The user can press a refresh control to fetch the provider's current list on demand. If the refresh fails, the failure is shown visibly so the user knows the list may be stale. If the user's saved selection no longer appears in the current list, the picker still shows it (so the saved value is never silently lost) but marks it as unavailable.

**Why this priority**: The stale dropdown is the second half of the reported problem: users cannot tell which models are really available, so they cannot make an informed selection or even diagnose a failure. This story makes the list trustworthy and its freshness visible.

**Independent Test**: Open settings with a connected provider, press refresh, and verify the list updates to the provider's current models with an updated retrieval time; simulate a failed refresh and verify an error is shown while the previous list remains; configure a selection absent from the list and verify it appears marked unavailable.

**Acceptance Scenarios**:

1. **Given** a previously retrieved model list exists on the device, **When** the user opens settings, **Then** that list is shown immediately along with the time it was retrieved.
2. **Given** settings is open with a connected provider, **When** the user activates the refresh control, **Then** the current list from the provider replaces the displayed list and the retrieval time updates.
3. **Given** the provider cannot be reached or rejects the request, **When** a refresh fails, **Then** an error message is displayed, and the last-known list remains visible.
4. **Given** the saved selection is absent from the current list, **When** the picker is displayed, **Then** the selection remains present and is visibly marked as unavailable.

---

### User Story 3 - Model picker for API-key providers (Priority: P3)

A user connected through an API-key provider (e.g., OpenAI, Kimi, Deepseek, OpenRouter) sees the same picker experience that GitHub Copilot users get: the free-text model field becomes a selectable list of the provider's current models, with the same refresh control, freshness indicator, and unavailable marking. When models cannot be retrieved for that connection (no saved API key yet, or a custom endpoint that does not support listing), the field degrades gracefully to free-text entry so the user can always type a model manually.

**Why this priority**: Model retirement affects every cloud provider, not just Copilot, and consistency avoids a two-tier experience. It is P3 because the fallback (P1) already keeps these users working, and free-text entry remains a functional — if less informed — way to change models.

**Independent Test**: With an API-key provider configured and a valid saved key, open settings and verify the model field offers the provider's current models with a working refresh control; remove the key or point at a custom endpoint without listing support and verify the field falls back to free-text entry.

**Acceptance Scenarios**:

1. **Given** an API-key provider with a saved key, **When** the user opens settings, **Then** the model field presents the provider's current models as a selectable list with a refresh control.
2. **Given** no API key has been saved for the provider, **When** the user attempts to retrieve models, **Then** they are told to save the key first, and free-text entry remains available.
3. **Given** a custom endpoint that does not support model listing, **When** settings is displayed, **Then** free-text entry is shown and the rest of the settings flow is unaffected.

---

### Edge Cases

- The first replacement candidate is itself unavailable: the system tries the next candidate, up to a bounded number of attempts per user message, never retrying a model that already failed within that message.
- The provider's available-model list cannot be retrieved during a fallback: the user gets the same plain-language "model unavailable" error with settings guidance, not a second raw error.
- The provider's list contains no usable alternative (e.g., only the failed model): treated as fallback exhaustion — plain-language error with settings guidance.
- A custom endpoint does not support listing models: automatic fallback cannot enumerate alternatives, so the user receives the plain-language error and free-text entry remains the way to change models.
- No API key is saved when a model-list refresh is requested for an API-key provider: the user is told to save the key first; the picker stays in free-text mode.
- The user is offline when opening settings: the last-known list and its retrieval time are shown, and a refresh attempt reports its failure without clearing the list.
- The selected model is retired in the middle of a conversation: the next message (or the next step of an in-progress reply, before content is shown for that step) triggers the fallback transparently; conversation context is preserved.
- A fallback happens while the settings page is open: the picker reflects the new saved selection the next time settings state is loaded, and the conversation notice explains the change.

## Requirements _(mandatory)_

### Functional Requirements

**Detection & automatic fallback**

- **FR-001**: The system MUST distinguish failures caused by the selected model being unavailable (unknown, retired, or disabled at the provider) from other failure types such as authentication, rate limiting, or network errors.
- **FR-002**: When a request fails because the selected model is unavailable, the system MUST automatically retry the request using a model from the provider's current list of available models, without requiring any user action.
- **FR-003**: The system MUST NOT switch models once response content for the current reply step has started being shown to the user; fallback applies only before any content of that step has been emitted.
- **FR-004**: Automatic fallback MUST be bounded: at most 3 distinct models attempted per user message, and a model that has failed within that message MUST NOT be retried.
- **FR-005**: The replacement candidate MUST be chosen automatically from the provider's current list: for GitHub Copilot a small built-in ordered preference of well-known models takes precedence, otherwise the provider's list order; the unavailable model itself MUST be excluded.
- **FR-006**: The retrieved available-model list MUST be reused across the retries and subsequent steps of the same reply; the system MUST NOT re-request the list for every attempt.
- **FR-007**: On a successful fallback, the system MUST save the replacement model as the user's selection so that subsequent messages use it directly.
- **FR-008**: On a successful fallback, the system MUST insert a visible notice into the conversation identifying the unavailable model and the replacement model.
- **FR-009**: If fallback is impossible or exhausted, the system MUST present a plain-language error stating that the selected model is unavailable and directing the user to the settings page; raw provider error payloads MUST NOT be shown for this failure type.
- **FR-010**: Automatic fallback MUST apply to all cloud connection methods (GitHub Copilot and API-key providers) and MUST NOT apply to the local agent (ACP) method.

**Model list freshness & selection**

- **FR-011**: Settings MUST offer a control to refresh the available-model list on demand for every cloud connection method.
- **FR-012**: Settings MUST display when the currently shown model list was retrieved.
- **FR-013**: A failed refresh MUST be reported visibly in settings, and the last-known list MUST remain displayed.
- **FR-014**: The last successfully retrieved model list and its retrieval time MUST be kept on the device and displayed immediately when settings opens, before any refresh completes.
- **FR-015**: A saved selection that is absent from the current list MUST remain present in the picker and MUST be visibly marked as unavailable.
- **FR-016**: For API-key providers, the model field MUST become a selectable list when models can be retrieved, and MUST degrade to free-text entry when retrieval is impossible (no saved key, or the endpoint does not support listing); free-text entry MUST always remain possible for custom endpoints.
- **FR-017**: Model lists MUST be retrieved using the connection's saved credentials; when no API key is saved for an API-key provider, the user MUST be told to save the key before models can be listed.

### Key Entities _(include if feature involves data)_

- **Connection settings**: the user's chosen connection method, provider, and selected model; the selected model is the value fallback may replace.
- **Available model list**: the set of model identifiers currently offered by a provider for a given connection, plus the time it was retrieved; cached on the device per connection.
- **Fallback notice**: a record surfaced in the conversation when an automatic model change occurs — the unavailable model, the replacement model, and when it happened.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: When the selected model has been retired by the provider, a user message still receives a complete answer with zero manual steps in 100% of cases where at least one alternative model is available.
- **SC-002**: 100% of automatic model changes are accompanied by an in-conversation notice naming the old and new model, delivered within the same reply.
- **SC-003**: Zero raw or technical provider error dumps are shown to users for model-availability failures; affected users always see a plain-language explanation and a path to settings.
- **SC-004**: Users can retrieve the provider's current model list on demand in under 5 seconds under normal network conditions, and 100% of settings views display when the shown list was last retrieved.
- **SC-005**: After a successful fallback, the user's next message succeeds on the first attempt (the retired model is never attempted again) in 100% of cases.
- **SC-006**: Users can identify an unavailable saved selection in settings before sending a message, via the visible unavailable marking.

## Assumptions

- Cloud providers expose a programmatic way to list the models currently available to the user's credentials (standard for GitHub Copilot and OpenAI-compatible providers); custom endpoints that lack this are handled by graceful degradation, not by fallback.
- Model-unavailable failures are distinguishable from other provider errors (e.g., by status and error codes); where a provider is ambiguous, the system errs on the side of NOT falling back.
- Replacement selection is fully automatic in this version: a small built-in preference order for GitHub Copilot, otherwise the provider's list order; user-configurable fallback ordering is out of scope.
- The replacement model becomes the saved selection (with an in-conversation notice); a per-request-only fallback mode that preserves the original selection is out of scope.
- The local ACP agent manages its own model; it is out of scope for both fallback and model listing.
- Fallback is reactive (on failure at request time); proactively validating the selected model before every message is out of scope, to keep normal requests fast.
- Switching models mid-reply is only safe before content for that step has been shown; mid-stream failover within a single step is out of scope.
- All user-facing copy is in English.
