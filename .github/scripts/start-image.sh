#!/usr/bin/env bash
# Starts an image as people do and checks it: the entrypoint, the healthcheck, who owns the files, and shutting down.
#   bash .github/scripts/start-image.sh <image>
# With BROWSER_CHECK=1 it also uses the app in a browser (browser-check.mjs), which needs `npm ci` and Chrome.
set -euo pipefail
image=$1

fail() { echo "::error::$1"; exit 1; }
# Its logs say why, whatever failed.
trap 'code=$?; [ "$code" = 0 ] || docker logs curatorr || true; exit "$code"' EXIT

# A file from before that the entrypoint must hand over to PUID:PGID.
config="$RUNNER_TEMP/config"
mkdir -p "$config" && touch "$config/older-file"
docker run -d --name curatorr -p 7979:7979 -e CURATORR_DEMO=1 -e PUID=1234 -e PGID=1234 \
  --health-start-interval 2s -v "$config:/config" "$image"
for _ in $(seq 60); do
  status=$(docker inspect -f '{{.State.Health.Status}}' curatorr)
  [ "$status" = starting ] || break
  sleep 2
done
[ "$status" = healthy ] || fail "The container didn't become healthy: $status"

# Curatorr runs as PUID:PGID, which owns the config folder, and keeps its database to itself.
uid=$(docker exec curatorr awk '/^Uid:/{print $2}' /proc/1/status)
[ "$uid" = 1234 ] || fail "Curatorr runs as uid $uid, not PUID 1234"
owner=$(stat -c %u:%g "$config/older-file")
[ "$owner" = 1234:1234 ] || fail "The config folder's files belong to $owner, not PUID:PGID"
ls "$config"/curatorr*.db > /dev/null || fail "No database in the config folder"
for f in "$config"/curatorr*.db*; do
  mode=$(stat -c %u:%a "$f")
  [ "$mode" = 1234:600 ] || fail "$(basename "$f") is $mode, not 1234:600"
done

[ -z "${BROWSER_CHECK:-}" ] || node .github/scripts/browser-check.mjs http://localhost:7979

# docker stop sends SIGTERM, which Curatorr answers by closing down and exiting with 0.
docker stop -t 20 curatorr
code=$(docker inspect -f '{{.State.ExitCode}}' curatorr)
[ "$code" = 0 ] || fail "Curatorr exited with $code after SIGTERM"
