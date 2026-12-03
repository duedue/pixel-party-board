# Good first issue drafts

Drafts only. Open these as GitHub issues after the repository is public.

## 1. Add a `--help` message to `start.sh` and `stop.sh`
Print the environment variables (`PIXEL_PARTY_BOARD_DATA_DIR`, `PIXEL_PARTY_BOARD_PORT`)
and exit 0. Acceptance: `sh start.sh --help` prints usage and starts nothing;
`sh -n` and `dash -n` still pass.

## 2. Show the data directory path in the page footer
Expose the resolved data directory in `/api/state` (read-only) and render it in a small
footer line. Acceptance: smoke test asserts the field; no secrets or home paths beyond
the configured directory.

## 3. Add a test for `hook.mjs` with a malformed stdin payload
Feed empty and non-JSON stdin; the hook must exit 0 and write nothing. Acceptance: new
case in `test/smoke.mjs` passes and fails when the guard is removed.

## 4. Document a sample `hooks.example.json` walkthrough in the README
Add a short step-by-step with expected output of `curl http://127.0.0.1:8765/api/state`.
Acceptance: commands copy-paste cleanly on macOS and Linux.

## 5. Add a colour-blind-friendly palette option
Add a `palette` field to `config.json` (`default` | `high-contrast`) that swaps the CSS
tokens. Acceptance: validated server-side like other config fields; smoke test covers an
invalid value.
