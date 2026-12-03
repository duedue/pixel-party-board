# Pixel Party Board
<img src="docs/images/pixel-party-board-icon.png" alt="Pixel Party Board icon" width="72" align="right">

**Website: <https://duedue.github.io/pixel-party-board/>** ([繁體中文](https://duedue.github.io/pixel-party-board/zh-TW/)) · [Roadmap](ROADMAP.md)

A local RPG-style dashboard for Claude Code windows: the main window is the hero,
other windows are squads, subagents are party members, and optional merge requests
(MRs) appear as boss rooms. The interface defaults to English, with Traditional Chinese available.

## Features

- Turn a single Claude Code window into a hero with its running subagents.
- Follow other windows as squads on a pixel RPG map.
- Give agents six job classes, with custom type mappings.
- Choose English or Traditional Chinese for the app interface.
- Show optional quests from a local JSON file.
- Turn optional merge-request command output into boss rooms.
- Keep hook data and the dashboard local, with a server bound to 127.0.0.1.
- Run on Node 22 with no package installation.

## Architecture overview

```text
Claude Code hook -> events.jsonl -> local Node server -> browser page
                                         ^             127.0.0.1 only
                                         |
                              optional MR command
```

## Quick start

With Node 22 available, get the project with these commands. Complete the hook
setup in the installation section before running the final command.

```sh
git clone https://github.com/duedue/pixel-party-board.git
cd pixel-party-board
./start.sh
```

## Requirements and installation

Node 22, Claude Code, and a POSIX shell. No package installation is required.

