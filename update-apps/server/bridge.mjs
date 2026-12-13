// Lua Deobfuscator++ bridge — runs the desktop engines (Node / Python / .NET / Luau) for the web UI.
// Usage:  npm run bridge   (uses ./desktop/tools; override with TOOLS_DIR)
// Zero dependencies. Listens on 127.0.0.1 only.
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const TOOLS = path.resolve(process.env.TOOLS_DIR || process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'desktop', 'tools'));
const PORT = +(process.env.PORT || 8787);
const ORIGINS = ['http://localhost:*', 'http://127.0.0.1:*', 'https://*.bolt.new', 'https://*.bolt.host', 'https://*.webcontainer-api.io', 'https://*.netlify.app', ...(process.env.ALLOWED_ORIGINS || '').split(',').filter(Boolean)];
const allowed = (o) => ORIGINS.some((p) => new RegExp('^' + p.replace(/\./g, '\\.').replace(/\*/g, '[^/]*') + '$').test(o));

// args use {IN} {OUT} {OUTDIR}; same command lines as the desktop app
const E = [
  { id: 'luraph', run: 'node', entry: 'luraph/deob.js', args: ['{IN}', '-o', '{OUT}'], result: 'result.out', ext: '.lua' },
  { id: 'moonsec', run: 'python', entry: 'moonsec_py/run.py', args: ['{IN}'], result: 'output.lua', ext: '.lua' },
  { id: 'moonsec-dis', run: 'dotnet', build: true, entry: 'moonsec_cs/bin/MoonsecDeobfuscator.dll', args: ['-dis', '-i', '{IN}', '-o', '{OUT}'], result: 'result.out', ext: '.lua', lang: 'txt' },
  { id: 'ironbrew2', run: 'dotnet', build: true, entry: 'ironbrew2/bin/IronBrew2Deobfuscator.dll', args: ['{IN}', '{OUTDIR}'], result: 'out/input_deobfuscated.lua', ext: '.lua' },
  { id: 'hercules', run: 'dotnet', build: true, entry: 'hercules/bin/HerculesDeobfuscator.dll', args: ['{IN}', '{OUT}'], result: 'result.out', ext: '.lua' },
  { id: 'xhider', run: 'dotnet', entry: 'xhider/XHiderDeobfuscator.dll', args: ['{IN}', '{OUT}'], result: 'result.out', ext: '.lua' },
  { id: 'moonveil', run: 'dotnet', build: true, entry: 'moonveil/MoonVeil/bin/MoonVeil.dll', args: ['{IN}', '-o', '{OUT}'], result: 'result.out', ext: '.lua' },
  { id: 'obfuscatorio', run: 'node', entry: 'obfuscatorio/src/cli.js', args: ['{IN}', '-o', '{OUT}'], result: 'result.out', ext: '.js', lang: 'js' },
];
const win = process.platform === 'win32';
const RUNNERS = { node: [[process.execPath]], dotnet: [['dotnet']], python: win ? [['py', '-3'], ['python']] : [['python3'], ['python']] };
const env = { ...process.env, PATH: [path.join(TOOLS, 'luraph', 'bin'), process.env.PATH].join(path.delimiter), ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) };
const STATIC = path.resolve(process.env.STATIC_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };

