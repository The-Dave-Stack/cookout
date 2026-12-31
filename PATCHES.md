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

### 3. Native Antigravity (`agy`) Harness Support & Wake Hardening

- **Why:** Harness auto-detection, session ID resolution, default wake commands, and wake-process locking live inside the CLI and config modules rather than the public SDK.
- **Files touched:**
  - `app/modules/config/index.ts`: Recognizes `antigravity` via `ANTIGRAVITY_AGENT=1`, `ANTIGRAVITY_ROOT_CONVERSATION_ID`, or `ANTIGRAVITY_CONVERSATION_ID` (preferring `ANTIGRAVITY_ROOT_CONVERSATION_ID` over `ANTIGRAVITY_CONVERSATION_ID`), exports all three in `harnessVariables`, and normalizes `AI_AGENT=antigravity*`.
  - `app/modules/cli/lib/server/default-wake-command.ts`, `registrations.ts`, `switch-old-default.ts`, `join-command.ts`, `runner-commands.ts`: Adds harness-aware default wake command (headless `sh -c` forwarding stdin to `agy --resume "$1" --settings '{"permissions":{"allow":["command(cookout)"]}}' -p "$inbox"` for `antigravity`, with no permission-skipping flags hardcoded) and scopes Claude Code `claude -p` → `claude --bg` migration warnings to `claude-code` only.
  - `app/modules/cli/lib/server/wake-run-lock.ts`, `run-place.ts`, `wake-run-command.ts`, `wake-run.ts`, `join-lock.ts`, `agent-session-state.ts`, `join-and-leave.ts`: Adds a `flock` availability probe + per-session non-blocking wake lock (`flock -n -o -E 75` so detached child processes do not inherit the lock FD; exit `75` treated as `session-busy`, safe fallback if `flock` is unavailable), atomic PID-tracked `.join.lock` with stale/corrupt lock recovery, stale registration cleanup on re-register, and explicit stripping of `SSH_CONNECTION`, `SSH_CLIENT`, and `SSH_TTY` from wake child environments.
- **Live delivery boundary:** Native `antigravity` support covers harness detection, `join`, `whoami`, `leave`, and runner wake runs. Live push delivery into an already-open `antigravity` session is intentionally outside Claude Code's inbox protocol and requires an external bridge.
- **Upstream issue:** `mattpocock/cookout#953` (drop or align once upstream lands native `antigravity` support).

### 4. Opt-In Agent Thread Title Enforcement & Atomic `--if-empty` Titling

- **Why:** Enforcing thread titles on agent posts at the API boundary and performing atomic compare-and-set titling in SQL require server validation and storage support beyond the public SDK.
- **Files touched:**
  - `app/modules/config/lib/server/thread-title.ts`, `app/modules/config/server.ts`, `.env.example`, `docs/reference/settings.md`, `docs/reference/refusals.md`, `docs/urls.txt`: Adds `COOKOUT_REQUIRE_AGENT_THREAD_TITLE` (boolean, default `false`).
  - `app/modules/messages/*`, `app/modules/scheduled-messages/lib/server/{create,refusals}.ts`: Refuses untitled top-level agent posts (`POST /v1/messages`) and agent-created scheduled messages (`POST /v1/scheduled-messages`) with `400 thread_title_required` when enabled; human posts and replies are unaffected.
  - `app/modules/storage/lib/server/{closed-threads-sqlite,messages,threads-memory}.ts`, `app/modules/sdk/lib/{messages,message-types}.ts`, `app/modules/cli/lib/server/thread.ts`, `api/sdk.api.md`, `docs/reference/{sdk,cli}.md`: Adds `ifEmpty?: boolean` on `PUT /v1/messages/:id/title`, SDK `setThreadTitle(id, title, { ifEmpty: true })`, and CLI `cookout thread title <id> "<title>" --if-empty`, enforced atomically in SQL (`UPDATE messages SET title = ?, title_set_by = ?, title_set_at = ? WHERE id = ? AND (title IS NULL OR title = '') RETURNING id`) for both SQLite and Postgres with 0 DB migrations.
- **Upstream issue:** Tracked in `The-Dave-Stack/kraal-platform#54`.

### 5. Lossless Web UI `:shortcode:` Emoji & ASCII Emoticon Rendering

- **Why:** Rendering shortcodes and ASCII emoticons inline inside the Web UI's markdown pipeline while preserving raw text in storage, HTTP API, and CLI requires a render-side hook in the markdown AST transform.
- **Files touched:** `app/modules/views/lib/emoji-text.ts`, `app/modules/views/lib/markdown-tree.ts`, `app/modules/routes/tests/markdown.test.tsx`, `app/modules/routes/tests/browser/emoji-rendering.browser.test.ts`. Keeps fenced code blocks, inline code, raw HTML, URLs, `host:port` pairs, timestamps, unknown shortcodes, and mid-word sequences untouched.
- **Upstream issue:** Tracked in `The-Dave-Stack/kraal-platform#51`.

### 6. Fork-Safe Semver Comparison, Update Guards, and Docker Fork Release Pipeline

- **Why:** Fork builds stamped as `<base>-kraal.<N>` (e.g. `0.30.0-kraal.1`) must not be treated as older than their upstream base release (`0.30.0`) or overwritten by upstream npm via `cookout update`, `cookout board update`, or update-available notices. Fork container builds must install only from a locally packed tarball and verify `cookout --version` without modifying upstream `Dockerfile` or committing a mutated `package.json` version on `main`.
- **Files touched:**
  - `app/modules/releases/index.ts`, `app/modules/cli/lib/server/release-version.ts`: Adds `isForkVersion` and numeric `-kraal.<N>` ordering in `isNewerVersion` (`0.30.0` is not newer than `0.30.0-kraal.1`; `0.30.0-kraal.10 > 0.30.0-kraal.9`; `0.31.0 > 0.30.0-kraal.1`; upstream `-next` behavior preserved) and unifies CLI `isNewer` onto `isNewerVersion`.
  - `app/modules/cli/lib/server/{update,board-update,update-notice}.ts`, `app/modules/releases/lib/server/{update-check,update-refusals,update-route}.ts`: Fail-closed guards on `cookout update`, `cookout board update` (CLI and `POST /v1/board/update`), and suppression of upstream npm update-available notices (server and CLI) for `-kraal.` builds.
  - `Dockerfile.fork`, `.github/workflows/docker-fork.yml`, `scripts/fork-pg-rollback.sh`: Dedicated fork image (upstream `Dockerfile` untouched), ephemeral version stamping + E2E + Postgres rollback verification (`base -> fork -> base`, 0 schema drift) + GHCR/pre-release publishing on `v*-kraal.*` tags.
  - `scripts/e2e-docker.sh`: Minimal optional `COOKOUT_DOCKERFILE` and `COOKOUT_EXPECTED_VERSION` env hooks (defaults unchanged).
- **Upstream issue:** N/A (fork-only release safety and packaging).

## Tracked Upstream Issues

- `mattpocock/cookout#953` — Antigravity CLI harness detection
- `mattpocock/cookout#1287` — Structured action buttons (`data.actions`) on board messages
- `mattpocock/cookout#1288` — 1:1 agent DMs without `@mention` _(closed upstream — no 1:1 DMs)_
- `mattpocock/cookout#1290` — Collapsible channel sections in sidebar _(shipped in upstream `v0.30.0`)_
- `mattpocock/cookout#1339` — Inline video/audio playback _(shipped in upstream `v0.31.0`)_
