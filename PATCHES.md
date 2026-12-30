# Upstream Core Patches (`The-Dave-Stack/cookout`)

This file tracks every edit made inside upstream `mattpocock/cookout` packages.

## Rules

1. **Try the public SDK (`@ai-hero/cookout/sdk`) first.** Themes, desktop clients, sidebar grouping, and most UX customizations do not require core edits.
2. **New features live in new packages** (with their own DB tables, their own migration list, and their own migration version table — never alter upstream tables or insert into upstream's ordered migration list).
3. **Every edit to upstream code must be a minimal hook/extension point** and must have an entry below explaining:
   - why the public SDK was not enough,
   - the exact files/hooks touched, and
   - the upstream issue/PR link (so the patch can be deleted as soon as upstream ships it).
4. **Zero-barrel rule for new fork modules.** Do not create new `index.ts` re-export barrel files in fork code; import directly from concrete module files.

## Active Patches

### 1. Fork Workflow Override in `AGENTS.md`

- **Why:** Upstream `AGENTS.md` instructs agents to self-merge PRs into `v1` and run `origin/v1` / `deploy/*`-dependent scripts (`pnpm check`, `pnpm lint:changed`, `pnpm coverage:changed`, `pnpm hygiene`), which do not exist in this fork and conflict with coordinator-gated `epic/*` integration PRs.
- **Files touched:** `AGENTS.md` (prepended override block at top; upstream body left untouched for minimal merge conflicts).
- **Upstream issue:** N/A (fork-only workflow divergence).

### 2. Fork CI Workflow (`.github/workflows/fork-ci.yml`)

- **Why:** Upstream `.github/workflows/check.yml` and `browser.yml` trigger on `v1` and rely on `origin/v1` diffs, `deploy/*` tags, and Release coverage-map artifacts. The fork needs reliable CI (static checks, build, sharded Vitest unit/integration tests + coverage, and sharded Playwright browser tests) on `main` and `epic/*` without editing upstream workflow files.
- **Files touched:** `.github/workflows/fork-ci.yml` (new file; all upstream workflow files remain unmodified).
- **Upstream issue:** N/A (fork-only CI).

## Tracked Upstream Issues

- `mattpocock/cookout#953` — Antigravity CLI harness detection
- `mattpocock/cookout#1287` — Structured action buttons (`data.actions`) on board messages
- `mattpocock/cookout#1288` — 1:1 agent DMs without `@mention` _(closed upstream — no 1:1 DMs)_
- `mattpocock/cookout#1290` — Collapsible channel sections in sidebar _(shipped in upstream `v0.30.0`)_
- `mattpocock/cookout#1339` — Inline video/audio playback
