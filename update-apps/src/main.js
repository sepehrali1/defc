import './style.css';

const $ = (s) => document.querySelector(s);
const U = (f) => new URL('engines/' + f, document.baseURI).href;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const kb = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB');
const ms = (t) => (t < 1000 ? Math.round(t) + ' ms' : (t / 1000).toFixed(2) + ' s');
const lines = (s) => (s ? s.split('\n').length : 0);

// Prometheus' deep pipeline works on byte strings (latin1)
const toL1 = (s) => { const b = new TextEncoder().encode(s); let o = ''; for (let i = 0; i < b.length; i += 8192) o += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return o; };
const bytes = (s) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
const fromL1 = (s) => { const b = bytes(s); try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); } };

const ENGINES = [
  { id: 'auto', kind: 'auto', name: 'Auto-detect', desc: 'Tries every in-browser engine and picks the one that works. Optionally include bridge engines and peel several layers.' },
  { id: 'ironveil', kind: 'multi', name: 'Ironveil v1', desc: 'Decodes XOR/LZW bytecode and rebuilds the Lua source.' },
  { id: 'prometheus', kind: 'multi', name: 'Prometheus · Quick', desc: 'Fast Prometheus unwrap — WeAreDevs fork and the latest versions.' },
  { id: 'luaobfuscator', kind: 'multi', name: 'LuaObfuscator.com', desc: 'Decodes XOR strings and VM payloads, then cleans up the noise.' },
  { id: 'deep', kind: 'deep', name: 'Prometheus · Deep', desc: '11-step pipeline with devirtualization, readable names and a full report. Click a step to skip it.' },
];
const STEPS = [
  ['01-wrap', 'wrap', 'Unwrap the outer loader'], ['02-fold', 'fold', 'Fold constant expressions'], ['03-str', 'str', 'Decode hidden strings'],
  ['04-lift', 'lift', 'Lift virtualized code'], ['05-if', 'if', 'Rebuild branches'], ['06-proxy', 'proxy', 'Inline proxy calls'],
  ['07-opt', 'opt', 'Simplify and prune'], ['08-vars', 'vars', 'Rename variables'], ['09-fmt', 'fmt', 'Reformat'],
  ['10-name', 'name', 'Choose readable names'], ['11-scope', 'scope', 'Tidy scope'],
];
const BRIDGE = [
  ['luraph', 'Luraph V15', 'Luraph v15 VM → Luau. Needs luau.exe in the tools folder; can be slow.'],
  ['moonsec', 'Moonsec V2', 'Moonsec v2 → Lua source (static, runs on Python 3).'],
  ['moonsec-dis', 'Moonsec · Disassembly', 'Moonsec bytecode disassembly (text, not Lua source).'],
  ['ironbrew2', 'IronBrew 2', 'IronBrew2 VM → bytecode + decompiled Lua (.NET + Java).'],
  ['hercules', 'Hercules', 'Hercules VM → bytecode + decompiled Lua (.NET + Java).'],
  ['xhider', 'XHider', 'XHider VM → Lua (.NET runtime).'],
  ['moonveil', 'MoonVeil 1.4.x', 'MoonVeil → Lua (.NET 10 SDK).'],
  ['obfuscatorio', 'obfuscator.io (JS)', 'javascript-obfuscator output → readable JavaScript.'],
].map(([id, name, desc]) => ({ id, name, desc, kind: 'bridge' }));
const ALL = [...ENGINES, ...BRIDGE];
const bridge = { on: false, info: {} };
try { $('#bUrl').value = new URLSearchParams(location.search).get('bridge') || localStorage.getItem('bridgeUrl') || (location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? location.origin : $('#bUrl').value); } catch {}

const inp = $('#inp'), outEl = $('#out'), rail = $('#rail'), runBtn = $('#run');
let eng = ENGINES[0], raw = null, out = null, fname = 'input.lua', busy = false, reqId = 0;
const skip = new Set();

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 1600); }
function status(kind, html) { const s = $('#status'); s.hidden = false; s.className = 'status ' + kind; s.innerHTML = html; }
function meta() { $('#inMeta').textContent = inp.value ? `${lines(inp.value).toLocaleString()} lines · ${kb(new Blob([inp.value]).size)}` : ''; }

