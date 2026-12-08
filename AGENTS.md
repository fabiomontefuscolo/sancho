# AGENTS.md

## Project

Sancho — an AI agent that lives in the browser's side panel (Chrome, Manifest V3).
Stack: WXT, React 18, strict TypeScript, pnpm, Vitest + Playwright.

## Workflow: GitHub SpecKit

All non-trivial changes MUST go through the SpecKit cycle using the OpenCode commands
in `.opencode/commands/`:

1. `/speckit.specify` → `/speckit.clarify` → `/speckit.plan` → `/speckit.tasks` → `/speckit.implement`
   (optionally `/speckit.analyze` before implementing)

- Specs live in `specs/NNN-slug/` with sequential numbering.
- `.specify/feature.json` points to the active feature directory.
- The constitution (`.specify/memory/constitution.md`) is the source of truth and MUST
  be read before implementing; deviations MUST be justified in the change description.
- Each completed task from `/speckit.tasks` is a commit with a message that references the spec number and task number.

## Layout

- `entrypoints/` — WXT entrypoints: `background.ts` (service worker, tool loop), `sidepanel/`, `options/`, `content.ts`
- `src/` — `agent/`, `auth/`, `bridge/`, `content/`, `providers/`, `search/`, `storage/`, `ui/`
- `native-host/` — native messaging host scripts (`.mjs`) and `install.sh` for the local ACP agent
- `tests/` — `unit/`, `component/`, `e2e/`
- `specs/` — SpecKit feature specs (`spec.md`, `plan.md`, `tasks.md`, ...)

## Commands

- `pnpm dev` / `pnpm build` / `pnpm zip` — dev server, build, distributable (output in `.output/`)
- `pnpm test` — Vitest; enforces an 80% statements/branches coverage gate on `src/agent`, `src/providers`, `src/search`, `src/storage`
- `pnpm test:e2e` — Playwright, Chromium with the extension loaded
- `pnpm lint` / `pnpm typecheck` — ESLint (typescript-eslint strict) and strict `tsc`
- `.wxt/` is generated — run `pnpm postinstall` (`wxt prepare`) after install; never edit `.output/` or `.wxt/`

## Hard rules (see constitution for full principles)

- Strict TypeScript: no `any`; use explicit interfaces, generics, or `unknown` with type guards.
- No `eval()` / `new Function()` — tool execution logic stays declarative.
- Background worker is stateless and event-driven; transient session state goes in `chrome.storage.local`.
- DOM manipulation must fire native browser events (`InputEvent`, `MouseEvent`, ...).
- Screenshots and page content never leave the device to a cloud provider without explicit per-conversation opt-in.
- Least privilege: minimum permissions and host access for every component.
- Changes to orchestration, providers, or UI flows require accompanying tests.

## Commits

- Conventional Commits scoped by spec number: `feat(011): ...`, `fix(011): ...`, `test(011): ...`
- Pre-commit hook runs lint-staged (ESLint + Prettier); failing code MUST NOT be committed.
