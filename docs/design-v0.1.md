# v0.1 design: single-window mode, job mapping, English UI + locales

Scope: three items from ROADMAP.md v0.1. Plain Node, no new dependencies. Config
validation stays server-side (`FIELDS`/`mergeCfg`); the page never writes files.

## 1. Single-window mode
- Window key = `e.who || e.session_id` (a named window, else the raw session id).
- Today `needMain` is true until `config.hero.session` is chosen. New rule, evaluated
  in `buildState` only when `hero.session === ''`:
  - Let K = distinct window keys with at least one event within `parties.idleHours`.
  - If |K| = 1 → that key is an **implicit hero**: `HS = key`, `needMain = false`,
    state gets `heroImplicit: true`. If |K| >= 2 or 0 → unchanged (chooser / waiting).
  - If `hero.session` is set but not seen → unchanged (`needMain`).
- Implicit hero is never written to `config.json`. The chooser remains available in
  settings so the user can still pick explicitly; choosing writes `hero.session`.
- Implicit key may be an unnamed session id (no name): display name = `config.hero.name`.
  `main_members = live[HS]`. Squad linking is unchanged (needs named windows), so with
  one window the board shows hero + its subagents and no squads.
- No MR command and no second window are required for a populated map.
- Tests (smoke): one window's events (named and unnamed variants) → `needMain:false`,
  `heroImplicit:true`, `main_members` lists its running subagents; two active windows,
  none chosen → `needMain:true`; explicit `hero.session` wins over implicit; implicit
  hero is not persisted (config.json unchanged).

## 2. Agent type → job mapping
- Jobs (existing sprite classes): `pioneer, art, scholar, sentinel, aide, observer`.
- Built-in defaults (lowercase key → job): `general-purpose→pioneer`, `explore→observer`,
  `plan→scholar`, `claude-code-guide→scholar`, `statusline-setup→aide`, plus the existing
  `pioneer, art, scholar, sentinel, aide, observer` identities. Anything else → default
  job `pioneer` rendered with the generic "adventurer" label. Never an error.
- New config field `jobs`: object, key = agent type (1–40 chars, matched
  case-insensitively, stored lowercase), value = one of the six jobs. At most 64
  entries; validated with the existing `dict` helper plus a job enum; unknown field or
  value → whole POST rejected (same rule as other fields). User entries override
  built-ins. Default `{}`.
- The front end resolves `jobOf(type)` = `config.jobs[lower] ?? BUILTIN[lower] ?? default`;
  the old `CLS`/`spriteId` lookups use it. Labels come from the locale file (item 3).
- Tests: built-in types get expected jobs (via the same table, extracted to `jobs.mjs`
  so the server test can import it); custom mapping overrides; invalid job/oversized
  map rejected with config unchanged; unknown type → default; `__proto__` key rejected.

## 3. English UI + locale files
- New config field `lang`: `'en' | 'zh-Hant'`, default `'en'`; validated by enum.
- Files `locales/en.json` and `locales/zh-Hant.json`: flat `key → string`, `{n}`-style
  placeholders. The server serves `GET /locales/<id>.json` only for ids in the enum
  (path never built from user input). The page loads the file for `config.lang` and
  falls back to `en` per missing key.
- All user-visible strings in `index.html` (about 170) and the state labels in
  `server.mjs` move into the locale files. The server returns state **codes**
  (`battle|bgwait|active|idle`); `stateLabel` is dropped and the page maps
  `state.<code>`. `<html lang>` is set from `lang`. Default hero name becomes `Hero`;
  default title unchanged.
- The Traditional Chinese file keeps today's wording exactly (same strings as now).
- Tests: key sets of both locale files are identical; no CJK characters in
  `index.html`, `server.mjs`, `hook.mjs`, `locales/en.json`; every `t('…')` key used in
  `index.html` exists in `en.json`; `lang` invalid → rejected; locale route returns 200
  for both ids and 404 for anything else (including `../` forms); `/api/state` carries
  no `stateLabel`.
- Compatibility: an existing `config.json` without `lang` becomes English. README's
  "Traditional Chinese only" limitation is replaced by the `lang` field row and a note.

## Checks for every item
Private-identifier grep = 0 over files and history,
`node --check`, `sh test/smoke.sh`, `sh test/mutations.sh`, and a server on port 8766
with synthetic data returning 200 for `/api/state`.
