import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, statSync, realpathSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { BUILTIN, JOBS, jobOf } from '../jobs.mjs';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = process.argv[2], data = path.join(T, 'data'); mkdirSync(data);
let server, checks = 0, failures = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function check(name, fn) {
  checks++;
  try { await fn(); console.log(`PASS ${checks}: ${name}`); }
  catch (e) { failures++; console.error(`FAIL ${checks}: ${name}: ${e.message}`); }
}
const env = { ...process.env, PIXEL_PARTY_BOARD_DATA_DIR: data };
delete env.PIXEL_PARTY_BOARD_ROOTS;
const probe = net.createServer(); await new Promise(r => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port; await new Promise(r => probe.close(r)); env.PIXEL_PARTY_BOARD_PORT = String(port);
const base = `http://127.0.0.1:${port}`;
function request(route, body, headers = []) {
  const args = ['--path-as-is', '-sS', '--max-time', '20', '-w', '\n%{http_code}', base + route];
  if (body !== undefined) args.push('-H', 'Content-Type: application/json', '-d', JSON.stringify(body));
  for (const h of headers) args.push('-H', h);
  const r = spawnSync('curl', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  const i = r.stdout.lastIndexOf('\n'); return { code: +r.stdout.slice(i + 1), text: r.stdout.slice(0, i) };
}
const state = () => JSON.parse(request('/api/state?fresh=1').text);
const cfgFile = path.join(data, 'config.json');
const config = extra => ({ title: 'Synthetic Board', hero: { name: 'Test Hero', session: 'window-a', look: 'mage' }, parties: { added: ['window-b'] }, ...extra });
function putConfig(j) { writeFileSync(cfgFile, JSON.stringify(j)); }
async function stop() {
  if (server && server.exitCode === null) { server.kill(); await new Promise(r => server.once('exit', r)); }
  server = null;
}
async function start(dir = ROOT, customEnv = env) {
  await stop(); server = spawn(process.execPath, [path.join(dir, 'server.mjs')], { env: customEnv, stdio: 'ignore' });
  writeFileSync(path.join(T, 'server.pid'), String(server.pid));
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw new Error('server exited before listening');
    try { if (request('/api/config').code === 200) return; } catch {}
    await sleep(30);
  }
  throw new Error('server did not become ready');
}
function runHook(input, extra = {}, dir = ROOT) {
  const stdin = typeof input === 'string' ? input : JSON.stringify(input);
  return spawnSync(process.execPath, [path.join(dir, 'hook.mjs')], { input: stdin, encoding: 'utf8', env: { ...env, ...extra } });
}
const sid = '00000000-0000-0000-0000-000000000000';
const event = { cwd: '/projects/demo', session_id: sid, hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { description: 'Synthetic task', subagent_type: 'pioneer' } };
try {
  const siteRoot = path.join(ROOT, 'site');
  const pages = ['index.html', 'zh-TW/index.html'].map(file => ({
    file, html: readFileSync(path.join(siteRoot, file), 'utf8'),
  }));
  function attributes(tag) {
    return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
      .map(m => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4]]));
  }
  const ids = html => [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]);
  function localFile(file, ref) {
    const url = new URL(ref, 'https://site.invalid/' + file);
    assert.equal(url.origin, 'https://site.invalid', ref);
    const resolved = path.resolve(siteRoot, '.' + decodeURIComponent(url.pathname));
    assert(resolved === siteRoot || resolved.startsWith(siteRoot + path.sep), ref);
    const target = statSync(resolved).isDirectory() ? path.join(resolved, 'index.html') : resolved;
    assert(statSync(target).isFile(), ref);
    assert(realpathSync(target).startsWith(realpathSync(siteRoot) + path.sep), ref);
    if (url.hash) assert(ids(readFileSync(target, 'utf8')).includes(decodeURIComponent(url.hash.slice(1))), ref);
    return path.relative(siteRoot, target);
  }
  for (const { file, html } of pages) {
    await check(`static site ${file} has no scripts or external resources and all links resolve`, () => {
      assert.doesNotMatch(html, /<script\b/i);
      for (const match of html.matchAll(/<[a-z][^>]*>/gi)) {
        const tag = match[0], a = attributes(tag);
        assert(!Object.keys(a).some(k => /^on/i.test(k)), 'inline event handler');
        for (const key of ['href', 'src']) {
          if (!(key in a)) continue;
          const ref = a[key], external = /^(?:[a-z][\w+.-]*:|\/\/)/i.test(ref);
          const allowed = /^<a\b/i.test(tag) || (/^<link\b/i.test(tag) && /^(canonical|alternate)$/.test(a.rel));
          if (external) { assert(allowed && /^https?:\/\//.test(ref), ref); continue; }
          localFile(file, ref);
        }
        assert(!('srcset' in a) && !('style' in a), 'resource-bearing attribute needs validation');
        if (/^<img\b/i.test(tag)) assert('alt' in a && a.alt.trim(), 'missing image alt');
      }
      assert.match(html, /class="skip" href="#main"/);
      assert.match(html, /rel="canonical"/); assert.match(html, /hreflang="en"/);
      assert.match(html, /hreflang="zh-TW"/); assert.match(html, /property="og:image"/);
    });
  }
  await check('site locales have identical images and section ids, with local-only CSS', () => {
    const images = ({ file, html }) => [...html.matchAll(/<img\b[^>]*>/gi)]
      .map(m => localFile(file, attributes(m[0]).src)).sort();
    const sections = ({ html }) => [...html.matchAll(/<section\b[^>]*>/gi)].map(m => attributes(m[0]).id).sort();
    assert.deepEqual(images(pages[0]), images(pages[1]));
    assert.deepEqual(sections(pages[0]), sections(pages[1]));
    assert.deepEqual(sections(pages[0]), ['features', 'hero', 'how', 'license', 'privacy', 'quickstart', 'roadmap', 'screenshots']);
    const css = readFileSync(path.join(siteRoot, 'assets/site.css'), 'utf8');
    assert.doesNotMatch(css, /@import|url\s*\(/i);
    assert.match(css, /prefers-color-scheme/); assert.match(css, /image-rendering: pixelated/);
  });
  await check('README carries the exact project icon, website line and overview', () => {
    const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert(readme.startsWith('# Pixel Party Board\n<img src="docs/images/pixel-party-board-icon.png" alt="Pixel Party Board icon" width="72" align="right">\n'));
    assert(readme.includes('**Website: <https://duedue.github.io/pixel-party-board/>** ([繁體中文](https://duedue.github.io/pixel-party-board/zh-TW/)) · [Roadmap](ROADMAP.md)'));
    assert(readme.includes('## Features') && readme.includes('## Architecture overview') && readme.includes('## Website preview'));
  });
  await check('Pages workflow has only main site-path pushes and manual dispatch', () => {
    const workflow = readFileSync(path.join(ROOT, '.github/workflows/pages.yml'), 'utf8');
    const triggers = workflow.split('on:\n')[1].split('\npermissions:')[0].trim();
    assert.equal(triggers, 'push:\n    branches: [main]\n    paths: ["site/**", ".github/workflows/pages.yml"]\n  workflow_dispatch:');
    assert.deepEqual([...workflow.matchAll(/uses: (\S+)/g)].map(m => m[1]),
      ['actions/checkout@v7', 'actions/configure-pages@v6', 'actions/upload-pages-artifact@v5', 'actions/deploy-pages@v5']);
    assert.match(workflow, /path: site\n/);
  });
  await check('asset generator runs without dependencies and produces deterministic PNGs', () => {
    const generated = path.join(T, 'generated');
    mkdirSync(path.join(generated, 'tools'), { recursive: true });
    copyFileSync(path.join(ROOT, 'tools/make-lineup.mjs'), path.join(generated, 'tools/make-lineup.mjs'));
    copyFileSync(path.join(ROOT, 'sprites.js'), path.join(generated, 'sprites.js'));
    const script = path.join(generated, 'tools/make-lineup.mjs');
    assert.equal(spawnSync(process.execPath, ['--check', script]).status, 0);
    const run = () => { const r = spawnSync(process.execPath, [script], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
    run();
    const signature = Buffer.from('89504e470d0a1a0a', 'hex');
    const names = ['lineup', 'map', 'squad', 'settings'];
    const first = names.map(name => readFileSync(path.join(generated, `site/assets/shot-${name}.png`)));
    run();
    names.forEach((name, i) => {
      const png = readFileSync(path.join(generated, `site/assets/shot-${name}.png`));
      assert.deepEqual(png, first[i]); assert.deepEqual(png.subarray(0, 8), signature);
      assert.equal(png.readUInt32BE(16), 1280); assert.equal(png.readUInt32BE(20), i === 0 ? 400 : 800);
      const shipped = readFileSync(path.join(siteRoot, `assets/shot-${name}.png`));
      assert.deepEqual(shipped.subarray(0, 8), signature);
      assert.equal(shipped.readUInt32BE(16), 1280); assert.equal(shipped.readUInt32BE(20), i === 0 ? 400 : 800);
    });
    for (const [file, size] of [['docs/images/pixel-party-board-icon.png', 256], ['site/assets/favicon.png', 32], ['site/assets/apple-touch-icon.png', 180], ['site/assets/icon-512.png', 512]]) {
      const png = readFileSync(path.join(ROOT, file)); assert.deepEqual(png.subarray(0, 8), signature);
      assert.equal(png.readUInt32BE(16), size); assert.equal(png.readUInt32BE(20), size);
    }
  });
  const eventsFile = path.join(data, 'events.jsonl');
  const putEvents = events => writeFileSync(eventsFile, events.map(e => JSON.stringify(e)).join('\n') + '\n');
  const agentEvent = (session_id, extra = {}) => ({ ts: Date.now() - 1000, session_id, event: 'PreToolUse', tool: 'Agent', agent_type: 'pioneer', desc: 'Single-window task', ...extra });
  for (const named of [true, false]) {
    writeFileSync(path.join(data, 'sessions.json'), JSON.stringify(named ? { [sid]: 'window-a', synthetic: 'window-b' } : {}));
    putConfig(config({ hero: { name: 'Test Hero', session: '', look: 'mage' }, parties: { idleHours: 1 } }));
    const before = readFileSync(cfgFile, 'utf8');
    putEvents([agentEvent(sid), agentEvent('stale-window', { ts: Date.now() - 2 * 3600e3 })]);
    await start();
    await check(`one ${named ? 'named' : 'unnamed'} active window is the implicit hero with running subagents`, () => {
      const s = state(); assert.equal(s.needMain, false); assert.equal(s.heroImplicit, true);
      assert.equal(s.heroKey, named ? 'window-a' : sid); assert.equal(s.config.hero.session, '');
      assert.deepEqual(s.main_members.map(m => [m.kind, m.type, m.desc]), [['subagent', 'pioneer', 'Single-window task']]);
      assert.deepEqual(s.parties, []);
    });
    await check(`implicit ${named ? 'named' : 'unnamed'} hero never persists config`, () => {
      state(); assert.equal(readFileSync(cfgFile, 'utf8'), before);
    });
  }
  await check('implicit unnamed hero maps events and uses the configured display name', () => {
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const helpers = html.slice(html.indexOf('const cfgOf='), html.indexOf('function toLoc('));
    const s = state();
    const ctx = vm.createContext({ S: s, HL: 'main', partyOf: () => null, PORD: [] });
    assert.equal(vm.runInContext(helpers + `; locOf(${JSON.stringify(sid)})`, ctx), 'main');
    assert.equal(vm.runInContext(`whoName(${JSON.stringify(sid)})`, ctx), s.config.hero.name);
    assert.equal(vm.runInContext("locOf('stale-window')", ctx), null);
    assert(html.includes('locOf(e.who||e.session_id)')); assert(html.includes('whoName(e.who||e.session_id)'));
  });
  putEvents([agentEvent(sid), agentEvent('second-window')]);
  await check('two active windows without an explicit hero need a main window', () => {
    const s = state(); assert.equal(s.needMain, true); assert.equal(s.heroImplicit, false); assert.deepEqual(s.main_members, []);
  });
  writeFileSync(path.join(data, 'sessions.json'), JSON.stringify({ [sid]: 'window-a', synthetic: 'window-b' }));
  putConfig(config()); await start();
  await check('explicit hero wins with two active windows', () => {
    const s = state(); assert.equal(s.needMain, false); assert.equal(s.heroImplicit, false); assert.equal(s.heroKey, 'window-a');
    assert.equal(s.main_members.length, 1);
  });
  putEvents([agentEvent('second-window')]);
  await check('explicit hero wins over a different single active window', () => {
    const s = state(); assert.equal(s.needMain, false); assert.equal(s.heroImplicit, false); assert.deepEqual(s.main_members, []);
  });
  putConfig(config({ hero: { session: 'unseen-window' } })); await start();
  await check('explicit but unseen hero still needs a main window', () => {
    const s = state(); assert.equal(s.needMain, true); assert.equal(s.heroImplicit, false); assert.deepEqual(s.main_members, []);
  });
  putConfig(config({ hero: { session: '' }, parties: { idleHours: 1 } })); await start();
  for (const events of [[], [agentEvent(sid, { ts: Date.now() - 2 * 3600e3 })]]) {
    putEvents(events);
    await check('zero active window keys still need a main window', () => {
      const s = state(); assert.equal(s.needMain, true); assert.equal(s.heroImplicit, false); assert.deepEqual(s.main_members, []);
    });
  }
  const now = Date.now();
  writeFileSync(path.join(data, 'sessions.json'), JSON.stringify({ [sid]: 'window-a', synthetic: 'window-b' }));
  writeFileSync(path.join(data, 'events.jsonl'), JSON.stringify({ ts: now, session_id: sid, event: 'PreToolUse', tool: 'SendMessage', to: 'window-b', desc: 'Example link' }) + '\n');
  copyFileSync(path.join(ROOT, 'quests.example.json'), path.join(data, 'quests.json'));
  putConfig(config()); await start();
  await check('GET / returns 200', () => assert.equal(request('/').code, 200));
  const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const en = JSON.parse(readFileSync(path.join(ROOT, 'locales/en.json'), 'utf8'));
  const zh = JSON.parse(readFileSync(path.join(ROOT, 'locales/zh-Hant.json'), 'utf8'));
  const translator = html.slice(html.indexOf('function t('), html.indexOf('document.documentElement.lang='));
  await check('locale files have identical flat string key sets and matching placeholders', () => {
    assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
    for (const key of Object.keys(en)) {
      assert.equal(typeof en[key], 'string'); assert.equal(typeof zh[key], 'string');
      const params = str => [...str.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
      assert.deepEqual(params(en[key]), params(zh[key]), key);
    }
  });
  await check('UI, server, hook, jobs, runtime and English locale have no CJK', () => {
    for (const file of ['index.html', 'server.mjs', 'hook.mjs', 'jobs.mjs', 'runtime.mjs', 'locales/en.json']) {
      assert.doesNotMatch(readFileSync(path.join(ROOT, file), 'utf8'), /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u, file);
    }
  });
  await check('all literal translation calls, markup keys and state codes exist in English', () => {
    const keys = [...html.matchAll(/\bt\('([^']+)'\s*[,)]/g), ...html.matchAll(/data-i18n(?:-[\w-]+)?="([^"]+)"/g)].map(m => m[1]);
    keys.push(...['battle', 'bgwait', 'active', 'idle'].map(code => 'state.' + code));
    assert(keys.length > 100);
    for (const key of keys) assert(Object.hasOwn(en, key), key);
  });
  await check('translator interpolates parameters, falls back per key and preserves Chinese wording', () => {
    const ctx = vm.createContext({ EN: en, STRINGS: { ...zh } });
    const t = vm.runInContext(translator + '; t', ctx);
    assert.equal(t('event.spawn', { who: 'A', job: zh['job.pioneer'], detail: '' }), 'A 派出 劍士');
    assert.equal(t('quest.progress', { done: 2, total: 3 }), '完成 2／共 3');
    delete ctx.STRINGS['save.done']; assert.equal(t('save.done'), en['save.done']);
    assert.equal(t('party.count', { n: 5 }), '5 支小隊');
    assert.equal(t('party.count'), '{n} 支小隊');
  });
  await check('locale routes serve exactly the two files and reject unknown or traversal paths', () => {
    for (const id of ['en', 'zh-Hant']) {
      const r = request('/locales/' + id + '.json'); assert.equal(r.code, 200);
      assert.deepEqual(JSON.parse(r.text), id === 'en' ? en : zh);
    }
    for (const route of ['/locales/fr.json', '/locales/EN.json', '/locales/en', '/locales/zh.json',
      '/locales/__proto__.json', '/locales/../en.json', '/locales/../locales/en.json',
      '/locales/%2e%2e/en.json', '/locales/en/../en.json', '/locales/%2e%2e%2fen.json',
      '/locales/..\\en.json', '/locales/en.json/extra']) assert.equal(request(route).code, 404, route);
  });
  await check('existing config without lang defaults to English and missing hero name defaults to Hero', () => {
    assert.equal(JSON.parse(request('/api/config').text).lang, 'en'); assert.equal(state().config.lang, 'en');
    const before = readFileSync(cfgFile, 'utf8');
    putConfig({}); assert.equal(state().config.hero.name, 'Hero');
    writeFileSync(cfgFile, before);
  });
  await check('both language enum values persist and appear in config and state', () => {
    for (const lang of ['zh-Hant', 'en']) {
      assert.equal(request('/api/config', { lang }).code, 200);
      assert.equal(JSON.parse(readFileSync(cfgFile)).lang, lang);
      assert.equal(JSON.parse(request('/api/config').text).lang, lang); assert.equal(state().config.lang, lang);
    }
    assert(html.includes('document.documentElement.lang=LANG'));
    assert(html.includes("const EN=await loadLocale('en')"));
    assert(html.includes("await loadLocale(LANG)"));
  });
  await check('invalid lang rejects the entire POST and leaves config unchanged', () => {
    const before = readFileSync(cfgFile, 'utf8');
    for (const lang of ['fr', 'zh', 'EN', '', null, 1, {}, ['en']]) {
      assert.equal(request('/api/config', { title: 'Must not save', lang }).code, 400);
      assert.equal(readFileSync(cfgFile, 'utf8'), before);
    }
  });
  await check('state includes only state codes and never stateLabel', () => {
    const s = state(); assert(s.parties.length);
    for (const p of s.parties) assert(['battle', 'bgwait', 'active', 'idle'].includes(p.state));
    const visit = value => {
      if (!value || typeof value !== 'object') return;
      assert(!Object.hasOwn(value, 'stateLabel'));
      Object.values(value).forEach(visit);
    };
    visit(s);
  });

  await check('state JSON contains parties, quests and rooms with fresh synthetic events', () => {
    assert.equal(request('/api/state').code, 200); const s = state();
    assert(Array.isArray(s.parties)); assert(s.quests.epics.length); assert(Array.isArray(s.rooms));
    assert.equal(s.parties[0].name, 'window-b');
  });
  const marker = path.join(data, 'marker');
  await check('unset MR command disables rooms and creates no marker', () => {
    const s = state(); assert.equal(s.roomsEnabled, false); assert.deepEqual(s.rooms, []); assert(!existsSync(marker));
  });
  await check('disabled rooms hide the entire panel in UI', () => {
    assert.match(readFileSync(path.join(ROOT, 'index.html'), 'utf8'), /closest\('section'\)\.hidden=S&&S\.roomsEnabled===false/);
  });
  await check('Host outside loopback is rejected', () => assert.equal(request('/', undefined, [`Host: evil.example:${port}`]).code, 403));
  await check('Host using a different port is rejected', () => assert.equal(request('/', undefined, [`Host: 127.0.0.1:${port === 65535 ? 1 : port + 1}`]).code, 403));
  await check('foreign Origin POST is rejected', () => assert.equal(request('/api/config', { title: 'Unsafe' }, ['Origin: http://evil']).code, 403));
  for (const payload of [{ mrCommand: 'x' }, { mrCommand: {} }, { issueBaseUrl: 'https://example.invalid' }, { issueBaseUrl: {} }, { unknown: {} }]) {
    await check(`POST rejects ${JSON.stringify(payload)}`, () => assert.equal(request('/api/config', payload).code, 400));
  }
  await check('built-in agent types and identities resolve case-insensitively through the shared table', () => {
    assert.deepEqual(BUILTIN, {
      'general-purpose': 'pioneer', explore: 'observer', plan: 'scholar',
      'claude-code-guide': 'scholar', 'statusline-setup': 'aide',
      pioneer: 'pioneer', art: 'art', scholar: 'scholar', sentinel: 'sentinel', aide: 'aide', observer: 'observer',
    });
    for (const [type, job] of Object.entries(BUILTIN)) {
      assert.equal(jobOf(type), job); assert.equal(jobOf(type.toUpperCase()), job);
    }
    for (const type of ['unknown-agent', '', null, '__proto__', 'constructor', 'toString']) assert.equal(jobOf(type), 'pioneer');
  });
  await check('page imports the shared module served as JavaScript and config defaults to empty jobs', () => {
    const r = request('/jobs.mjs'); assert.equal(r.code, 200);
    assert.equal(r.text, readFileSync(path.join(ROOT, 'jobs.mjs'), 'utf8'));
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /<script type="module">\s*import \{ BUILTIN, jobOf \} from '\/jobs.mjs';/);
    assert.deepEqual(JSON.parse(request('/api/config').text).jobs, {}); assert.deepEqual(state().config.jobs, {});
  });
  await check('custom jobs override built-ins, normalize keys, persist and appear in both GET APIs', () => {
    const jobs = { explore: 'art', custom: 'sentinel', pioneer: 'observer' };
    assert.equal(request('/api/config', { jobs: { ExPlOrE: 'art', CUSTOM: 'sentinel', Pioneer: 'observer' } }).code, 200);
    assert.deepEqual(JSON.parse(readFileSync(cfgFile)).jobs, jobs);
    for (const exposed of [JSON.parse(request('/api/config').text).jobs, state().config.jobs]) {
      assert.deepEqual(exposed, jobs);
      for (const [type, job] of Object.entries(jobs)) assert.equal(jobOf(type.toUpperCase(), exposed), job);
      assert.equal(jobOf('plan', exposed), 'scholar'); assert.equal(jobOf('unknown-agent', exposed), 'pioneer');
    }
  });
  await check('page labels and sprites use jobs, including explore as observer and unknown as adventurer', () => {
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const labels = html.slice(html.indexOf('const CLS='), html.indexOf('/* ===== sprites:'));
    const sprites = html.split('\n').find(l => l.startsWith('const spriteId='));
    let jobs = {};
    const en = JSON.parse(readFileSync(path.join(ROOT, 'locales/en.json')));
    const ctx = vm.createContext({ BUILTIN, jobOf, t: key => en[key], cfgOf: () => ({ jobs }) });
    vm.runInContext(labels + sprites, ctx);
    const names = Object.fromEntries(JOBS.map(job => [job, en['job.' + job]]));
    for (const [type, job] of Object.entries(BUILTIN)) {
      ctx.type = type.toUpperCase(); assert.equal(vm.runInContext('spriteId(null,type)', ctx), job);
      assert.equal(vm.runInContext('clsOf(type)[0]', ctx), names[job]);
    }
    for (const type of ['unknown-agent', '__proto__', 'constructor', 'toString', '']) {
      ctx.type = type; assert.equal(vm.runInContext('spriteId(null,type)', ctx), 'pioneer');
      assert.equal(vm.runInContext('clsOf(type)[0]', ctx), en['job.adventurer']);
    }
    jobs = state().config.jobs;
    for (const [type, job] of Object.entries(jobs)) {
      ctx.type = type; assert.equal(vm.runInContext('spriteId(null,type)', ctx), job);
      assert.equal(vm.runInContext('clsOf(type)[0]', ctx), names[job]);
    }
    assert.equal(vm.runInContext("spriteId('heroM',null)", ctx), 'braveM');
  });
  const invalidJobs = [
    { explore: 'wizard' }, { explore: 'Observer' }, { explore: null }, { explore: {} },
    Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`agent-${i}`, 'pioneer'])),
    { '': 'pioneer' }, { ' ': 'pioneer' }, { ['x'.repeat(41)]: 'pioneer' }, { ['bad\nkey']: 'pioneer' },
    JSON.parse('{"__proto__":"observer"}'), { __PROTO__: 'observer' }, [], null, 'observer',
  ];
  for (const jobs of invalidJobs) {
    await check(`invalid jobs rejected atomically: ${JSON.stringify(jobs)}`, () => {
      const before = readFileSync(cfgFile, 'utf8'), exposed = request('/api/config').text;
      assert.equal(request('/api/config', { title: 'Must not save', jobs }).code, 400);
      assert.equal(readFileSync(cfgFile, 'utf8'), before); assert.equal(request('/api/config').text, exposed);
      assert.deepEqual(state().config.jobs, JSON.parse(exposed).jobs);
    });
  }
  await check('jobs accepts all six values and 64 entries with 1-40 character keys; empty map clears overrides', () => {
    const jobs = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [i === 0 ? 'x' : i === 1 ? 'x'.repeat(40) : `agent-${i}`, JOBS[i % JOBS.length]]));
    assert.equal(request('/api/config', { jobs }).code, 200);
    assert.deepEqual(JSON.parse(request('/api/config').text).jobs, jobs);
    assert.equal(request('/api/config', { title: 'Keeps jobs' }).code, 200);
    assert.deepEqual(state().config.jobs, jobs);
    assert.equal(request('/api/config', { jobs: {} }).code, 200); assert.deepEqual(state().config.jobs, {});
  });
  const cmd = "printf marker > marker; printf '%s\\n' '!1 abc123 review=approved pipe=passed merge=clean unresolved=0 READY=yes | Example change'";
  putConfig(config({ mrCommand: cmd, issueBaseUrl: 'https://example.invalid/issues' })); await start();
  await check('valid command executes only when enabled and parses MR output', () => {
    const s = state(); assert(existsSync(marker)); assert.equal(s.roomsEnabled, true); assert.equal(s.rooms[0].review, 'approved'); assert.equal(s.rooms[0].ready, true);
  });
  await check('operator fields preserve normal title, hero and parties', () => {
    const s = state(); assert.equal(s.config.title, 'Synthetic Board'); assert.equal(s.config.hero.look, 'mage'); assert.equal(s.parties[0].name, 'window-b');
  });
  await check('server normalizes issue base URL', () => assert.equal(state().issueBaseUrl, 'https://example.invalid/issues/'));
  await check('GET APIs never expose command; config omits both operator fields', () => {
    for (const route of ['/api/state', '/api/config']) { const r = request(route); assert(!r.text.includes('mrCommand')); assert(!r.text.includes(cmd)); }
    assert(!request('/api/config').text.includes('issueBaseUrl'));
  });
  await check('POST title preserves raw operator values', () => {
    assert.equal(request('/api/config', { title: 'Updated' }).code, 200);
    const j = JSON.parse(readFileSync(cfgFile)); assert.equal(j.mrCommand, cmd); assert.equal(j.issueBaseUrl, 'https://example.invalid/issues'); assert.equal(state().config.title, 'Updated');
  });
  for (const value of ['javascript:alert(1)', 'data:text/plain,example', 'https://user:pass@example.invalid', 'https://user@example.invalid']) {
    putConfig(config({ mrCommand: cmd, issueBaseUrl: value })); await start();
    await check(`unsafe issue URL is omitted and preserved through save: ${value}`, () => {
      assert.equal(state().issueBaseUrl, ''); assert(!request('/api/state').text.includes(value)); assert(!request('/api/config').text.includes(value));
      assert.equal(request('/api/config', { title: 'Safe' }).code, 200); assert.equal(JSON.parse(readFileSync(cfgFile)).issueBaseUrl, value);
      assert(!request('/api/state').text.includes('mrCommand'));
    });
  }
  for (const value of ['echo bad\necho bad', 'x'.repeat(501), 42]) {
    putConfig(config({ mrCommand: value })); await start();
    await check('invalid command is ignored independently', () => { const s = state(); assert.equal(s.roomsEnabled, false); assert.equal(s.config.title, 'Synthetic Board'); });
  }
  putConfig(config({ mrCommand: 'exit 1' })); await start();
  await check('MR command failure reports roomsError', () => assert.equal(state().roomsError, true));
  const broken = '{ "mrCommand": "keep this", INVALID\n'; writeFileSync(cfgFile, broken); await start();
  await check('broken config survives startup byte for byte and defaults remain available', () => {
    assert.equal(readFileSync(cfgFile, 'utf8'), broken); assert.equal(state().config.title, 'Pixel Party Board');
  });
  await check('broken config POST returns 500 without rewriting', () => {
    assert.equal(request('/api/config', { title: 'Cannot save' }).code, 500); assert.equal(readFileSync(cfgFile, 'utf8'), broken);
  });
  const hookData = path.join(T, 'hook-data'); mkdirSync(hookData);
  const he = { PIXEL_PARTY_BOARD_DATA_DIR: hookData, PIXEL_PARTY_BOARD_ROOTS: '/projects' };
  await check('hook records synthetic stdin in configured data directory', () => {
    assert.equal(runHook(event, he).status, 0); const j = JSON.parse(readFileSync(path.join(hookData, 'events.jsonl'), 'utf8')); assert.equal(j.desc, 'Synthetic task'); assert.equal(j.session_id, sid);
  });
  await check('hook ignores empty and non-JSON stdin without output or data writes', () => {
    for (const [label, stdin] of [['empty', ''], ['non-JSON', '{not json']]) {
      const malformedData = path.join(T, `malformed-${label}`);
      const r = runHook(stdin, { ...he, PIXEL_PARTY_BOARD_DATA_DIR: malformedData });
      assert.equal(r.status, 0, `${label}: ${r.stderr}`);
      assert.equal(r.stdout, '', label);
      assert.equal(r.stderr, '', label);
      assert.equal(existsSync(malformedData), false, `${label}: data directory created`);
    }
  });
  await check('roots reject unrelated and prefix-collision paths', () => {
    const f = path.join(hookData, 'events.jsonl'), before = readFileSync(f, 'utf8');
    runHook({ ...event, cwd: '/elsewhere' }, he); runHook({ ...event, cwd: '/projects-other' }, he); assert.equal(readFileSync(f, 'utf8'), before);
  });
  await check('roots allow exact root, descendants, comma list and home expansion', () => {
    const f = path.join(hookData, 'events.jsonl'), n = readFileSync(f, 'utf8').trim().split('\n').length;
    runHook({ ...event, cwd: '/projects' }, he); runHook({ ...event, cwd: process.env.HOME + '/demo' }, { ...he, PIXEL_PARTY_BOARD_ROOTS: '/other,~' });
    assert.equal(readFileSync(f, 'utf8').trim().split('\n').length, n + 2);
  });
  await check('unset roots record any window and descriptions omit command contents', () => {
    runHook({ ...event, cwd: '/anywhere', tool_name: 'Bash', tool_input: { command: 'codex exec PRIVATE_PAYLOAD', description: 'd'.repeat(100) } }, { PIXEL_PARTY_BOARD_DATA_DIR: hookData });
    const lines = readFileSync(path.join(hookData, 'events.jsonl'), 'utf8').trim().split('\n'); const j = JSON.parse(lines.at(-1));
    assert.equal(j.desc.length, 86); assert(!lines.at(-1).includes('PRIVATE_PAYLOAD'));
  });
  await check('hook session title and data permissions', () => {
    const transcript = path.join(T, 'transcript'); writeFileSync(transcript, '{"customTitle":"window-a"}');
    runHook({ ...event, transcript_path: transcript }, he);
    assert.equal(JSON.parse(readFileSync(path.join(hookData, 'sessions.json')))[sid], 'window-a');
    assert.equal(statSync(hookData).mode & 0o777, 0o700);
    for (const f of ['events.jsonl', 'sessions.json']) assert.equal(statSync(path.join(hookData, f)).mode & 0o777, 0o600);
    assert.equal(statSync(cfgFile).mode & 0o777, 0o600);
  });
  const isolated = path.join(T, 'program'); mkdirSync(isolated);
  for (const f of ['server.mjs', 'hook.mjs', 'runtime.mjs', 'jobs.mjs', 'index.html']) copyFileSync(path.join(ROOT, f), path.join(isolated, f));
  const cleanEnv = { ...env }; delete cleanEnv.PIXEL_PARTY_BOARD_DATA_DIR; delete cleanEnv.PIXEL_PARTY_BOARD_ROOTS;
  await check('hook and server resolve same default path with no board environment', async () => {
    const noEnv = { PATH: process.env.PATH };
    const paths = ['server.mjs', 'hook.mjs'].map(f => spawnSync(process.execPath, [path.join(isolated, f), '--print-data-dir'], { env: noEnv, encoding: 'utf8' }).stdout.trim());
    assert.equal(paths[0], path.join(realpathSync(isolated), 'data')); assert.equal(paths[0], paths[1]);
    await start(isolated, cleanEnv); const r = runHook(event, { PIXEL_PARTY_BOARD_DATA_DIR: undefined, PIXEL_PARTY_BOARD_ROOTS: undefined }, isolated); assert.equal(r.status, 0);
    assert(existsSync(path.join(isolated, 'data', 'events.jsonl'))); assert(existsSync(path.join(isolated, 'data', 'config.json')));
  });
  await check('relative data path rejected by server and falls back silently in hook', () => {
    const e = { ...env, PIXEL_PARTY_BOARD_DATA_DIR: 'relative' };
    assert.equal(spawnSync(process.execPath, [path.join(isolated, 'server.mjs')], { env: e }).status, 1);
    const r = spawnSync(process.execPath, [path.join(isolated, 'hook.mjs'), '--print-data-dir'], { env: e, encoding: 'utf8' });
    assert.equal(r.status, 0); assert.equal(r.stderr, ''); assert.equal(r.stdout.trim(), path.join(realpathSync(isolated), 'data'));
  });
  await check('invalid port warns and falls back without binding default port', () => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', "import { PORT } from './runtime.mjs'; console.log(PORT)"], { cwd: ROOT, env: { ...env, PIXEL_PARTY_BOARD_PORT: 'bad' }, encoding: 'utf8' });
    assert.equal(r.stdout.trim(), '8765'); assert.match(r.stderr, /Invalid/);
  });
  await check('no external link or script resources, with local fonts', () => {
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert(!/<(?:link|script)\b[^>]*(?:href|src)\s*=\s*["'](?:https?:)?\/\//i.test(html));
    for (const line of html.split('\n').filter(l => /https?:\/\//.test(l))) assert(line.includes('function issueLink') || /^\s*(\/\/|\/\*)/.test(line));
    assert(html.includes('"PingFang TC","Noto Sans TC","Microsoft JhengHei",monospace'));
  });
  await check('issueLink shows plain keys without a valid base and safe links with one', () => {
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const fn = html.slice(html.indexOf('function issueLink('), html.indexOf('function chip('));
    const ctx = vm.createContext({ S: null, h: (tag, cls) => ({ tag, cls, style: {} }) });
    const link = vm.runInContext(fn + '; issueLink', ctx);
    assert.equal(link('DEMO-1').tag, 'span');
    ctx.S = { issueBaseUrl: 'javascript:alert(1)' }; assert.equal(link('DEMO-1').tag, 'span');
    ctx.S = { issueBaseUrl: 'https://example.invalid/issues/' }; const el = link('DEMO-1');
    assert.equal(el.href, 'https://example.invalid/issues/DEMO-1'); assert.equal(el.rel, 'noopener noreferrer'); assert.equal(el.target, '_blank');
    assert(html.includes("c.append(String(i.key)+' '")); assert(html.includes("h('b','',String(e.key))"));
  });
  await check('parseMr accepts review records and rejects every one-to-five-letter legacy field', () => {
    const source = readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
    const fn = source.slice(source.indexOf('export function parseMr'), source.indexOf('async function refreshRooms')).replace('export ', '');
    const parse = vm.runInNewContext(`const trunc = (s,n) => s.slice(0,n); ${fn}; parseMr`);
    const line = field => `!7 abc123 ${field}=approved pipe=passed merge=clean unresolved=2 READY=no | Example`;
    const rows = parse(line('review')); assert.equal(rows.length, 1); assert.equal(rows[0].iid, 7); assert.equal(rows[0].review, 'approved'); assert.equal(rows[0].ready, false);
    // Exhaustive grammar regression: all lowercase field names of lengths 1–5.
    // This includes every historical five-letter field without retaining private identifiers.
    for (let len = 1; len <= 5; len++) {
      const total = 26 ** len;
      for (let i = 0; i < total; i++) {
        let n = i, field = ''; for (let k = 0; k < len; k++) { field += String.fromCharCode(97 + n % 26); n = Math.floor(n / 26); }
        if (parse(line(field)).length) throw new Error('accepted non-review field: ' + field);
      }
    }
  });
  // Heartbeats participate only in activity and the idleHours window-key set.
  const hb = (session_id, extra = {}) => ({ ts: Date.now() - 1000, session_id, event: 'PostToolUse', tool: 'Bash', kind: 'hb', ...extra });
  writeFileSync(path.join(data, 'sessions.json'), JSON.stringify({ [sid]: 'window-a', synthetic: 'window-b' }));
  putConfig(config({ hero: { session: '' }, parties: { idleHours: 1 } })); await start();
  await check('single named or unnamed heartbeat window remains an implicit hero without members', () => {
    for (const key of ['synthetic', 'unnamed-heartbeat']) {
      putEvents([hb(key)]);
      const s = state(); assert.equal(s.needMain, false); assert.equal(s.heroImplicit, true);
      assert.equal(s.heroKey, key === 'synthetic' ? 'window-b' : 'unnamed-heartbeat');
      assert.deepEqual(s.main_members, []); assert.deepEqual(s.parties, []); assert.deepEqual(s.unnamed_sessions, []);
    }
  });
  await check('heartbeat keys obey idleHours and multiple windows require a main', () => {
    putEvents([hb(sid), hb('synthetic')]); assert.equal(state().needMain, true);
    putEvents([hb(sid, { ts: Date.now() - 2 * 3600e3 })]); assert.equal(state().heroImplicit, false);
  });
  putConfig(config()); await start();
  await check('heartbeats activate an added party for ten minutes without messages or members', () => {
    putEvents([hb('synthetic')]); const s = state(), p = s.parties[0];
    assert.equal(p.state, 'active'); assert.equal(p.stateDetail, 'Bash'); assert.deepEqual(p.members, []);
    assert.equal(p.firstSeen, null); assert.equal(p.lastSeen, null); assert.equal(s.codex_quota_since, null);
    assert.deepEqual(JSON.parse(request('/api/events').text), []);
    putEvents([hb('synthetic', { ts: Date.now() - 11 * 60e3 })]);
    assert.equal(state().parties[0].state, 'idle'); assert.equal(state().parties[0].stateSince, null);
  });
  await check('heartbeats cannot dispatch or stop agents, codex, quota, links or unnamed members', () => {
    putEvents([hb('unknown', { event: 'PreToolUse', tool: 'Bash' }),
      hb('synthetic', { tool: 'Agent', event: 'PreToolUse' }),
      hb('synthetic', { tool: 'SendMessage', to: 'window-a' })]);
    const s = state(); assert.deepEqual(s.parties[0].members, []); assert.deepEqual(s.unnamed_sessions, []);
    assert.equal(s.parties[0].firstLinked, null); assert.equal(s.codex_quota_since, null);
  });
  await check('heartbeats preserve battle and background wait priority', () => {
    for (const [action, expected] of [
      [agentEvent('synthetic'), 'battle'],
      [agentEvent('synthetic', { tool: 'Bash', kind: 'bg', desc: 'Synthetic wait' }), 'bgwait'],
      [agentEvent('synthetic', { tool: 'Bash', desc: 'codex:Synthetic task' }), 'battle'],
    ]) {
      putEvents([action, hb('synthetic', { ts: Date.now(), event: 'SubagentStop', tool: 'Agent' }), hb('synthetic', { ts: Date.now() })]);
      assert.equal(state().parties[0].state, expected);
    }
  });
  const hbData = path.join(T, 'heartbeat-data'); mkdirSync(hbData);
  const hbEnv = { PIXEL_PARTY_BOARD_DATA_DIR: hbData, PIXEL_PARTY_BOARD_ROOTS: '/projects' };
  const hbFile = path.join(hbData, 'events.jsonl'), lastFile = path.join(hbData, 'hb-last.json');
  const input = { ...event, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'SYNTHETIC_COMMAND', description: 'SYNTHETIC_DESCRIPTION', path: '/synthetic/file' }, tool_use_id: 'synthetic-id' };
  const records = () => readFileSync(hbFile, 'utf8').trim().split('\n').map(JSON.parse);
  await check('ordinary Bash heartbeat stores exactly five safe fields and merges within 30 seconds', () => {
    assert.equal(runHook(input, hbEnv).status, 0);
    const j = records()[0]; assert.deepEqual(Object.keys(j).sort(), ['event', 'kind', 'session_id', 'tool', 'ts']);
    assert.equal(j.kind, 'hb'); assert.equal(j.tool, 'Bash');
    runHook(input, hbEnv); assert.equal(records().length, 1);
    runHook({ ...input, session_id: 'other-window' }, hbEnv); assert.equal(records().length, 2);
    assert.equal(statSync(lastFile).mode & 0o777, 0o600);
    assert(!existsSync(path.join(hbData, 'sessions.json')));
  });
  await check('other tools heartbeat only after use and tool names are capped at 60 characters', () => {
    const before = records().length;
    runHook({ ...input, hook_event_name: 'PreToolUse', tool_name: 'Read' }, hbEnv);
    assert.equal(records().length, before);
    for (const tool_name of ['Read', 'Edit', 'Write', 'mcp__synthetic__' + 'x'.repeat(80)]) {
      runHook({ ...input, session_id: tool_name, tool_name }, hbEnv);
      assert.equal(records().at(-1).tool, tool_name.slice(0, 60));
    }
    runHook({ ...input, session_id: 'background', tool_input: { run_in_background: true } }, hbEnv);
    assert.equal(records().length, before + 4);
  });
  await check('heartbeat merge cache compacts over 200 entries to the newest 50', () => {
    writeFileSync(lastFile, JSON.stringify(Object.fromEntries(Array.from({ length: 200 }, (_, i) => ['window-' + i, i]))));
    runHook({ ...input, session_id: 'newest' }, hbEnv);
    const map = JSON.parse(readFileSync(lastFile)); assert.equal(Object.keys(map).length, 50);
    assert(Object.hasOwn(map, 'newest')); assert(Object.hasOwn(map, 'window-199')); assert(!Object.hasOwn(map, 'window-150'));
  });
  await check('invalid or unwritable heartbeat cache still writes an event and hook failures exit zero', () => {
    writeFileSync(lastFile, '{'); const n = records().length;
    assert.equal(runHook(input, hbEnv).status, 0); assert.equal(records().length, n + 1);
    assert.equal(runHook(input, { ...hbEnv, PIXEL_PARTY_BOARD_DATA_DIR: hbFile }).status, 0);
    // A directory is reliably unwritable as a JSON file, including when tests run as root.
    const badData = path.join(T, 'bad-cache'); mkdirSync(path.join(badData, 'hb-last.json'), { recursive: true });
    assert.equal(runHook(input, { ...hbEnv, PIXEL_PARTY_BOARD_DATA_DIR: badData }).status, 0);
    assert.equal(JSON.parse(readFileSync(path.join(badData, 'events.jsonl'))).kind, 'hb');
  });
  await check('one synthetic hour merges to 120 heartbeats without sleeping and retains rotation', () => {
    const clock = path.join(T, 'heartbeat-clock.mjs');
    writeFileSync(clock, 'Date.now = () => Number(process.env.SYNTHETIC_NOW);');
    writeFileSync(hbFile, ''); writeFileSync(lastFile, '{}');
    const baseTime = 1000000000000;
    for (let i = 0; i < 240; i++) {
      const r = runHook(input, { ...hbEnv, NODE_OPTIONS: '--import=' + clock, SYNTHETIC_NOW: String(baseTime + i * 15000) });
      assert.equal(r.status, 0);
    }
    assert.equal(records().length, 120); assert(statSync(hbFile).size < 20 * 1024);
    assert.equal(JSON.parse(readFileSync(lastFile))[sid], baseTime + 238 * 15000);
    writeFileSync(hbFile, 'x'.repeat(2 * 1024 * 1024 + 1)); writeFileSync(lastFile, '{}');
    runHook(input, hbEnv); assert(existsSync(hbFile + '.1')); assert.equal(records().length, 1);
  });
  await check('hook example collects all PostToolUse tools while preserving PreToolUse matcher', () => {
    const hooks = JSON.parse(readFileSync(path.join(ROOT, 'hooks.example.json'))).hooks;
    assert.equal(hooks.PostToolUse[0].matcher, '.*'); assert.equal(hooks.PreToolUse[0].matcher, 'Agent|SendMessage|Bash');
  });

} catch (e) { failures++; console.error('FAIL setup: ' + e.stack); }
finally { await stop(); }
console.log(`${failures ? 'FAIL' : 'PASS'}: ${checks} checks, ${failures} failures`);
process.exitCode = failures ? 1 : 0;
