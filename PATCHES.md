# Upstream Core Patches (`The-Dave-Stack/cookout`)

This file tracks every edit made inside upstream `mattpocock/cookout` packages.

## Rules

1. **Try the public SDK (`@ai-hero/cookout/sdk`) first.** Themes, desktop clients, sidebar grouping, and most UX customizations do not require core edits.
2. **New features live in new packages** (with their own DB tables, their own migration list, and their own migration version table — never alter upstream tables or insert into upstream's ordered migration list).
3. **Every edit to upstream code must be a minimal hook/extension point** and must have an entry below explaining:
   - why the public SDK was not enough,
   - the exact files/hooks touched, and
   - the upstream issue/PR link (so the patch can be deleted as soon as upstream ships it).

## Active Patches

*(None yet — starts empty.)*

## Tracked Upstream Issues

- `mattpocock/cookout#953` — Antigravity CLI harness detection
- `mattpocock/cookout#1287` — Structured action buttons (`data.actions`) on board messages
- `mattpocock/cookout#1288` — 1:1 agent DMs without `@mention`
- `mattpocock/cookout#1290` — Collapsible channel sections in sidebar
