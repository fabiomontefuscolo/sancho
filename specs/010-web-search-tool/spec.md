# Feature Specification: Web Search Tool

**Feature Branch**: `010-web-search-tool`

**Created**: 2026-09-25

**Status**: Draft

**Input**: User description: "Add a `webSearch` tool to the agent in the Chrome extension, with user-selectable search providers: SearXNG (self-hosted, no API key), SerpAPI (API key), Brave Search API (API key), and LLM-native web search (uses the active LLM provider's built-in search capability). Because search queries leave the local machine, the capability is gated behind an explicit global opt-in toggle in settings (constitution Article IV). The constitution otherwise permits the tool provided it follows the unified tool/provider patterns and privacy-by-default constraints."

## User Scenarios & Testing _(mandatory)_

### User Story 1 - Enable Web Search and Let the Agent Search (Priority: P1)

The user opens the settings page, sees a Web Search section, turns the feature on, picks a search provider, and completes that provider's minimal configuration. From then on, when chatting with the agent, the agent can search the web to answer questions or gather current information, and the user sees the search results reflected in the agent's answers.

**Why this priority**: This is the core value of the feature — without an enabled, configured provider and a working search capability, nothing else matters. It is also the constitution-gated flow (explicit opt-in), so it must work end to end first.

**Independent Test**: Enable web search in settings with a self-hosted provider and a reachable instance, then ask the agent a question that requires current information; verify the agent performs a search and grounds its answer in the returned results. Delivers a fully usable MVP on its own.

**Acceptance Scenarios**:

1. **Given** web search has never been configured, **When** the user opens the settings page, **Then** a Web Search section is visible with the feature disabled by default
2. **Given** web search is disabled, **When** the user asks the agent something requiring a web search, **Then** the agent does not search and explains that web search can be enabled in settings
3. **Given** web search is enabled with a valid provider configuration, **When** the user asks the agent a question requiring current information, **Then** the agent issues a search, receives a bounded list of results (title, link, snippet), and uses them in its reply
4. **Given** web search is enabled, **When** the user disables the toggle, **Then** the agent immediately loses the search capability without requiring a restart

---

### User Story 2 - Choose Among Search Providers (Priority: P2)

