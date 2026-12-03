#!/bin/sh
set -eu
D=$(CDPATH= cd -P "$(dirname "$0")/.." && pwd -P)
cd "$D"
T=$(mktemp -d "$D/.mutations.XXXXXX")
ACTIVE=
restore() {
  if [ -n "$ACTIVE" ]; then cp "$T/original" "$ACTIVE"; fi
  rm -rf "$T"
}
trap restore EXIT
trap 'exit 1' HUP INT TERM
if sh test/smoke.sh > "$T/baseline.log" 2>&1; then
  echo 'PASS baseline is green'
else
  cat "$T/baseline.log"; echo 'FAIL baseline'; exit 1
fi
COUNT=0
for KIND in fields unknown host roots url implicit job-enum job-override lang-enum locale-parity site-script site-missing-image hb-messages hb-desc hb-merge; do
  case "$KIND" in site-script|site-missing-image) ACTIVE=site/index.html;; locale-parity) ACTIVE=locales/zh-Hant.json;; roots|hb-desc|hb-merge) ACTIVE=hook.mjs;; job-override) ACTIVE=jobs.mjs;; *) ACTIVE=server.mjs;; esac
  cp "$ACTIVE" "$T/original"
  node test/mutate.mjs "$KIND"
  if sh test/smoke.sh > "$T/$KIND.log" 2>&1; then
    cp "$T/original" "$ACTIVE"; ACTIVE=
    echo "FAIL mutation $KIND stayed green"; exit 1
  else
    echo "PASS mutation $KIND turned red"
    sed -n '/^FAIL [0-9]/p' "$T/$KIND.log"
    COUNT=$((COUNT + 1))
  fi
  cp "$T/original" "$ACTIVE"
  ACTIVE=
done
echo "PASS $COUNT/15 mutations turned red; originals restored with cp"