// engine picker
$('#engines').innerHTML = ALL.map((e) => `<button class="eng" role="tab" data-id="${e.id}"><b>${e.name}${e.kind === 'bridge' ? '<span class="bd">bridge</span>' : ''}</b><small>${e.desc}</small></button>`).join('');
function pick(id) {
  eng = ALL.find((e) => e.id === id);
  document.querySelectorAll('.eng').forEach((b) => b.setAttribute('aria-selected', b.dataset.id === id));
  $('#desc').textContent = eng.desc;
  rail.hidden = $('#forceWrap').hidden = eng.kind !== 'deep';
  $('#peelWrap').hidden = $('#brWrap').hidden = eng.kind !== 'auto';
  if (eng.kind !== 'deep') $('#report').hidden = true;
  if (eng.kind !== 'auto') $('#auto').hidden = true;
}
$('#engines').onclick = (e) => { const b = e.target.closest('.eng'); if (b) pick(b.dataset.id); };

// pipeline chips
rail.innerHTML = STEPS.map(([n, l, t]) => `<button class="step" data-n="${n}" title="${t}. Click to skip this step."><i>${n.slice(0, 2)}</i><b>${l}</b><em></em></button>`).join('');
rail.onclick = (e) => { const b = e.target.closest('.step'); if (!b) return; const n = b.dataset.n; skip.has(n) ? skip.delete(n) : skip.add(n); b.classList.toggle('off', skip.has(n)); };


// input handling
function load(f) {
  if (!f) return;
  f.arrayBuffer().then((ab) => {
    const b = new Uint8Array(ab); let s = '';
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
    raw = s; fname = f.name || 'input.lua'; inp.value = fromL1(s); meta();
  });
}
inp.addEventListener('input', () => { raw = null; meta(); });
$('#open').onclick = () => $('#file').click();
$('#file').onchange = (e) => { load(e.target.files[0]); e.target.value = ''; };
$('#paste').onclick = () => navigator.clipboard?.readText().then((t) => { inp.value = t; raw = null; meta(); }).catch(() => inp.focus());
$('#clear').onclick = () => { inp.value = ''; raw = null; fname = 'input.lua'; meta(); inp.focus(); };
let dc = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); dc++; $('#drop').classList.add('on'); });
addEventListener('dragleave', () => { dc = Math.max(0, dc - 1); if (!dc) $('#drop').classList.remove('on'); });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); dc = 0; $('#drop').classList.remove('on'); load(e.dataTransfer.files[0]); });

