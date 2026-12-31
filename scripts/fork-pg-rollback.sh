#!/usr/bin/env bash
# scripts/fork-pg-rollback.sh <base-image> <base-version> <fork-image> <fork-version>
# Verifies Postgres schema compatibility and clean rollback across:
#   <base-version> -> <fork-version> -> <base-version>
# Asserts /v1/health returns the expected version on each leg and 0 schema/migration drift.
set -euo pipefail

base_image=${1:?usage: scripts/fork-pg-rollback.sh <base-image> <base-version> <fork-image> <fork-version>}
base_version=${2:?usage: scripts/fork-pg-rollback.sh <base-image> <base-version> <fork-image> <fork-version>}
fork_image=${3:?usage: scripts/fork-pg-rollback.sh <base-image> <base-version> <fork-image> <fork-version>}
fork_version=${4:?usage: scripts/fork-pg-rollback.sh <base-image> <base-version> <fork-image> <fork-version>}

postgres_image="postgres:18-alpine"
run="cookout-pg-rollback-$$-$RANDOM"
scratch=$(mktemp -d)
containers=()
networks=()

tear_down() {
  local i
  for ((i = ${#containers[@]} - 1; i >= 0; i--)); do
    docker rm --force --volumes "${containers[i]}" > /dev/null 2>&1 || true
  done
  for network in ${networks[@]+"${networks[@]}"}; do
    docker network rm "$network" > /dev/null 2>&1 || true
  done
  rm -rf "$scratch"
  echo "fork-pg-rollback: cleaned up $run"
}
trap tear_down EXIT
trap 'exit 130' INT TERM

wait_until() {
  local seconds=$1 what=$2 container=$3
  shift 3
  for _ in $(seq $((seconds * 2))); do
    if "$@" > /dev/null 2>&1; then
      return 0
    fi
    if [ "$(docker inspect --format '{{.State.Running}}' "$container")" != "true" ]; then
      echo "fork-pg-rollback: $what stopped first:" >&2
      docker logs "$container" >&2
      exit 1
    fi
    sleep 0.5
  done
  echo "fork-pg-rollback: $what didn't happen within $seconds s." >&2
  exit 1
}

logs_say() {
  docker logs "$1" 2>/dev/null | grep -q "$2"
}

snapshot_schema() {
  local out=$1
  docker exec "$db_container" psql -U cookout -d cookout -At -c "
    SELECT table_name || '.' || column_name || ':' || data_type || ':' || is_nullable
    FROM information_schema.columns
    WHERE table_schema = 'public'
    ORDER BY table_name, ordinal_position;
  " > "$out.columns"
  docker exec "$db_container" psql -U cookout -d cookout -At -c "
    SELECT version FROM schema_migrations ORDER BY version;
  " > "$out.migrations" 2>/dev/null || docker exec "$db_container" psql -U cookout -d cookout -At -c "
    SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;
  " > "$out.migrations"
}

database_password=$(node -e 'console.log(require("node:crypto").randomBytes(24).toString("hex"))')
secrets_key=$(node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
db_container="$run-db"

docker network create "$run" > /dev/null
networks+=("$run")
containers+=("$db_container")
POSTGRES_PASSWORD="$database_password" docker run --detach --name "$db_container" --network "$run" \
  --env POSTGRES_USER=cookout --env POSTGRES_DB=cookout --env POSTGRES_PASSWORD \
  --tmpfs /var/lib/postgresql "$postgres_image" > /dev/null
wait_until 60 "Postgres ready" "$db_container" \
  docker exec "$db_container" pg_isready --host 127.0.0.1 --username cookout --dbname cookout
database_url="postgres://cookout:$database_password@$db_container:5432/cookout"

boot_and_verify() {
  local leg=$1 img=$2 expected=$3
  local container="$run-$leg"
  local port url actual
  port=$(node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); });')
  url="http://127.0.0.1:$port"

  containers+=("$container")
  COOKOUT_SECRETS_KEY="$secrets_key" DATABASE_URL="$database_url" \
    docker run --detach --name "$container" --network "$run" --publish "127.0.0.1:$port:8080" \
    --env COOKOUT_SECRETS_KEY --env DATABASE_URL --env "COOKOUT_PUBLIC_URL=$url" \
    "$img" > /dev/null
  wait_until 60 "cookout ($leg) listening" "$container" logs_say "$container" '"listening"'

  actual=$(node -e 'fetch(process.argv[1]).then((r) => { if (!r.ok) process.exit(1); return r.json(); }).then((d) => console.log(d.version ?? ""))' "$url/v1/health")
  if [ "$actual" != "$expected" ]; then
    echo "fork-pg-rollback: [$leg] /v1/health version mismatch: expected $expected, got $actual" >&2
    exit 1
  fi
  echo "fork-pg-rollback: [$leg] /v1/health ok (version=$actual)"

  docker rm --force --volumes "$container" > /dev/null
}

boot_and_verify "base-before" "$base_image" "$base_version"
snapshot_schema "$scratch/before"
if [ ! -s "$scratch/before.columns" ]; then
  echo "fork-pg-rollback: schema snapshot before fork boot is empty" >&2
  exit 1
fi

boot_and_verify "fork" "$fork_image" "$fork_version"
boot_and_verify "base-after" "$base_image" "$base_version"
snapshot_schema "$scratch/after"
if [ ! -s "$scratch/after.columns" ]; then
  echo "fork-pg-rollback: schema snapshot after rollback is empty" >&2
  exit 1
fi

diff -u "$scratch/before.columns" "$scratch/after.columns"
diff -u "$scratch/before.migrations" "$scratch/after.migrations"
echo "fork-pg-rollback: PASS ($base_version -> $fork_version -> $base_version, 0 schema drift)"
