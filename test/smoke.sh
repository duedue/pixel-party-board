#!/bin/sh
set -eu
D=$(CDPATH= cd -P "$(dirname "$0")/.." && pwd -P)
T=$(mktemp -d "$D/.smoke.XXXXXX")
RUNNER=
cleanup() {
  if [ -n "$RUNNER" ]; then kill "$RUNNER" 2>/dev/null || :; wait "$RUNNER" 2>/dev/null || :; fi
  if [ -f "$T/server.pid" ]; then kill "$(cat "$T/server.pid")" 2>/dev/null || :; fi
  rm -rf "$T"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
node "$D/test/smoke.mjs" "$T" &
RUNNER=$!
if wait "$RUNNER"; then RUNNER=; else RUNNER=; exit 1; fi
