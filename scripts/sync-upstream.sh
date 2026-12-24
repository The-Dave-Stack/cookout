#!/usr/bin/env bash
# Sync The-Dave-Stack/cookout with an official published @ai-hero/cookout npm release.
# Implements Kraal ADR 0003:
#   1) Resolves the first first-parent commit on upstream/main whose package.json matches <version>.
#   2) Cross-checks that the npm SLSA provenance gitCommit is an ancestor of that commit.
#   3) Tags upstream/v<version>, creates sync/upstream-v<version>, merges (--no-ff, never rebase),
#      regenerates pnpm-lock.yaml, and prints next steps to open a PR for human merge.
#
# Usage:
#   ./scripts/sync-upstream.sh [--dry-run] [version]
set -euo pipefail

DRY_RUN=0
VERSION=""
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *)
      if [ -z "$VERSION" ]; then
        VERSION="$arg"
      else
        echo "Unexpected argument: $arg" >&2
        exit 2
      fi
      ;;
  esac
done

if [ -z "$VERSION" ]; then
  VERSION="$(npm view @ai-hero/cookout dist-tags.latest)"
fi

case "$VERSION" in
  *-next-*)
    echo "Refusing to sync a 'next' snapshot ($VERSION). Pass a stable release version." >&2
    exit 1
    ;;
esac

echo "==> Target upstream version: $VERSION"
git fetch upstream main --quiet

# 1) Find first first-parent commit on upstream/main whose package.json carries $VERSION
RELEASE_SHA=""
while IFS= read -r sha; do
  ver="$(git show "${sha}:package.json" 2>/dev/null | python3 -c 'import sys,json; print(json.load(sys.stdin).get("version",""))' || true)"
  if [ "$ver" = "$VERSION" ]; then
    RELEASE_SHA="$sha"
    break
  fi
done < <(git log --first-parent --reverse --format=%H upstream/main -- package.json)

if [ -z "$RELEASE_SHA" ]; then
  echo "ERROR: No first-parent commit on upstream/main has package.json version == $VERSION" >&2
  exit 1
fi
echo "==> Resolved first-parent release commit: $RELEASE_SHA ($(git log -1 --format=%s "$RELEASE_SHA"))"

# 2) Cross-check with npm SLSA provenance attestation
ATTEST_URL="https://registry.npmjs.org/-/npm/v1/attestations/@ai-hero%2fcookout@${VERSION}"
ATTESTED_SHA="$(curl -fsSL "$ATTEST_URL" | python3 -c '
import sys, json, base64
data = json.load(sys.stdin)
for att in data.get("attestations", []):
    if "slsa" in (att.get("predicateType") or ""):
        payload = json.loads(base64.b64decode(att["bundle"]["dsseEnvelope"]["payload"]).decode())
        deps = payload.get("predicate", {}).get("buildDefinition", {}).get("resolvedDependencies", [])
        for d in deps:
            sha = (d.get("digest") or {}).get("gitCommit")
            if sha:
                print(sha)
                sys.exit(0)
sys.exit(1)
')"

if [ -z "$ATTESTED_SHA" ]; then
  echo "ERROR: Could not extract SLSA provenance gitCommit from $ATTEST_URL" >&2
  exit 1
fi

if ! git merge-base --is-ancestor "$ATTESTED_SHA" "$RELEASE_SHA"; then
  echo "ERROR: Provenance commit $ATTESTED_SHA is NOT an ancestor of $RELEASE_SHA — aborting." >&2
  exit 1
fi
echo "==> Provenance cross-check OK: $ATTESTED_SHA is an ancestor of $RELEASE_SHA"

TAG="upstream/v${VERSION}"
BRANCH="sync/upstream-v${VERSION}"

if [ "$DRY_RUN" -eq 1 ]; then
  echo "==> [dry-run] Would tag $TAG -> $RELEASE_SHA and merge onto branch $BRANCH from main."
  exit 0
fi

if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "ERROR: Working tree is dirty. Commit or stash changes before syncing." >&2
  exit 1
fi

git tag -f "$TAG" "$RELEASE_SHA"
git checkout main
git checkout -b "$BRANCH"

echo "==> Merging $TAG into $BRANCH (no-ff)..."
if ! git merge --no-ff "$TAG" -m "chore: sync upstream cookout v${VERSION}"; then
  echo "" >&2
  echo "MERGE CONFLICTS DETECTED (not resolved automatically):" >&2
  git diff --name-only --diff-filter=U >&2
  echo "Resolve conflicts manually, regenerate pnpm-lock.yaml with 'pnpm install', run checks, and open a PR." >&2
  exit 1
fi

if command -v pnpm >/dev/null 2>&1; then
  echo "==> Regenerating pnpm-lock.yaml..."
  pnpm install --no-frozen-lockfile
  if ! git diff --quiet pnpm-lock.yaml; then
    git add pnpm-lock.yaml
    git commit -m "chore: regenerate pnpm-lock.yaml for upstream v${VERSION}"
  fi
fi

echo ""
echo "==> Sync branch $BRANCH is ready. Next steps (human review & merge):"
echo "    1. Run upstream checks (e.g. pnpm check / tests)"
echo "    2. Push tag & branch: git push origin $TAG && git push -u origin $BRANCH"
echo "    3. Open PR: gh pr create --base main --head $BRANCH --title \"chore: sync upstream cookout v${VERSION}\""
