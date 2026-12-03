// Pixel Party Board collector: reads Claude Code hook JSON on stdin, appends one safe summary line.
// Never stores prompts/bodies/commands; never fails the tool call.
import { readFileSync, appendFileSync, statSync, renameSync, openSync, readSync, closeSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DATA_DIR, ensureDataDir } from './runtime.mjs';
const ROOTS = (process.env.PIXEL_PARTY_BOARD_ROOTS || '').split(',').filter(Boolean).map(r => {
  if (r === '~' || r.startsWith('~/')) r = homedir() + r.slice(1);
  return path.isAbsolute(r) ? path.resolve(r) : null;
});
const rootsMatch = cwd => !ROOTS.length || ROOTS.some(r => r !== null && (cwd === r || cwd.startsWith(r.endsWith(path.sep) ? r : r + path.sep)));
if (process.argv.includes('--print-data-dir')) { console.log(DATA_DIR); process.exit(0); }
const cut = (s, n) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');

function sessionName(sid, tp) {
  const f = path.join(DATA_DIR, 'sessions.json');
  let map = {};
  try { map = JSON.parse(readFileSync(f, 'utf8')); } catch {}
  if (map[sid]) return;
  if (!tp) return;
  try {
    const fd = openSync(tp, 'r'); const b = Buffer.alloc(8192);
    const n = readSync(fd, b, 0, 8192, 0); closeSync(fd);
    const m = b.toString('utf8', 0, n).match(/"customTitle":"([^"]{1,40})"/) || b.toString('utf8', 0, n).match(/"agentName":"([^"]{1,40})"/);
    if (m) { map[sid] = m[1]; writeFileSync(f, JSON.stringify(map, null, 1), { mode: 0o600 }); chmodSync(f, 0o600); }
  } catch {}
}

// Best-effort merge state: cache failures must never suppress an event.
function mergeHeartbeat(sid, ts) {
  const f = path.join(DATA_DIR, 'hb-last.json');
  try {
    let map = {};
    try { map = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return false; }
    if (!map || typeof map !== 'object' || Array.isArray(map)) return false;
    if (Object.hasOwn(map, sid) && ts - map[sid] < 30000) return true;
    Object.defineProperty(map, sid, { value: ts, enumerable: true, configurable: true, writable: true });
    if (Object.keys(map).length > 200) map = Object.fromEntries(Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 50));
    writeFileSync(f, JSON.stringify(map), { mode: 0o600 }); chmodSync(f, 0o600);
  } catch {}
  return false;
}

try {
  const d = JSON.parse(readFileSync(0, 'utf8'));
  const cwd = d.cwd || '';
  if (!rootsMatch(cwd)) process.exit(0);
  await ensureDataDir();
  const ev = d.hook_event_name || '';
  const tool = d.tool_name || '';
  const ti = d.tool_input || {};
  let desc = '', to = '', kind = '';
  if (tool === 'Agent') desc = cut(ti.description, 80);
  else if (tool === 'SendMessage') { desc = cut(ti.summary, 80); to = cut(String(ti.to ?? ''), 40); }
  else if (tool === 'Bash' && typeof ti.command === 'string' && /codex\s+exec/.test(ti.command)) {
    desc = 'codex:' + cut(ti.description, 80);
    if (ev === 'PostToolUse') {
      // A background launch returns at once: its end is unknown, record nothing.
      if (ti.run_in_background === true) process.exit(0);
      // Only an outcome flag is kept, never the output itself.
      const out = (() => { try { return JSON.stringify(d.tool_response ?? ''); } catch { return ''; } })();
      kind = /hit your usage limit|usage limit reached|insufficient_quota|rate_limit_exceeded/i.test(out) ? 'codex-quota' : 'codex-end';
    }
  }
  else if (tool === 'Bash' && ti.run_in_background === true) {
    if (ev !== 'PreToolUse') process.exit(0);
    desc = cut(ti.description, 80); kind = 'bg';
  } // description only, never the command
  else if (ev === 'PostToolUse') kind = 'hb';
  else if (ev === 'PreToolUse') process.exit(0);
  const ts = Date.now();
  if (kind === 'hb' && mergeHeartbeat(d.session_id, ts)) process.exit(0);
  const rec = kind === 'hb' ? { ts, session_id: d.session_id, event: ev, tool: cut(tool, 60), kind: 'hb' } : { ts, session_id: d.session_id, event: ev, tool, agent_type: d.agent_type || ti.subagent_type || '', to, desc, kind, id: d.tool_use_id || d.agent_id || '' };
  const ef = path.join(DATA_DIR, 'events.jsonl');
  try { if (statSync(ef).size > 2 * 1024 * 1024) renameSync(ef, ef + '.1'); } catch {}
  appendFileSync(ef, JSON.stringify(rec) + '\n', { mode: 0o600 }); chmodSync(ef, 0o600);
  if (ev === 'SessionStart' || !rec.session_id) { /* fallthrough */ }
  if (kind !== 'hb') sessionName(d.session_id, d.transcript_path);
} catch {}
process.exit(0);