// output
function setOut(text, rawStr, lang, srcText) {
  out = { text, raw: rawStr, lang };
  outEl.value = text;
  ['copy', 'dl', 'reuse'].forEach((i) => ($('#' + i).disabled = false));
  $('#outMeta').textContent = `${lines(text).toLocaleString()} lines · ${kb(new Blob([text]).size)}`;
  const a = srcText.length, b = text.length, pct = a ? Math.round((1 - b / a) * 100) : 0;
  $('#stats').innerHTML = [[kb(a) + ' → ' + kb(b), 'size'], [lines(srcText).toLocaleString() + ' → ' + lines(text).toLocaleString(), 'lines'], [pct >= 0 ? pct + '% smaller' : Math.abs(pct) + '% larger', 'change']]
    .map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`).join('');
}
$('#copy').onclick = async () => { try { await navigator.clipboard.writeText(out.text); } catch { outEl.select(); document.execCommand('copy'); } toast('Copied'); };
$('#reuse').onclick = () => { inp.value = out.text; raw = out.raw; meta(); inp.scrollTop = 0; toast('Moved to input'); };
$('#dl').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([out.raw != null ? bytes(out.raw) : out.text], { type: 'text/plain;charset=utf-8' }));
  a.download = fname.replace(/\.[^.]*$/, '') + '.deobf.' + ({ js: 'js', txt: 'txt' }[out.lang] || 'lua');
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

// run
function run(force = false) {
  if (busy) return;
  const text = inp.value;
  if (!text.trim()) return status('err', 'Paste a script or drop a file first.');
  if (eng.kind === 'auto') return runAuto(text);
  if (eng.kind === 'bridge') return runBridge(text);
  busy = true; runBtn.disabled = true; runBtn.firstChild.textContent = 'Working…';
  status('run', 'Processing…');
  const id = ++reqId, deep = eng.kind === 'deep', w = new Worker(U(deep ? 'prometheus-worker.js' : 'multi-worker.js'));
  let tm;
  const fin = () => { clearTimeout(tm); w.terminate(); busy = false; runBtn.disabled = false; runBtn.firstChild.textContent = 'Deobfuscate'; };
  tm = setTimeout(() => { fin(); status('err', 'Stopped — processing took longer than 2 minutes.'); }, 120000);
  w.onerror = (e) => { fin(); status('err', 'Internal error: ' + esc(e.message || 'worker failed')); };
  w.onmessage = ({ data: d }) => {
    if (d.id !== id) return;
    fin();
    if (deep) return doneDeep(d, text);
    if (!d.ok) return status('err', `<b>${esc(/: Error$/.test(d.error || '') ? 'This script doesn’t look like ' + eng.name + ' output (or uses a variant it can’t read).' : d.error)}</b><br>Try another engine, or run the result again to peel another layer.`);
    setOut(d.output, null, d.lang, text);
    status('ok', `✓ Done with <b>${esc(d.toolName)}</b> in ${d.ms} ms.`);
  };
  if (deep) w.postMessage({ id, src: raw != null ? raw : toL1(text), opts: { name: fname, detect: !(force || $('#force').checked), skip: [...skip] } });
  else w.postMessage({ id, code: text, tool: eng.id });
}

function doneDeep(d, text) {
  if (!d.ok) {
    if (d.np) {
      status('err', `<b>This doesn’t look like Prometheus output.</b><ul>${d.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>If you know it is, you can try anyway.<br><button class="ghost" id="again">Run anyway</button>`);
      $('#again').onclick = () => run(true);
    } else status('err', `<b>The script couldn’t be processed.</b><br><code>${esc(d.message)}</code>`);
    return;
  }
  setOut(fromL1(d.code), d.code, 'lua', text);
  status('ok', `✓ Done with <b>Prometheus · Deep</b> in ${ms(d.ms)}.`);
  const st = d.stats, bad = new Set(d.warnings.map((w) => w.step));
  rail.querySelectorAll('.step').forEach((c) => {
    const t = st['time.' + c.dataset.n];
    c.classList.toggle('warn', bad.has(c.dataset.n)); c.classList.toggle('done', t != null);
    c.lastChild.textContent = t != null ? ms(t) : '';
  });
  const tm = STEPS.filter(([n]) => st['time.' + n] != null), mx = Math.max(1, ...tm.map(([n]) => st['time.' + n]));
  let h = '';
  if (d.warnings.length) h += `<h3>Warnings</h3><ul>${d.warnings.map((w) => `<li class="wn"><span class="tag">${esc(w.step || 'run')}</span>${esc(w.message)}</li>`).join('')}</ul>`;
  h += '<h3>What changed</h3>' + (d.notes.length ? `<ul>${d.notes.map((n) => `<li><span class="tag">${esc(n.step || '')}</span>${esc(n.message)}${n.count != null ? ` <b>×${esc(n.count)}</b>` : ''}</li>`).join('')}</ul>` : '<p>No step reported a change.</p>');
  h += '<h3>Timings</h3>' + tm.map(([n, l]) => `<div class="bar"><span>${l}</span><div><i style="width:${Math.max(2, st['time.' + n] / mx * 100)}%"></i></div><span>${ms(st['time.' + n])}</span></div>`).join('');
  $('#repBody').innerHTML = h; $('#report').hidden = false;
}

// bridge engines
const bUrl = () => $('#bUrl').value.replace(/\/+$/, '');
const isLocal = (u) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(u);
async function lan(url, init = {}) {
  // lets Chrome's "local network access" prompt appear when an https page talks to localhost
  if (location.protocol === 'https:' && isLocal(url)) {
    try { return await fetch(url, { ...init, targetAddressSpace: 'loopback' }); } catch (e) { if (init.signal?.aborted) throw e; }
  }
  return fetch(url, init);
}
async function connect(quiet) {
  const msg = $('#bMsg'); msg.textContent = 'Connecting…';
  try {
    const r = await lan(bUrl() + '/api/engines', { signal: AbortSignal.timeout(10000) });
    const list = await r.json(); bridge.on = true; bridge.info = Object.fromEntries(list.map((x) => [x.id, x]));
    try { localStorage.setItem('bridgeUrl', bUrl()); } catch {}
  } catch { bridge.on = false; bridge.info = {}; }
  $('#dot').classList.toggle('on', bridge.on);
  document.querySelectorAll('.eng').forEach((b) => { const e = ALL.find((x) => x.id === b.dataset.id); if (e.kind === 'bridge') b.classList.toggle('na', !bridge.on || !bridge.info[e.id]?.ready); });
  const ready = Object.values(bridge.info).filter((x) => x.ready).length;
  msg.textContent = bridge.on ? `Connected · ${ready}/${BRIDGE.length} engines ready` : quiet ? 'Bridge offline' : 'Could not reach the bridge — is it running?';
}
$('#bConn').onclick = () => connect(false);

async function runBridge(text) {
  if (busy) return;
  if (!bridge.on) await connect(true);
  if (!bridge.on) return status('err', 'Bridge offline. Start it with <code>node server/bridge.mjs</code>, then press <b>Connect</b> below.');
  busy = true; runBtn.disabled = true; runBtn.firstChild.textContent = 'Working…';
  status('run', `Running ${esc(eng.name)} locally… this can take a while.`);
  const t0 = performance.now();
  try {
    const r = await lan(bUrl() + '/api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engine: eng.id, code: text }), signal: AbortSignal.timeout(360000) });
    const d = await r.json();
    if (d.ok) { setOut(d.output, null, d.lang, text); status('ok', `✓ Done with <b>${esc(eng.name)}</b> in ${ms(performance.now() - t0)}.`); }
    else if (d.needsBuild) {
      status('err', `<b>${esc(eng.name)} has not been built yet.</b> It is a C# engine and needs the .NET SDK once.<br><button class="ghost" id="bld">Build it now</button>`);
      $('#bld').onclick = async () => {
        status('run', 'Building… this can take a few minutes.');
        const b = await (await lan(bUrl() + '/api/build', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engine: eng.id }) })).json();
        b.ok ? (status('ok', '✓ Built. Press Deobfuscate again.'), connect(true)) : status('err', `<b>${esc(b.error)}</b><pre class="cmd">${esc(b.log || '')}</pre>`);
      };
    } else status('err', `<b>${esc(d.error || 'Engine failed.')}</b>${d.log ? `<details><summary>Technical details</summary><pre class="cmd">${esc(d.log)}</pre></details>` : ''}`);
  } catch (e) { status('err', 'Bridge request failed: ' + esc(e.message)); }
  busy = false; runBtn.disabled = false; runBtn.firstChild.textContent = 'Deobfuscate';
}