1. Back up `~/.claude/settings.json` before editing it.
2. Merge the `hooks` object from [hooks.example.json](hooks.example.json) into your
   settings, preserving any existing hooks. Replace all placeholder paths.
   Set `PIXEL_PARTY_BOARD_DATA_DIR` and `PIXEL_PARTY_BOARD_ROOTS` on the hook side as well as
   on the server side when needed; hooks do not inherit a server's environment.
   The example uses the documented [command hook structure](https://code.claude.com/docs/en/hooks).
3. Run `./start.sh`, then open `http://127.0.0.1:8765/`.
   Stop with `./stop.sh`, using the same data directory environment.

The five hook groups are PreToolUse (`Agent|SendMessage|Bash`), PostToolUse
(`.*`, all tools), SubagentStop, SessionStart, and Stop. Heartbeats are recorded
only on PostToolUse; keep PreToolUse unchanged to avoid duplicate collection.
Every example command is:

```sh
PIXEL_PARTY_BOARD_DATA_DIR=/path/to/data PIXEL_PARTY_BOARD_ROOTS=/path/to/projects node /path/to/hook.mjs
```

## Single-window mode

When exactly one window has events within `parties.idleHours`, it automatically
becomes the hero and its running subagents populate the map. Named and unnamed
windows both work; no second window or MR command is required. This implicit
choice is never saved to `config.json`. Choose a main window explicitly in settings
when needed; an explicit choice takes priority.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `PIXEL_PARTY_BOARD_DATA_DIR` | `<real program directory>/data` | Absolute runtime directory. Relative paths and `~` are rejected by the server and shell scripts; the hook silently falls back to its default. |
| `PIXEL_PARTY_BOARD_PORT` | `8765` | Integer 1–65535; invalid values warn and fall back to 8765. Only 127.0.0.1 is supported. |
| `PIXEL_PARTY_BOARD_ROOTS` | All windows | Hook only: comma-separated absolute project roots; `~` expands to the home directory. Matches the root itself and descendants, with path boundaries. |
| `PATH` | Starting process environment | Provides Node for scripts and executable lookup for the optional MR command. This is not a login shell's PATH. |
| `HOME`, `LANG` | Starting process environment | Passed, with PATH only, to the optional MR command. |

Runtime data includes `events.jsonl`, its rotated `.1` file, `sessions.json`,
`hb-last.json`, `quests.json`, `config.json`, `server.log`, and `server.pid`.
The data directory is mode 0700 and runtime files are mode 0600. Data initialization failure stops
the server; hook failures silently exit 0 so tool calls can continue.

## Configuration

The server creates `data/config.json` only if it does not exist. Copy
[config.example.json](config.example.json) as a starting point if desired.
The UI edits the normal fields through `/api/config`.
Set `lang` in `config.json` or through `/api/config` and reload the page to change
the language. Existing configs without `lang` default to English; missing locale
keys fall back to English.

| Field | Meaning |
| --- | --- |
| `lang` | UI language: `en` (default) or `zh-Hant`. |
| `title` | Board title, 1–30 characters; default `Pixel Party Board`. |
| `hero.name` | Display name, up to 40 characters; default `Hero`. |
| `hero.session` | Main window name; empty until selected. |
| `hero.look` | `leader`, `captain`, `knight`, `scout`, or `mage`. |
| `parties.auto` | Discover squads linked to the main window by messages. |
| `parties.idleHours` | Link lifetime, integer 1–720; default 24. |
| `parties.added`, `parties.removed` | Explicit window-name lists. |
| `parties.alias` | Window name to display name. |
| `parties.gender` | Window name to `M`, `F`, or `random`. |
| `jobs` | Agent type to `pioneer`, `art`, `scholar`, `sentinel`, `aide`, or `observer`; overrides built-ins. Up to 64 keys, 1–40 characters, stored lowercase; default `{}`. Example: `{"explore":"scholar"}`. |
| `mrCommand` | Operator only: top-level, hand-edited shell command; cannot be set through the UI. Unset disables rooms and executes nothing. |
| `issueBaseUrl` | Operator only: top-level, hand-edited issue tracker base URL; cannot be set through the UI. Only HTTP/HTTPS, without credentials; server adds a trailing slash. Unset or invalid means plain issue keys without links. |

Operator fields must be top-level. Placing them inside nested objects makes the
normal configuration fall back to defaults. Invalid operator values are ignored
individually. UI saves preserve their original top-level values, even invalid
ones. GET configuration never exposes either operator field; state exposes only
the validated issue base URL, never the command. A malformed existing config
is preserved byte for byte: startup warns and uses defaults in memory; UI saves
return 500 until the operator repairs the file.

**`mrCommand` executes a shell command on your behalf. Use only commands you trust.**
It must be a single line of at most 500 characters, without control characters.
It runs via `/bin/sh -c` in the data directory, with only PATH, HOME and LANG,
a 15-second timeout and a 1 MiB output limit. Output is refreshed approximately
once a minute when state is requested; failures show a room information error.
Never place secrets in issue URLs: these are sent to the local UI, and clicking
an issue link contacts that issue tracker.

## Optional data sources

Generate `quests.json` using your AI, an issue tracker integration, or any other
method. See [quests.example.json](quests.example.json). The top-level object has
`generatedAt` (ISO timestamp), `sprint` (string or null), `epics` (objects with
`key`, `summary`, `issues`), and `standalone` (issue objects). Each issue has
`key`, `summary`, `status`, `statusCategory` (`todo`, `indeterminate`, `done`),
`urgent` and `accepted` booleans. Keys can be generic values such as `DEMO-1`.

The optional MR command emits one record per line, exactly:

```text
!<iid> <sha> review=<text> pipe=<text> merge=<text> unresolved=<n> ... READY=yes|no | <title>
```

`iid` and `unresolved` are integers; `sha`, `pipe`, and `merge` are non-whitespace
tokens. The literal `...` represents optional extra fields. Only the `review=`
field is accepted. For example:

```text
!1 abc123 review=approved pipe=passed merge=clean unresolved=0 READY=yes | Example change
```

Optional `<window-name>.md` files in the data directory provide short status
lines when available. Optional `decisions.md` uses headings such as
`## Example decision [open]`; missing status or decision files are allowed.
The synthetic event and session examples illustrate storage format, not live data.

## Privacy

When `PIXEL_PARTY_BOARD_ROOTS` is unset, the hook records all local Claude Code windows.
Use roots to restrict collection. The hook stores time (`ts`), session id,
event, tool name, agent type, target (`to`), short description (`desc`), event
kind, and tool-use or agent id. Short descriptions come from Agent descriptions,
SendMessage summaries, and codex descriptions (each at most 80 characters;
codex records also have a fixed prefix). **Short descriptions may contain project
names, ticket numbers, and file names.** The hook does not store prompts or
command contents; background command descriptions may be recorded.
Other tools, including ordinary Bash, record heartbeats with only time, session id,
event, tool name (at most 60 characters), and `kind: "hb"`. Heartbeats never store
parameters, commands, paths, or contents, and merge within 30 seconds per window.
The heartbeat merge cache stores only session ids and last-write timestamps.
MCP tool names may reveal service names. Window names are read from transcript
titles into `sessions.json`. Event and session files are private user data and are ignored by Git.

The page makes no automatic external connections. Fonts use a local stack:
DotGothic16 if installed, then PingFang TC, Noto Sans TC, Microsoft JhengHei,
and monospace. User-initiated issue links contact the configured issue tracker.

## Known limitations

- Windows are identified by name; after renaming, old names can remain in added/removed lists.
- Only the two latest event files are retained; rotation occurs above 2 MiB.
- Background codex jobs have no end signal and expire after 30 minutes; detected quota exhaustion removes them.
- The map shows at most eight squads, with a `+N` indicator for the rest.
- Loopback only; other users on the same machine can reach loopback too.
- Concurrent hooks may overwrite `sessions.json`; a window name may appear later.
- A window literally named `main` can never be a squad because the map reserves that id.

## Assets notice

The art was AI-assisted and made for this project, using common 1990s 16-bit
pixel RPG techniques. No claim of originality is made. No existing game assets
were used. Copyright ownership of AI-generated output is unclear. The art assets are
released under the same MIT license as the code (see LICENSE).
Mockups and concept images are excluded. Neutral role identifiers `pioneer`,
`scholar`, `sentinel`, `aide`, and `observer` are retained.

## Verification

Verify with `node --check` and `curl`, not with headless Chrome (it leaves many code-sign clones on macOS)

Run `sh test/smoke.sh` for isolated synthetic-data checks and
`sh test/mutations.sh` for regression sensitivity checks. Tests pick a free port,
use temporary directories and clean up their server processes.
The heartbeat volume test advances a synthetic clock for one hour without sleeping.

## Website preview

Preview the static website without installing dependencies:

```sh
cd site && python3 -m http.server 8080 --bind 127.0.0.1
```

Open `http://127.0.0.1:8080/` or `http://127.0.0.1:8080/zh-TW/`.
Regenerate the sprite lineup with `node tools/make-lineup.mjs` from the repository
root. Existing screenshots are never overwritten unless you pass `--placeholders`;
see [the screenshot guide](docs/SCREENSHOTS.md).

## License

MIT, Copyright (c) 2026 Michael Tsai. See LICENSE. Repository: https://github.com/duedue/pixel-party-board
