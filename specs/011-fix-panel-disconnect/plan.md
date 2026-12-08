# Implementation Plan: Fix Panel Disconnect (Agent Stops Responding After First Reply)

**Branch**: `011-fix-panel-disconnect` | **Date**: 2026-12-08 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/011-fix-panel-disconnect/spec.md`

## Summary

The MV3 service worker is terminated by Chrome ~30s after the last activity once a run
finishes (an idle open port does not keep it alive). The side panel and options page each
open a single `chrome.runtime.connect` port at mount, never listen for `onDisconnect`,
and never reconnect — so the next `postMessage` throws on a dead port after the UI has
already optimistically updated, producing a silent, permanent "Thinking…" state that only
closing/reopening the panel cures. The fix introduces one shared, framework-agnostic
**UI port manager** (`src/bridge/ui-port.ts`) with automatic reconnect (eager bounded
backoff + lazy retry-on-send), resync-on-reconnect in both UI surfaces, explicit
delivery-failure and mid-run-interruption surfacing, and **keepalive holds** so the
background worker stays alive while any UI surface is connected. No manifest changes, no
new permissions, no changes to the envelope protocol.

## Technical Context

**Language/Version**: TypeScript (strict, `any` barred)

**Primary Dependencies**: WXT (MV3 framework), React 18, `@assistant-ui/react`
(`useExternalStoreRuntime`), `chrome.runtime` port/storage APIs

**Storage**: no new persisted state — conversations in `chrome.storage.local` remain the
resync source of truth; keepalive hold registry is transient worker memory (liveness
only, not agent state)

**Testing**: Vitest (unit: port manager, keepalive holds), React Testing Library
(component: reconnect flows in panel and options), Playwright (e2e worker-kill
validation where stable)

**Target Platform**: Chrome extension, Manifest V3 (background service worker + side
panel + options page)

**Project Type**: browser extension (single project, `src/` + `entrypoints/` + `tests/`)

**Performance Goals**: recovery perceived latency ≤ 2s on first message after suspension
(SC-002); keepalive ping interval 20s (< 30s idle timeout); reconnect backoff capped at
5s

**Constraints**: no new permissions/host access; envelope protocol in
`src/bridge/messages.ts` unchanged; StrictMode-safe effect lifecycles; 80% coverage gate
on new logic; no automatic resume of interrupted runs (spec assumption)

**Scale/Scope**: 1 new module, 2 hooks rewired, keepalive + background wiring edits, ~4
new/extended test files

## Constitution Check

_GATE: Must pass before Phase 0 research. Re-check after Phase 1 design._

| Article | Principle                      | Verdict                                                                                                                                                                                                                                        |
| ------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I       | MV3 core architecture          | PASS — the fix _embodies_ Art. I: it accepts worker termination as normal and makes UIs resilient. No persistent agent state added; keepalive holds are transient liveness timers, the pattern already established in `src/agent/keepalive.ts` |
| II      | Unified provider & tool layer  | PASS (N/A) — no provider or tool-loop changes; recovery guarantees apply to both provider modes equally (FR-010)                                                                                                                               |
| III     | Local agent & ACP              | PASS — ACP transport untouched; the ACP native port already handles its own `onDisconnect`; this feature covers the UI-side channel only                                                                                                       |
| IV      | Browser automation & security  | PASS (N/A) — no page-content, screenshot, or injection changes                                                                                                                                                                                 |
| V       | React UI & state sync          | PASS — strengthens the article's core rule: on every reconnect the UI resyncs from the service worker ("single source of truth") instead of trusting local state                                                                               |
| VI      | Typing, hygiene, quality gates | PASS — strict types, no `eval`, new module fully unit-tested, pre-commit gates apply                                                                                                                                                           |
| —       | Test-Driven Foundation         | PASS — unit tests for the port manager state machine and keepalive holds; component tests for both reconnect flows; 80% coverage gate preserved                                                                                                |
| —       | Least Privilege                | PASS — no new permissions                                                                                                                                                                                                                      |
| —       | Privacy by Default             | PASS — no data leaves the device; reconnection carries only existing envelopes                                                                                                                                                                 |

**Gate result: PASS — no violations, no Complexity Tracking entries required.**

## Project Structure

### Documentation (this feature)

```text
specs/011-fix-panel-disconnect/
├── plan.md                    # This file
├── research.md                # Phase 0 output
├── data-model.md              # Phase 1 output
├── quickstart.md              # Phase 1 output
├── contracts/
│   └── ui-port-channel.md     # Phase 1 output
└── tasks.md                   # Phase 2 output (/speckit.tasks — NOT created here)
```

### Source Code (repository root)

```text
src/
├── bridge/
│   ├── messages.ts            # UNCHANGED — envelope protocol
│   └── ui-port.ts             # NEW — shared port manager: reconnect, retry-on-send,
│                              #      resync hook, dead-context detection
├── ui/hooks/
│   ├── useSanchoRuntime.ts    # MOD — use port manager; resync on reconnect; safe post
│   │                          #      for all sends; mid-run interruption surfacing
│   └── useOptionsBridge.ts    # MOD — use port manager; resync on reconnect; save-error
│                              #      surfacing
├── agent/
│   └── keepalive.ts           # MOD — hold/release refcount so a connected UI keeps the
│                              #      worker alive (bypasses ACP grace expiry)
└── agent/chat-handler.ts      # MOD (hardening) — fresh agent session when the stored one
                               #      is stale from a mid-run kill (non-terminal state)

entrypoints/
└── background.ts              # MOD — hold keepalive on UI port connect, release on
                               #      disconnect

tests/
├── unit/
│   ├── ui-port.test.ts        # NEW — state machine, backoff, retry-on-send,
│   │                          #      dead-context detection (fake timers)
│   └── keepalive.test.ts      # NEW/EXT — hold/release semantics, grace interaction
├── component/
│   ├── helpers/mock-port.ts   # MOD — simulateDisconnect, multiple ports per connect
│   ├── port-reconnect.test.tsx# NEW — panel reconnect, resync, composer never stuck
│   └── options.test.tsx       # EXT — options reconnect + save-after-idle
└── e2e/
    └── panel-reconnect.spec.ts# NEW (best-effort) — worker kill via CDP; manual
                               #      fallback documented in quickstart.md
```

**Structure Decision**: Single-project layout (existing). The only new production module
is `src/bridge/ui-port.ts`, placed beside the envelope protocol it transports; every
other change is a surgical edit to an established file. No new entrypoints, no manifest
changes.

## Complexity Tracking

No constitution violations — table omitted.

## Post-Design Constitution Re-Check

Re-evaluated after Phase 1 design (research.md, data-model.md, contracts/,
quickstart.md): all gates remain **PASS**. Notably:

- The port manager is a pure client of the existing envelope protocol — no message
  schema changes, so background routing and the ACP path are untouched (Art. II/III).
- Resync-on-reconnect reads exclusively from persisted conversation state, reinforcing
  the service worker as single source of truth (Art. V).
- Keepalive holds store only port identity for liveness refcounting — no agent or
  conversation state in worker memory (Art. I).
- The stale-session hardening in `chat-handler.ts` is a named, unit-tested branch, not
  ad-hoc state patching (Art. VI).