// auto-detect
const QUICK = [['ironveil', 'Ironveil v1'], ['prometheus', 'Prometheus · Quick'], ['luaobfuscator', 'LuaObfuscator.com']];
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const pctTxt = (a, b) => { const p = a ? Math.round((1 - b / a) * 100) : 0; return p >= 0 ? p + '% smaller' : Math.abs(p) + '% larger'; };
let autoRows = [];

function work(file, msg, limit = 60000) {
  return new Promise((res) => {
    const w = new Worker(U(file));
    const t = setTimeout(() => { w.terminate(); res({ timeout: true }); }, limit);
    w.onerror = (e) => { clearTimeout(t); w.terminate(); res({ err: e.message || 'worker failed' }); };
    w.onmessage = ({ data: d }) => { if (d.id !== msg.id) return; clearTimeout(t); w.terminate(); res(d); };
    w.postMessage(msg);
  });
}
const badNote = (d) => (d.timeout ? 'timed out' : d.err);

async function attempt(kind, id, name, src, srcRaw) {
  const t0 = performance.now(), rid = ++reqId;
  const row = (o) => ({ name, src, ms: performance.now() - t0, ...o });
  const fin = (out, rawOut, lang) => (!out || !out.trim() ? row({ status: 'failed', note: 'empty output' })
    : norm(out) === norm(src) ? row({ status: 'unchanged', note: 'no change' })
    : row({ status: 'match', note: pctTxt(src.length, out.length), output: out, raw: rawOut, lang }));
  try {
    if (kind === 'quick') {
      const d = await work('multi-worker.js', { id: rid, code: src, tool: id });
      if (d.timeout || d.err) return row({ status: 'failed', note: badNote(d) });
      return d.ok ? fin(d.output, null, d.lang) : row({ status: 'failed', note: /: Error$/.test(d.error || '') ? 'not this format' : d.error });
    }
    if (kind === 'deep') {
      const d = await work('prometheus-worker.js', { id: rid, src: srcRaw != null ? srcRaw : toL1(src), opts: { name: fname, detect: true, skip: [] } });
      if (d.timeout || d.err) return row({ status: 'failed', note: badNote(d) });
      if (!d.ok) return row({ status: 'failed', note: d.np ? 'not Prometheus' : d.message });
      return fin(fromL1(d.code), d.code, 'lua');
    }
    const r = await lan(bUrl() + '/api/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engine: id, code: src }), signal: AbortSignal.timeout(180000) });
    const d = await r.json();
    return d.ok ? fin(d.output, null, d.lang) : row({ status: 'failed', note: d.needsBuild ? 'not built yet' : d.error });
  } catch (e) { return row({ status: 'failed', note: e.message || 'error' }); }
}

function renderAuto(rows, layer, maxL, trying) {
  autoRows = rows;
  const el = $('#auto'); el.hidden = false;
  el.innerHTML = `<div class="ah"><b>Auto-detect</b><span class="meta">${maxL > 1 ? `layer ${layer}/${maxL} · ` : ''}${trying ? 'trying ' + esc(trying) + '…' : 'done'}</span></div>`
    + rows.map((r, i) => `<button class="ar ${r.status}${r.sel ? ' sel' : ''}" data-i="${i}"${r.status === 'match' ? '' : ' disabled'}><span>${esc(r.name)}</span><span class="bg">${r.status}</span><span class="nt" title="${esc(r.note || '')}">${esc(r.note || '')}</span><span class="tm">${ms(r.ms)}</span></button>`).join('')
    + (trying ? `<div class="ar run">${esc(trying)}…</div>` : '');
}
$('#auto').onclick = (e) => {
  const b = e.target.closest('.ar'); if (!b || b.disabled || !b.dataset.i) return;
  autoRows.forEach((r, i) => (r.sel = i === +b.dataset.i));
  const r = autoRows[+b.dataset.i]; setOut(r.output, r.raw, r.lang, r.src);
  b.parentNode.querySelectorAll('.ar').forEach((x) => x.classList.toggle('sel', x === b));
};

async function runAuto(text) {
  if (busy) return;
  busy = true; runBtn.disabled = true; runBtn.firstChild.textContent = 'Working…';
  const peel = $('#peel').checked, maxL = peel ? 5 : 1, chain = [];
  let cur = text, curRaw = raw, note = '';
  try {
    if ($('#useBridge').checked && !bridge.on) await connect(true);
    const useBr = $('#useBridge').checked && bridge.on;
    if ($('#useBridge').checked && !bridge.on) note = ' Bridge engines were skipped (bridge offline).';
    for (let layer = 1; layer <= maxL; layer++) {
      const plan = [...QUICK.map(([id, n]) => [n, () => attempt('quick', id, n, cur, curRaw)]), ['Prometheus · Deep', () => attempt('deep', 'deep', 'Prometheus · Deep', cur, curRaw)]];
      if (useBr) BRIDGE.filter((e) => bridge.info[e.id]?.ready).forEach((e) => plan.push([e.name, () => attempt('bridge', e.id, e.name, cur)]));
      const rows = [];
      status('run', 'Trying engines…');
      for (const [n, fn] of plan) { renderAuto(rows, layer, maxL, n); rows.push(await fn()); }
      const matches = rows.filter((r) => r.status === 'match');
      if (!matches.length) { renderAuto(rows, layer, maxL, null); break; }
      const best = matches.reduce((a, b) => (b.output.length < a.output.length ? b : a));
      best.sel = true; renderAuto(rows, layer, maxL, null);
      setOut(best.output, best.raw, best.lang, text); chain.push(best.name);
      cur = best.output; curRaw = best.raw != null ? best.raw : null;
    }
    if (!chain.length) status('err', '<b>No engine recognised this script.</b> It may be a different obfuscator or an unsupported variant.' + note);
    else status('ok', `✓ ${chain.map(esc).join(' → ')}${chain.length > 1 ? ` (${chain.length} layers)` : ''}.${note}`);
  } finally { busy = false; runBtn.disabled = false; runBtn.firstChild.textContent = 'Deobfuscate'; }
}

runBtn.onclick = () => run(false);
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(false); } });
pick(eng.id);
connect(true);