const exec = (cmd, args, cwd, timeout = 300000) => new Promise((resolve) => {
  let log = '', done = false;
  const fin = (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
  const p = spawn(cmd, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const t = setTimeout(() => { p.kill(); log += '\n[timed out]'; }, timeout);
  p.on('error', (e) => fin({ code: -1, missing: e.code === 'ENOENT', log: String(e) }));
  p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
  p.on('close', (code) => fin({ code, log }));
});
const entryOf = (e) => path.join(TOOLS, ...e.entry.split('/'));

const why = (log) => {
  const m = /Unhandled exception\.\s*([\w.]+)/.exec(log);
  if (m) return `The engine crashed (${m[1].split('.').pop()}). This usually means the script was not made with this obfuscator.`;
  if (/nothing actionable|no .*layer/i.test(log)) return 'No layers of this obfuscator were found in the script.';
  return null;
};

async function runEngine(e, code) {
  const t0 = Date.now(), work = await fs.mkdtemp(path.join(os.tmpdir(), 'ldpp-'));
  try {
    await fs.mkdir(path.join(work, 'out'));
    const inF = path.join(work, 'input' + e.ext), outF = path.join(work, 'result.out');
    await fs.writeFile(inF, code);
    const sub = (a) => a.replace('{IN}', inF).replace('{OUTDIR}', path.join(work, 'out')).replace('{OUT}', outF);
    let r = { code: -1, missing: true, log: '' };
    for (const [cmd, ...pre] of RUNNERS[e.run]) {
      r = await exec(cmd, [...pre, entryOf(e), ...e.args.map(sub)], work);
      if (!r.missing) break;
    }
    if (r.missing) return { ok: false, error: `Could not start ${e.run}. Install it and make sure it is in PATH.`, log: r.log };
    const rf = path.join(work, ...e.result.split('/'));
    if (!existsSync(rf)) return { ok: false, error: why(r.log) || 'The engine finished but produced no output.', log: r.log.slice(-4000) };
    return { ok: true, output: await fs.readFile(rf, 'utf8'), lang: e.lang || 'lua', log: r.log.slice(-2000), ms: Date.now() - t0 };
  } finally { fs.rm(work, { recursive: true, force: true }).catch(() => {}); }
}

async function build(e) {
  const proj = path.dirname(path.dirname(entryOf(e)));
  const want = path.basename(entryOf(e), '.dll') + '.csproj', all = readdirSync(proj).filter((f) => f.endsWith('.csproj'));
  const csproj = all.find((f) => f.toLowerCase() === want.toLowerCase()) || all[0];
  if (!csproj) return { ok: false, error: 'No .csproj found for this engine.' };
  const r = await exec('dotnet', ['build', path.join(proj, csproj), '-c', 'Release', '-o', path.join(proj, 'bin'), '-nologo', '-v:q'], proj, 900000);
  return r.code === 0 && existsSync(entryOf(e)) ? { ok: true, log: r.log.slice(-2000) } : { ok: false, error: r.missing ? 'The .NET SDK was not found.' : 'Build failed.', log: r.log.slice(-4000) };
}

const server = http.createServer(async (req, res) => {
  const o = req.headers.origin;
  if (o && !allowed(o)) { res.writeHead(403); return res.end('origin not allowed'); }
  if (o) res.setHeader('Access-Control-Allow-Origin', o);
  res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type'); res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const send = (c, j) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
  try {
    if (req.url === '/api/engines') return send(200, E.map((e) => ({ id: e.id, ready: existsSync(entryOf(e)), needsBuild: !!e.build })));
    if (req.method === 'POST' && (req.url === '/api/run' || req.url === '/api/build')) {
      let body = '', n = 0;
      for await (const c of req) { n += c.length; if (n > 30e6) return send(413, { ok: false, error: 'Input too large.' }); body += c; }
      const { engine, code } = JSON.parse(body || '{}'), e = E.find((x) => x.id === engine);
      if (!e) return send(404, { ok: false, error: 'Unknown engine.' });
      if (req.url === '/api/build') return send(200, await build(e));
      if (!existsSync(entryOf(e))) return send(200, { ok: false, needsBuild: !!e.build, error: e.build ? 'This engine has not been built yet.' : `Engine files not found in ${TOOLS}` });
      return send(200, await runEngine(e, code || ''));
    }
    if (!req.url.startsWith('/api/') && existsSync(path.join(STATIC, 'index.html'))) {
      let f = path.join(STATIC, decodeURIComponent(req.url.split('?')[0]));
      if (!f.startsWith(STATIC)) { res.writeHead(403); return res.end(); }
      if (!existsSync(f) || !(await fs.stat(f)).isFile()) f = path.join(STATIC, 'index.html');
      res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
      return res.end(await fs.readFile(f));
    }
    send(404, { ok: false });
  } catch (err) { send(500, { ok: false, error: String(err.message || err) }); }
});
export const ready = new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(PORT, '127.0.0.1', () => {
    const port = server.address().port;
    console.log(`Lua Deobfuscator++ bridge on http://localhost:${port}${existsSync(path.join(STATIC, 'index.html')) ? '  (the site is served here too — open this address)' : ''}\nTools folder: ${TOOLS}${existsSync(TOOLS) ? '' : '  (NOT FOUND — set TOOLS_DIR)'}`);
    resolve(port);
  });
});
ready.catch((e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Close the other bridge window or set PORT=8788.` : e); process.exit(1); });
