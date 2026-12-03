#!/bin/sh
set -eu
umask 077
D=$(CDPATH= cd -P "$(dirname "$0")" && pwd -P)
command -v node >/dev/null 2>&1 || { echo 'node must be on PATH' >&2; exit 1; }
DATA_DIR=${PIXEL_PARTY_BOARD_DATA_DIR:-"$D/data"}
case "$DATA_DIR" in /*) ;; *) echo 'PIXEL_PARTY_BOARD_DATA_DIR must be an absolute path' >&2; exit 1;; esac
if [ -f "$DATA_DIR/server.pid" ]; then
  PID=$(cat "$DATA_DIR/server.pid")
  case "$PID" in ''|*[!0-9]*) echo 'invalid pid; preserving pid file' >&2; exit 1;; esac
  if kill -0 "$PID" 2>/dev/null; then
    if ! ps -p "$PID" -o command= 2>/dev/null | grep -F 'server.mjs' >/dev/null; then
      echo 'pid does not identify server.mjs; refusing to stop it' >&2; exit 1
    fi
    kill "$PID"
  fi
  rm -f "$DATA_DIR/server.pid"
fi
echo stopped
