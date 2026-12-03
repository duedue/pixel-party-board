# Website screenshots

The current captures are neutral placeholders, not app screenshots. Replace:

| File | Capture |
| --- | --- |
| `site/assets/shot-map.png` | Main map with the hero, 2–3 squads and a few subagents fighting. |
| `site/assets/shot-squad.png` | A squad detail view showing its members and activity. |
| `site/assets/shot-settings.png` | The settings panel with synthetic names and preferences. |

Use a 1280×800 viewport and save **PNG** files to the exact paths above. The app
uses its own dark palette, so a light OS theme is irrelevant. Keep personal data,
real window titles, project paths, tickets and credentials off screen. Use a
manual browser capture when taking real screenshots. Update each page's alt
text and caption when replacing a placeholder. Keep both translations aligned.

## Synthetic preview data

Run from the repository root with Node 22. This uses the shape of
`config.example.json` and `events.example.jsonl`, with current timestamps and
made-up session names, in a temporary directory inside the repository:

```sh
export PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH"
SHOT_DATA=$(mktemp -d "$PWD/.screenshot-data.XXXXXX")
export PIXEL_PARTY_BOARD_DATA_DIR="$SHOT_DATA"
export PIXEL_PARTY_BOARD_PORT=8766
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const dir = process.env.PIXEL_PARTY_BOARD_DATA_DIR;
const config = JSON.parse(readFileSync('config.example.json', 'utf8'));
config.title = 'Demo Party';
config.hero = { name: 'Demo Hero', session: 'window-a', look: 'leader' };
config.parties.added = ['window-b', 'window-c', 'window-d'];
writeFileSync(`${dir}/config.json`, JSON.stringify(config));
writeFileSync(`${dir}/sessions.json`, JSON.stringify({
  'demo-a': 'window-a', 'demo-b': 'window-b',
  'demo-c': 'window-c', 'demo-d': 'window-d',
}));
const sample = JSON.parse(readFileSync('events.example.jsonl', 'utf8').trim().split('\n')[2]);
const rows = ['demo-a', 'demo-b', 'demo-c', 'demo-d'].flatMap((session_id, i) =>
  ['pioneer', 'scholar', 'observer'].map((agent_type, j) => ({
    ...sample, ts: Date.now() - (i * 3 + j) * 1000,
    session_id, agent_type, desc: 'Synthetic task', id: `demo-${i}-${j}`,
  })));
writeFileSync(`${dir}/events.jsonl`, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
JS
node server.mjs &
SHOT_SERVER=$!
# Open http://127.0.0.1:8766/ manually, then capture the three views.
# Refresh event timestamps by rerunning the Node data block if agents expire.
# When finished:
kill "$SHOT_SERVER"
wait "$SHOT_SERVER" || :
rm -rf "$SHOT_DATA"
unset PIXEL_PARTY_BOARD_DATA_DIR PIXEL_PARTY_BOARD_PORT
```

To regenerate `shot-lineup.png`, run `node tools/make-lineup.mjs`. It uses only
built-in Node modules and the existing sprite data; its PNG output is deterministic.
It writes a screenshot placeholder only when that file is missing, and overwrites
real captures only when you pass `--placeholders`.

## TODO

Retake the three screenshots when a display of at least 1280×980 is available:
the current images still show the old "World …" map tab label (now "Map").
