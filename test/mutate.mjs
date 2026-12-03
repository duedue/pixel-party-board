import { readFileSync, writeFileSync } from 'node:fs';
const kind = process.argv[2];
const file = kind.startsWith('site-') ? 'site/index.html' : kind === 'locale-parity' ? 'locales/zh-Hant.json' : ['roots', 'hb-desc', 'hb-merge'].includes(kind) ? 'hook.mjs' : kind === 'job-override' ? 'jobs.mjs' : 'server.mjs';
let s = readFileSync(file, 'utf8'), from, to;
switch (kind) {
  case 'hb-messages': from = "e.kind !== 'hb' && e.ts > since"; to = 'e.ts > since'; break;
  case 'hb-desc': from = "tool: cut(tool, 60), kind: 'hb'"; to = "tool: cut(tool, 60), kind: 'hb', desc: cut(ti.description, 80)"; break;
  case 'hb-merge': from = "if (kind === 'hb' && mergeHeartbeat(d.session_id, ts))"; to = 'if (false)'; break;
  case 'site-script': from = '</head>'; to = '<script src="https://example.invalid/x.js"></script>\n</head>'; break;
  case 'site-missing-image': from = 'src="assets/icon-512.png"'; to = 'src="assets/missing-image.png"'; break;
  case 'lang-enum': from = 'LANGS.includes(s) ? s : undefined'; to = 's'; break;
  case 'locale-parity': {
    const locale = JSON.parse(s); delete locale[Object.keys(locale)[0]];
    from = s; to = JSON.stringify(locale, null, 2) + '\n'; break;
  }
  case 'fields': from = 'const FIELDS = {'; to = 'const FIELDS = { mrCommand: {}, issueBaseUrl: {},'; break;
  case 'unknown': from = "    if (!Object.hasOwn(FIELDS, k)) return { error: 'unknown field ' + k };"; to = ''; break;
  case 'host': from = "!hostOk(host) || "; to = ''; break;
  case 'roots': from = s.split('\n').find(l => l.startsWith('const rootsMatch =')); to = 'const rootsMatch = () => true;'; break;
  case 'url': from = "  if (typeof v !== 'string' || !/^https?:\\/\\//i.test(v) || CTL.test(v)) return;"; to = "  if (k === 'issueBaseUrl') return v;"; break;
  case 'implicit': from = 'if (keys.size === 1)'; to = 'if (false)'; break;
  case 'job-enum': from = 'JOBS.includes(j) ? j : undefined'; to = 'j'; break;
  case 'job-override':
    from = '(Object.hasOwn(jobs, lower) ? jobs[lower] : undefined) ??\n    (Object.hasOwn(BUILTIN, lower) ? BUILTIN[lower] : undefined)';
    to = '(Object.hasOwn(BUILTIN, lower) ? BUILTIN[lower] : undefined) ??\n    (Object.hasOwn(jobs, lower) ? jobs[lower] : undefined)'; break;
  default: throw new Error('unknown mutation');
}
if (!from || !s.includes(from)) throw new Error('mutation target missing: ' + kind);
writeFileSync(file, s.replace(from, to));
