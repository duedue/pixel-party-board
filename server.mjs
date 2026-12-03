import http from 'node:http';
import { readFile, stat, writeFile, rename, chmod } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DATA_DIR, ensureDataDir, PORT } from './runtime.mjs';
import { JOBS } from './jobs.mjs';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = DATA_DIR;
try { await ensureDataDir(); } catch (e) { console.error('Cannot initialize data directory:', e.message); process.exit(1); }
if (process.argv.includes('--print-data-dir')) { console.log(DATA_DIR); process.exit(0); }
const trunc = (t, n) => (t.length > n ? t.slice(0, n) + '…' : t);
const tail = (txt, n) => txt.split('\n').map(x => x.trim()).filter(Boolean).slice(-n).map(x => trunc(x, 140));

// Optional per-window status file: <name>.md next to the board. Name is sanitized (no path parts).
async function readStatus(name) {
  if (!/^[\w][\w.-]*$/.test(name)) return { err: true };
  const f = path.join(BASE, `${name}.md`);
  try {
    const [txt, st] = await Promise.all([readFile(f, 'utf8'), stat(f)]);
    return { lines: tail(txt, 3), mtimeMs: st.mtimeMs, all: tail(txt, 6) };
  } catch { return { err: true }; }
}
async function readBoard() {
  try {
    const txt = await readFile(path.join(BASE, 'decisions.md'), 'utf8');
    const h = txt.split('\n').filter(l => /^## .*\[open/.test(l));
    return { n: h.length, items: h.slice(-5).reverse().map(l => trunc(l.replace(/^##\s*/, '').replace(/\s*\[open[^\]]*\]?\s*$/, '').trim(), 120)) };
  } catch { return { n: 0, items: [], err: true }; }
}

let roomsCache = { at: 0, rows: [], roomsError: false, running: null };
export function parseMr(out) {
  const rows = [];
  for (const line of out.split('\n')) {
    if (line[0] !== '!') continue;
    const m = line.match(/^!(\d+)\s+(\S+)\s+review=(.*?)\s+pipe=(\S+)\s+merge=(\S+)\s+unresolved=(\d+).*?READY=(yes|no)\s*\|\s*(.*)$/);
    if (m) rows.push({ iid: +m[1], review: m[3], pipe: m[4], merge: m[5], unresolved: +m[6], ready: m[7] === 'yes', title: trunc(m[8], 80) });
  }
  return rows;
}
async function refreshRooms() {
  const { mrCommand: cmd } = await readOperatorCfg();
  if (!cmd) { roomsCache = { at: Date.now(), rows: [], roomsError: false, running: null }; return; }
  if (roomsCache.running) return roomsCache.running;
  roomsCache.at = Date.now(); // throttle retries on failure too
  roomsCache.running = new Promise(resolve => {
    execFile('/bin/sh', ['-c', cmd], { cwd: DATA_DIR, env: Object.fromEntries(['PATH', 'HOME', 'LANG'].filter(k => process.env[k] !== undefined).map(k => [k, process.env[k]])), timeout: 15000, maxBuffer: 1 << 20 }, (err, stdout) => {
      if (err || /^error:/m.test(stdout)) roomsCache.roomsError = true;
      else { roomsCache.rows = parseMr(stdout); roomsCache.roomsError = false; }
      roomsCache.running = null; resolve();
    });
  });
  return roomsCache.running;
}

async function readEvents() {
  let names = {};
  try { names = JSON.parse(await readFile(path.join(DATA_DIR, 'sessions.json'), 'utf8')); } catch {}
  let lines = [];
  for (const f of [path.join(DATA_DIR, 'events.jsonl.1'), path.join(DATA_DIR, 'events.jsonl')]) {
    try { lines = lines.concat((await readFile(f, 'utf8')).split('\n')); } catch {}
  }
  const out = [];
  for (const l of lines) { if (!l) continue; try { const e = JSON.parse(l); e.who = names[e.session_id] || null; out.push(e); } catch {} }
  return out;
}
// Live members per window: Agent Pre without Post/SubagentStop within 2h; codex dispatches within 30 min.
let codexQuota = 0; // ts of the latest codex quota failure still in effect (0 = none)
function liveMembers(events) {
  const now = Date.now(), by = {};
  let quota = 0;
  const bucket = w => (by[w] ||= { running: new Map(), codex: [] });
  for (const e of events) {
    if (e.kind === 'hb') continue;
    const b = bucket(e.who || e.session_id);
    if (e.tool === 'Agent' && e.event === 'PreToolUse') b.running.set(e.id || e.ts, e);
    // Agent PostToolUse is not an end signal: a background Agent returns "launched" right away.
    // A member leaves only on SubagentStop (or after 2 h).
    else if (e.event === 'SubagentStop') { const k = [...b.running].find(([, v]) => !e.agent_type || v.agent_type === e.agent_type); if (k) b.running.delete(k[0]); }
    // codex end / quota failure (foreground runs report through PostToolUse) clears the window's mercenary.
    else if (e.kind === 'codex-end' || e.kind === 'codex-quota') {
      b.codex = [];
      if (e.kind === 'codex-quota') quota = e.ts; else if (quota && e.ts > quota) quota = 0;
    }
    else if (e.tool === 'Bash' && e.event === 'PreToolUse' && e.desc.startsWith('codex:') && now - e.ts < 30 * 60e3) b.codex.push(e);
  }
  // Quota exhausted (within 5 h, no successful run since): no codex mercenary can be fighting.
  const quotaOut = quota && now - quota < 5 * 3600e3;
  codexQuota = quotaOut ? quota : 0;
  const res = {};
  for (const [w, b] of Object.entries(by)) {
    if (quotaOut) b.codex = b.codex.filter(e => e.ts > quota);
    const m = [...b.running.values()].filter(e => now - e.ts < 2 * 3600e3).map(e => ({ kind: 'subagent', type: e.agent_type, desc: e.desc, since: e.ts }))
      // A window runs one codex job at a time: show only its latest dispatch.
      .concat(b.codex.slice(-1).map(e => ({ kind: 'codex', desc: e.desc.slice(6), since: e.ts })));
    res[w] = m;
  }
  return res;
}

// Party state from events: battle > bgwait > active > idle (status-file text is only a no-events fallback).
function partyState(w, evsOf, members, fallbackIdle) {
  const now = Date.now(), last = (arr) => arr.length ? arr[arr.length - 1] : null;
  const subs = members.filter(m => m.kind === 'subagent'), cx = members.filter(m => m.kind === 'codex');
  const deciding = last(subs) || last(cx);
  if (deciding) return { state: 'battle', stateDetail: deciding.desc || deciding.type || '', stateSince: deciding.since };
  // A background wait counts only while it is still the window's latest action
  // (turn-end / session events don't end it; a later tool call or message does).
  const actions = evsOf.filter(e => e.kind !== 'hb' && !/^(Stop|SessionStart|SubagentStop)$/.test(e.event || ''));
  const lastAction = last(actions);
  const bg = lastAction && lastAction.kind === 'bg' && now - lastAction.ts < 45 * 60e3 ? lastAction : null;
  if (bg) return { state: 'bgwait', stateDetail: bg.desc, stateSince: bg.ts };
  const ev = last(evsOf.filter(e => now - e.ts < 10 * 60e3));
  if (ev) return { state: 'active', stateDetail: ev.desc || ev.tool || '', stateSince: ev.ts };
  const activity = evsOf.filter(e => e.kind !== 'hb');
  return { state: 'idle', stateDetail: activity.length ? '' : (fallbackIdle ? 'no-events' : ''), stateSince: last(activity)?.ts || null };
}

let stateCache = { at: 0, json: null };
// ---- board config (config.json): title, hero, parties, jobs. Written only via POST /api/config. ----
const CFG = path.join(DATA_DIR, 'config.json');
const DEF_TITLE = 'Pixel Party Board';
const LOOKS = ['leader', 'captain', 'knight', 'scout', 'mage']; // sprite presets (index.html KINDS)
// hero.session = the user-chosen MAIN window ('' until chosen); squads are discovered from it.
const DEF_CFG = { title: DEF_TITLE, lang: 'en', hero: { name: 'Hero', session: '', look: 'leader' },
  parties: { auto: true, idleHours: 24, added: [], removed: [], alias: {}, gender: {} }, jobs: {} };
const CTL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const validTitle = t => typeof t === 'string' && t.trim().length >= 1 && t.trim().length <= 30 && !CTL.test(t.trim());
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
// Field validators return the normalized value, or undefined when invalid.
const text = n => s => (typeof s === 'string' && s.trim().length >= 1 && s.trim().length <= n && !CTL.test(s.trim()) ? s.trim() : undefined);
const nameS = s => (typeof s === 'string' && s.length <= 40 && s !== '__proto__' && s.trim().length > 0 && !CTL.test(s) ? s : undefined);
const list = a => { if (!Array.isArray(a) || a.length > 64) return; const o = []; for (const s of a) { if (nameS(s) === undefined) return; if (!o.includes(s)) o.push(s); } return o; };
const dict = (vf, key = nameS) => m => { if (!isObj(m) || Object.keys(m).length > 64) return; const o = Object.create(null); for (const [k, v] of Object.entries(m)) { const n = vf(v), nk = key(k); if (nk === undefined || n === undefined) return; o[nk] = n; } return o; };
const LANGS = ['en', 'zh-Hant'];
const FIELDS = {
  lang: s => (LANGS.includes(s) ? s : undefined),
  jobs: dict(j => (JOBS.includes(j) ? j : undefined), k => nameS(k.toLowerCase())),
  hero: { name: text(40), session: s => (s === '' ? '' : nameS(s)), look: s => (LOOKS.includes(s) ? s : undefined) },
  parties: { auto: b => (typeof b === 'boolean' ? b : undefined),
    idleHours: n => (Number.isInteger(n) && n >= 1 && n <= 720 ? n : undefined), added: list, removed: list,
    alias: dict(text(40)), gender: dict(g => (['M', 'F', 'random'].includes(g) ? g : undefined)) },
};
// Validate a (partial) config patch on top of cur. Returns { cfg } or { error }.
function mergeCfg(cur, j) {
  if (!isObj(j)) return { error: 'object expected' };
  const c = structuredClone(cur);
  for (const k of Object.keys(j)) {
    if (k === 'title') { if (!validTitle(j.title)) return { error: 'title must be 1-30 chars, no control chars' }; c.title = j.title.trim(); continue; }
    if (!Object.hasOwn(FIELDS, k)) return { error: 'unknown field ' + k };
    if (typeof FIELDS[k] === 'function') {
      const nv = FIELDS[k](j[k]);
      if (nv === undefined) return { error: k + ' invalid' };
      c[k] = nv; continue;
    }
    if (!isObj(j[k])) return { error: k + ' must be an object' };
    for (const [f, v] of Object.entries(j[k])) {
      if (!Object.hasOwn(FIELDS[k], f)) return { error: 'unknown field ' + k + '.' + f };
      const nv = FIELDS[k][f](v);
      if (nv === undefined) return { error: k + '.' + f + ' invalid' };
      c[k][f] = nv;
    }
  }
  if (c.parties.added.some(n => c.parties.removed.includes(n))) return { error: 'a party cannot be both added and removed' };
  return { cfg: c };
}
// Legacy keys: pinned -> added, hidden -> removed (hidden wins on conflict); include/exclude are ignored.
function migrate(j) {
  const P = isObj(j?.parties) ? j.parties : null;
  if (!P || !('pinned' in P || 'hidden' in P || 'include' in P || 'exclude' in P)) return { j, legacy: false };
  const { pinned, hidden, include, exclude, ...rest } = P;
  const rm = Array.isArray(hidden) ? hidden : [];
  const ad = [...new Set([...(Array.isArray(rest.added) ? rest.added : []), ...(Array.isArray(pinned) ? pinned : [])])].filter(n => !rm.includes(n));
  return { j: { ...j, parties: { ...rest, added: ad, removed: [...new Set([...(Array.isArray(rest.removed) ? rest.removed : []), ...rm])] } }, legacy: true };
}
// Operator values are top-level only and never part of the browser configuration.
const OPERATOR_KEYS = ['mrCommand', 'issueBaseUrl'];
function validateOperator(k, v) {
  if (k === 'mrCommand') return typeof v === 'string' && v.trim() && v.length <= 500 && !CTL.test(v) ? v : undefined;
  if (typeof v !== 'string' || !/^https?:\/\//i.test(v) || CTL.test(v)) return;
  try {
    const u = new URL(v);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || v.slice(v.indexOf('//') + 2).split(/[/?#]/)[0].includes('@')) return;
    return u.href.endsWith('/') ? u.href : u.href + '/';
  } catch {}
}
async function rawConfig() {
  try {
    const j = JSON.parse(await readFile(CFG, 'utf8'));
    if (!isObj(j)) throw new Error('config must be an object');
    return j;
  } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
async function readOperatorCfg() {
  try {
    const j = await rawConfig(), out = {};
    for (const k of OPERATOR_KEYS) { const v = validateOperator(k, j?.[k]); if (v !== undefined) out[k] = v; }
    return out;
  } catch { return {}; }
}
async function readConfig() {
  try {
    const j = await rawConfig();
    if (j) {
      for (const k of OPERATOR_KEYS) delete j[k];
      const r = mergeCfg(DEF_CFG, migrate(j).j); if (r.cfg) return r.cfg;
    }
  } catch {}
  return structuredClone(DEF_CFG);
}
async function writeConfig(c) {
  const old = await rawConfig(); // A malformed existing file must never be overwritten.
  const operators = {};
  for (const k of OPERATOR_KEYS) if (old && Object.hasOwn(old, k)) operators[k] = old[k];
  const tmp = CFG + '.' + process.pid + '.' + Date.now() + '.tmp';
  await writeFile(tmp, JSON.stringify({ ...c, ...operators }, null, 2) + '\n', { mode: 0o600 });
  await chmod(tmp, 0o600); await rename(tmp, CFG);
  stateCache.at = 0; roomsCache.at = 0;
}
try {
  const j = await rawConfig();
  if (j === null) await writeConfig(DEF_CFG);
  else if (migrate(j).legacy) await writeConfig(await readConfig());
} catch (e) { console.warn('Cannot parse existing config; preserving it and using defaults:', e.message); }
const hostOk = h => h === '127.0.0.1:' + PORT || h === 'localhost:' + PORT;
function readBody(req, max = 32768) {
  return new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on('data', c => { n += c.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

// ---- Quest snapshot (quests.json, written externally); re-read when mtime changes ----
const QUESTS = path.join(DATA_DIR, 'quests.json');
let questsCache = { mtime: -1, quests: null, err: false };
const arr = a => (Array.isArray(a) ? a : []);
const normIssue = i => ({ key: trunc(String(i?.key ?? ''), 24), summary: trunc(String(i?.summary ?? ''), 120), status: trunc(String(i?.status ?? ''), 30),
  statusCategory: ['todo', 'indeterminate', 'done'].includes(i?.statusCategory) ? i.statusCategory : 'todo', urgent: i?.urgent === true, accepted: i?.accepted === true });
function normQuests(j) {
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('bad shape');
  return { generatedAt: typeof j.generatedAt === 'string' ? j.generatedAt : null, sprint: j.sprint == null ? null : trunc(String(j.sprint), 30),
    epics: arr(j.epics).map(e => ({ key: trunc(String(e?.key ?? ''), 24), summary: trunc(String(e?.summary ?? ''), 120), issues: arr(e?.issues).map(normIssue) })),
    standalone: arr(j.standalone).map(normIssue) };
}
async function readQuests() {
  try {
    const st = await stat(QUESTS);
    if (st.mtimeMs !== questsCache.mtime) {
      try { questsCache = { mtime: st.mtimeMs, quests: normQuests(JSON.parse(await readFile(QUESTS, 'utf8'))), err: false }; }
      catch { questsCache = { mtime: st.mtimeMs, quests: null, err: true }; }
    }
  } catch { questsCache = { mtime: -1, quests: null, err: false }; }
  return questsCache;
}

const NEW_MS = 10 * 60e3; // a party first seen this recently is announced as "new"
async function buildState(fresh = false) {
  if (!fresh && stateCache.json && Date.now() - stateCache.at < 10000) return stateCache.json;
  if (Date.now() - roomsCache.at >= 60000) await refreshRooms();
  const [cfg, board, allEv, qc, operator] = await Promise.all([readConfig(), readBoard(), readEvents(), readQuests(), readOperatorCfg()]);
  const live = liveMembers(allEv);
  let sess = {};
  try { sess = JSON.parse(await readFile(path.join(DATA_DIR, 'sessions.json'), 'utf8')); } catch {}
  const now = Date.now(), P = cfg.parties, idleMs = P.idleHours * 3600e3;
  let HS = cfg.hero.session, heroImplicit = false;
  if (HS === '') {
    const keys = new Set(allEv.filter(e => now - e.ts <= idleMs).map(e => e.who || e.session_id).filter(Boolean));
    if (keys.size === 1) { HS = [...keys][0]; heroImplicit = true; }
  }
  // Discovery: every named window (sessions.json values + events' who) with its first/last event time.
  const allNames = new Set(Object.values(sess).filter(v => typeof v === 'string'));
  const seen = new Map();
  for (const e of allEv) {
    if (e.kind === 'hb' || !e.who) continue;
    const s = seen.get(e.who);
    if (!s) seen.set(e.who, { first: e.ts, last: e.ts }); else { if (e.ts < s.first) s.first = e.ts; if (e.ts > s.last) s.last = e.ts; }
  }
  for (const n of allNames) if (!seen.has(n)) seen.set(n, { first: null, last: null });
  // Squads = windows linked to the main window by SendMessage (either direction, last link within idleHours) + added - removed - main.
  // Agent/subagent events are members, not squads; a SendMessage target counts only if it is a known window name.
  const links = new Map(), stripRef = t => t.replace(/ \[[^\]]*\]$/, '');
  const link = (n, ts) => { const l = links.get(n); if (!l) links.set(n, { first: ts, last: ts }); else { if (ts < l.first) l.first = ts; if (ts > l.last) l.last = ts; } };
  if (HS) for (const e of allEv) {
    if (e.kind === 'hb' || e.tool !== 'SendMessage' || !e.who || typeof e.to !== 'string') continue;
    const to = stripRef(e.to);
    if (e.who === HS && seen.has(to)) link(to, e.ts); else if (to === HS) link(e.who, e.ts);
  }
  const needMain = !heroImplicit && (!HS || !seen.has(HS));
  // 'main' is reserved as the hero's map id in the UI, so a window literally named "main" is never a party.
  const eligible = n => n !== HS && n !== 'main' && !P.removed.includes(n);
  const autoOn = n => P.auto && links.has(n) && now - links.get(n).last <= idleMs;
  const linked = needMain ? [] : [...links.keys()].filter(n => eligible(n) && !P.added.includes(n) && autoOn(n)).sort((x, y) => links.get(x).first - links.get(y).first || x.localeCompare(y));
  const names = needMain ? [] : [...P.added.filter(eligible), ...linked];
  const parties = await Promise.all(names.map(async n => {
    const st = await readStatus(n), s = seen.get(n) || {}, l = links.get(n), p = { id: n, name: n, display: Object.hasOwn(P.alias, n) ? P.alias[n] : n,
      gender: Object.hasOwn(P.gender, n) ? P.gender[n] : 'random', source: P.added.includes(n) ? 'added' : 'linked', firstLinked: l?.first ?? null, lastLinked: l?.last ?? null,
      firstSeen: s.first ?? null, lastSeen: s.last ?? null, ...st };
    p.members = live[n] || [];
    return Object.assign(p, partyState(n, allEv.filter(e => e.who === n), p.members, !p.err));
  }));
  const candidates = [...new Set([...seen.keys()])].sort();
  const newParties = parties.filter(p => p.firstLinked != null && now - p.firstLinked < NEW_MS).map(p => p.name);
  const json = JSON.stringify({ parties, candidates, needMain, heroImplicit, heroKey: HS, newParties, config: cfg, codex_quota_since: codexQuota || null, main_members: live[HS] || [],
    unnamed_sessions: Object.keys(live).filter(k => !allNames.has(k) && k !== HS), board, quests: qc.quests, questsError: qc.err, roomsEnabled: !!operator.mrCommand, issueBaseUrl: operator.issueBaseUrl || '', rooms: operator.mrCommand ? roomsCache.rows : [], roomsError: roomsCache.roomsError, generatedAt: new Date().toISOString() });
  stateCache = { at: Date.now(), json };
  return json;
}

const LOCALES = { '/locales/en.json': path.join(HERE, 'locales/en.json'), '/locales/zh-Hant.json': path.join(HERE, 'locales/zh-Hant.json') };
const ICONS = { '/icon-32.png': 'image/png', '/icon-512.png': 'image/png', '/sprites.js': 'text/javascript', '/jobs.mjs': 'text/javascript' };

http.createServer(async (req, res) => {
  const url = (req.url || '').split('?')[0];
  const host = req.headers.host, origin = req.headers.origin;
  if (!hostOk(host) || (origin !== undefined && origin !== 'http://' + host)) { res.writeHead(403).end('forbidden'); return; }
  const JH = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (req.method === 'POST' && url === '/api/config') {
    try {
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) { res.writeHead(415).end('json only'); return; }
      let j; try { j = JSON.parse(await readBody(req)); } catch { res.writeHead(400, JH).end('{"error":"bad json"}'); return; }
      const r = mergeCfg(await readConfig(), j);
      if (r.error) { res.writeHead(400, JH).end(JSON.stringify({ error: r.error })); return; }
      await writeConfig(r.cfg);
      res.writeHead(200, JH).end(JSON.stringify(r.cfg));
    } catch { res.writeHead(500).end('error'); }
    return;
  }
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  try {
    if (url === '/') {
      const html = await readFile(path.join(HERE, 'index.html'));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
    } else if (url === '/api/config') {
      res.writeHead(200, JH).end(JSON.stringify(await readConfig()));
    } else if (url === '/api/state' || url === '/api/state?fresh=1') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(await buildState(new URL(req.url, 'http://localhost').searchParams.get('fresh') === '1'));
    } else if (url === '/api/events') {
      const since = +new URL(req.url, 'http://x').searchParams.get('since') || 0;
      const ev = (await readEvents()).filter(e => e.kind !== 'hb' && e.ts > since).slice(-200);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(ev));
    } else if (Object.hasOwn(LOCALES, url)) {
      res.writeHead(200, JH).end(await readFile(LOCALES[url]));
    } else if (Object.hasOwn(ICONS, url)) {
      res.writeHead(200, { 'content-type': ICONS[url], 'cache-control': 'public, max-age=3600' }).end(await readFile(path.join(HERE, url.slice(1))));
    } else res.writeHead(404).end('not found');
  } catch { res.writeHead(500).end('error'); }
}).listen(PORT, '127.0.0.1');
