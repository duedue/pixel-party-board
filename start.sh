#!/bin/sh
set -eu
umask 077
D=$(CDPATH= cd -P "$(dirname "$0")" && pwd -P)
command -v node >/dev/null 2>&1 || { echo 'node must be on PATH' >&2; exit 1; }
DATA_DIR=${PIXEL_PARTY_BOARD_DATA_DIR:-"$D/data"}
case "$DATA_DIR" in /*) ;; *) echo 'PIXEL_PARTY_BOARD_DATA_DIR must be an absolute path' >&2; exit 1;; esac
cd "$D"
PORT=$(node --input-type=module -e "import { PORT } from './runtime.mjs'; console.log(PORT)" ) || exit 1
mkdir -p "$DATA_DIR"
chmod 700 "$DATA_DIR"
if [ -f "$DATA_DIR/server.pid" ]; then
  PID=$(cat "$DATA_DIR/server.pid")
  case "$PID" in ''|*[!0-9]*) ;; *)
    if ps -p "$PID" -o command= 2>/dev/null | grep -F 'server.mjs' >/dev/null; then
      echo "already running (pid $PID)"; exit 0
    fi;;
  esac
fi
: >> "$DATA_DIR/server.log"
chmod 600 "$DATA_DIR/server.log"
nohup node "$D/server.mjs" >> "$DATA_DIR/server.log" 2>&1 &
PID=$!
printf '%s\n' "$PID" > "$DATA_DIR/server.pid"
chmod 600 "$DATA_DIR/server.pid"
echo "started pid $PID -> http://127.0.0.1:$PORT/"
