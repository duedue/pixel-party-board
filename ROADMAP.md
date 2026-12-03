# Roadmap

Pixel Party Board is a local, loopback-only dashboard that turns Claude Code hook
events into an RPG-style party view. This roadmap is a plan, not a promise; versions
ship when their checklists are done.

## v0.1 — required before the first public release

1. **Single-window mode.** One Claude Code window plus its subagents already shows a
   party. The hero is that window, each running subagent is a party member, and no
   second window, `main` window name, or merge-request command is needed.
2. **Built-in agent types map to jobs.** The built-in types `general-purpose`,
   `Explore`, `Plan` and the like map to the existing job classes. Users can map
   their own custom agent types in `config.json`. Unknown types fall back to a default
   job, never to an error.
3. **English interface, Traditional Chinese locale file.** The default UI language is
   English; the current Traditional Chinese strings move to a locale file selectable
   in `config.json`.

## v0.2 — easier install

- Package the hook as a Claude Code plugin so installing it does not mean hand-editing
  `settings.json`.
- Keep the manual `hooks.example.json` path documented as a fallback.

## v0.3 — wider integrations

- GitHub pull requests and issues as quests and boss rooms; GitLab merge requests.
- Cross-platform support (Windows paths and shells; start/stop without POSIX `sh`).
- Port configurable from `config.json`, not only from the environment.
- A list of external agent commands (for example other CLI agents) shown as party
  members, replacing the single hard-coded kind.
- The status file becomes optional: the board works from hook events alone.

## Non-goals

- No remote or multi-user hosting; the server stays on 127.0.0.1.
- No telemetry and no external network requests from the page.