The user can choose the search backend that fits their privacy and cost preferences: a self-hosted SearXNG instance (no account or key, queries go only to the user's own server), SerpAPI (hosted, requires an API key), Brave Search API (hosted, requires an API key), or the active LLM provider's native web search (no separate search configuration at all).

**Why this priority**: Provider choice is the feature's distinguishing design decision (privacy-conscious users vs. convenience users), but the feature is viable with a single working provider; selection UI and per-provider configuration build on the P1 flow.

**Independent Test**: With web search enabled, switch between providers in settings, complete each provider's required fields, and verify the agent searches successfully through the selected backend — or that unavailable options are clearly marked as such.

**Acceptance Scenarios**:

1. **Given** the user selects the self-hosted provider, **When** they enter their instance address, **Then** no API key is required and a local (loopback) address over plain HTTP is accepted
2. **Given** the user selects the hosted key-based provider, **When** no API key has been stored, **Then** the settings UI clearly indicates a key is required and the agent cannot search until one is provided
3. **Given** the user selects LLM-native search, **When** the currently active LLM connection does not support native web search, **Then** that option is unavailable or clearly flagged as unsupported for the current connection
4. **Given** a stored provider API key, **When** the key is used, **Then** it is never displayed in plain text, logged, or included in conversation content

---

### User Story 3 - Understand and Control What Leaves the Device (Priority: P3)

The user understands that enabling web search means the agent may send search queries — which can derive from page content or conversation context — to an external service, and stays in control: the feature is off unless explicitly enabled, and disabling it stops all search traffic immediately.

**Why this priority**: Privacy transparency is a constitutional requirement (Article IV) rather than a differentiating feature, and it is largely satisfied by the P1 opt-in flow; this story covers the surrounding messaging and edge behavior.

**Independent Test**: Inspect the settings section and agent behavior with the toggle on and off; verify the privacy notice is shown at the point of enablement and that no search requests occur while disabled.

**Acceptance Scenarios**:

1. **Given** the Web Search settings section, **When** the user views the enable toggle, **Then** a plain-language notice explains that search queries will be sent to the selected external service
2. **Given** web search is enabled and a conversation is in progress, **When** the user disables the toggle mid-conversation, **Then** subsequent agent turns cannot search, even if the agent had planned to
3. **Given** web search is enabled, **When** an audit of network traffic is performed with the toggle off, **Then** zero requests reach any search provider endpoint

---

### Edge Cases

- The self-hosted instance is unreachable, returns an error, or is misconfigured — the agent receives a clear, actionable failure it can relay to the user, and the conversation continues.
- The hosted provider rejects the API key (invalid, quota exhausted) — the failure message tells the user to check the key in settings.
- A search returns zero results — the agent is informed of the empty result set rather than receiving an error.
- The user switches the active LLM connection while LLM-native search is selected and the new connection lacks native search — the configuration is flagged and the agent falls back to being unable to search until the user adjusts settings.
- The agent requests an unusually large number of results — the result count is capped at a fixed maximum regardless of the request.
- The search backend responds slowly — the agent's search attempt times out gracefully without stalling the conversation indefinitely.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: The system MUST provide a Web Search section in settings containing an enable/disable toggle, with web search **disabled by default** for all users.
- **FR-002**: The system MUST display a plain-language privacy notice at the point of enablement stating that search queries — which may derive from page or conversation content — are sent to the selected external search service.
- **FR-003**: The system MUST let the user select one search provider among: self-hosted SearXNG instance, hosted SerpAPI, hosted Brave Search API, and LLM-native web search.
- **FR-004**: For the self-hosted provider, the system MUST require only the instance address and MUST accept local loopback addresses over plain HTTP (remote addresses must use HTTPS).
- **FR-005**: For each hosted key-based provider (SerpAPI, Brave Search), the system MUST require an API key, stored via the extension's existing secure key storage and referenced indirectly (never embedded in settings payloads, logs, or conversation content).
- **FR-006**: The LLM-native option MUST be selectable only when the currently active LLM connection supports native web search; otherwise it MUST be visibly unavailable or flagged as unsupported.
- **FR-007**: When web search is enabled and fully configured, the agent MUST be offered a search capability accepting a query string and an optional result count.
- **FR-008**: When web search is disabled or not fully configured, the agent MUST NOT be offered the search capability, and any user request requiring search MUST produce a response directing the user to the settings page.
- **FR-009**: The enable/disable toggle MUST take effect immediately for subsequent agent turns without requiring a browser restart or extension reload.
- **FR-010**: Search results returned to the agent MUST be bounded: a default of 5 results per query and a hard maximum of 10, each result containing a title, link, and short snippet.
- **FR-011**: Search failures (unreachable instance, rejected key, provider error, timeout) MUST surface to the agent as structured, human-explainable errors so the conversation can continue gracefully.
- **FR-012**: The user's web search configuration (toggle state, provider choice, instance address, key reference) MUST persist across browser sessions and be editable at any time from settings.
- **FR-013**: Executing a web search MUST NOT require any additional browser permissions or host-access declarations beyond what the extension already has.

### Key Entities

- **WebSearchConfig**: The user's web search settings — enabled flag, selected provider, self-hosted instance address, and an indirect reference to the stored API key. Persisted with other extension settings.
- **SearchResult**: A single search hit as delivered to the agent — title, link, snippet. Transient; not persisted.
- **SearchProvider**: A selectable search backend (self-hosted, hosted key-based, or LLM-native) with its own configuration requirements and capability constraints.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: A user can enable and configure web search (any provider) in under 2 minutes from opening the settings page.
- **SC-002**: 100% of agent conversations started while web search is disabled generate zero network requests to any search provider endpoint (auditable).
- **SC-003**: When enabled and configured, the agent successfully answers questions requiring current information in at least 90% of test conversations, citing or paraphrasing search results.
- **SC-004**: No search query ever returns more than 10 results to the agent, regardless of what the agent requests.
- **SC-005**: Every search failure mode (unreachable instance, bad key, timeout, zero results) yields an agent-visible, user-explainable outcome in 100% of tested cases — no silent hangs or crashes.

## Assumptions

- The existing settings page, secure key storage, and per-provider configuration patterns from the LLM connection feature are reused; no new storage mechanism is introduced.
- The extension's existing broad host access covers requests to user-chosen search endpoints, so no manifest or permission changes are required.
- LLM-native web search support varies by LLM connection; the capability matrix per connection type is determined during planning, and unsupported combinations are surfaced in the UI rather than failing at search time.
- Search result snippets are sufficient for the agent's needs in v1; opening a result link uses the agent's existing page-reading capability rather than a new tool.
- The self-hosted provider is assumed to expose a standard JSON search API; instances requiring authentication beyond a loopback deployment are out of scope for v1.
- Searches are executed from the extension's orchestrating context (not from page context), consistent with the constitution's architecture principle; this is an architectural constraint, not a user-facing choice.
