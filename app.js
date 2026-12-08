// CLAW voiceover booth: karaoke-style narration. Static page, no third-party code. The GitHub token
// stays in this device's localStorage and is sent only to api.github.com (the CSP allows nothing else).
'use strict';
(() => {
  const $ = s => document.querySelector(s);
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const fmt = s => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const store = {
    get: k => { try { return localStorage.getItem('booth.' + k) || ''; } catch (e) { return ''; } },
    set: (k, v) => { try { v ? localStorage.setItem('booth.' + k, v) : localStorage.removeItem('booth.' + k); } catch (e) {} },
  };
  const cfg = () => ({ token: store.get('token'), repo: store.get('repo'), branch: store.get('branch') || 'vo-inbox' });

  // ---------------------------------------------------------------- GitHub
  async function gh(path, opts = {}) {
    const c = cfg();
    if (!c.token || !c.repo) throw new Error('Add your token and repo in Settings first.');
    const r = await fetch('https://api.github.com/repos/' + c.repo + path, Object.assign({}, opts, {
      headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
                 ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
      cache: 'no-store', referrerPolicy: 'no-referrer',
    }));
    if (r.status === 404 && opts.allow404) return null;
    if (!r.ok) {
      let m = ''; try { m = (await r.json()).message || ''; } catch (e) {}
      const need = r.headers.get('X-Accepted-GitHub-Permissions');
      const said = (m ? ` GitHub said: “${m}”` : '') + (need ? ` (needs ${need})` : '') + ` [${r.status} on ${opts.method || 'GET'}]`;
      if (r.status === 401) throw new Error('GitHub rejected the token (expired or mistyped). Update it in Settings.' + said);
      if (r.status === 403) throw new Error('GitHub refused the write.' + said +
        ' Check the token: Contents set to “Read and write” (the dropdown defaults to Read-only), then tap Update at the bottom of the token page.');
      if (r.status === 413 || r.status === 422) throw new Error('GitHub refused the file.' + said);
      if (r.status === 404) throw new Error('Not found: check the repo name, and that the ' + c.branch + ' branch exists.' + said);
      throw new Error('GitHub error.' + said);
    }
    return r.status === 204 ? null : r.json();
  }
  const enc = s => s.split('/').map(encodeURIComponent).join('/');
  const ref = () => '?ref=' + encodeURIComponent(cfg().branch);
  async function inbox(id) {
    const r = await gh('/contents/' + enc('vo-inbox/' + id) + ref(), { allow404: true });
    return Array.isArray(r) ? r.filter(f => f.type === 'file') : [];
  }
  async function listTakes(id) {
    const c = cfg(); if (!c.token || !c.repo) return null;
    const m = {}; (await inbox(id)).forEach(f => { if (!f.name.endsWith('.json')) m[f.name.replace(/\.[^.]+$/, '')] = f; });
    return m;
  }
  const b64 = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
  async function put(path, blob, message, files) {
    const old = files.find(f => f.path === path);
    await gh('/contents/' + enc(path), { method: 'PUT', body: JSON.stringify({
      message, content: await b64(blob), branch: cfg().branch, ...(old ? { sha: old.sha } : {}) }) });
  }
  async function uploadTake(ed, sec, t) {
    const dir = `vo-inbox/${ed.id}/`, files = await inbox(ed.id);
    await put(dir + sec.id + '.wav', t.blob, `VO take: ${ed.id} / ${sec.id} (${fmt(t.dur)}${t.agains ? ', ' + t.agains + ' retake' + (t.agains > 1 ? 's' : '') : ''})`, files);
    const marks = new Blob([JSON.stringify({ lines: sec.lines.length, dur: +t.dur.toFixed(2), marks: t.marks }, null, 1)], { type: 'application/json' });
    await put(dir + sec.id + '.json', marks, `VO marks: ${ed.id} / ${sec.id}`, files);
    for (const f of files)                             // drop an older take of this chunk in another format
      if (f.name.startsWith(sec.id + '.') && !/\.(wav|json)$/.test(f.name))
        await gh('/contents/' + enc(f.path), { method: 'DELETE', body: JSON.stringify({ message: `VO take: drop old ${f.name}`, sha: f.sha, branch: cfg().branch }) });
  }

  // ---------------------------------------------------------------- state
  let ed = null, cur = 0, line = 0, takes = {}, mode = 'idle';          // idle | count | rec | review | upload
  let stream = null, rec = null, take = null, raf = 0, wake = null, level = 0, peak = 0, marks = [];
  const aud = $('#aud');
  const msg = (t, err) => { const m = $('#msg'); m.textContent = t || ''; m.className = 'msg' + (err ? ' err' : ''); };

  // ---------------------------------------------------------------- views
  async function showList() {
    stopAll(); ed = null;
    $('#ed-view').hidden = true; $('#list-view').hidden = false;
    const box = $('#editions');
    let editions;
    try { editions = await (await fetch('editions.json', { cache: 'no-store' })).json(); }
    catch (e) { box.replaceChildren(el('p', { className: 'dim', textContent: 'Could not load editions.json.' })); return; }
    if (!editions.length) { box.replaceChildren(el('p', { className: 'dim', textContent: 'No editions waiting. New ones land here after each build.' })); return; }
    box.replaceChildren(...editions.map(e => {
      const pill = el('span', { className: 'pill', textContent: e.sections + ' chunks' });
      const a = el('a', { className: 'card', href: '#' + e.id }, pill, el('div', { className: 't', textContent: e.title }),
        el('div', { className: 'm', textContent: [e.window, '~' + fmt(e.total)].filter(Boolean).join(' · ') }));
      listTakes(e.id).then(m => { if (!m) return; const n = Object.keys(m).length; pill.textContent = `${n} of ${e.sections} recorded`; if (n >= e.sections) pill.classList.add('done'); }).catch(() => {});
      return a;
    }));
  }

  async function showEdition(id) {
    stopAll();
    $('#list-view').hidden = true; $('#ed-view').hidden = false;
    try { ed = await (await fetch(`editions/${encodeURIComponent(id)}/edition.json`, { cache: 'no-store' })).json(); }
    catch (e) { ed = null; $('#edtitle').textContent = 'Edition not found'; return; }
    $('#edtitle').textContent = ed.title;
    $('#edsub').textContent = [ed.window, ed.sections.length + ' chunks'].filter(Boolean).join(' · ');
    takes = {};
    select(Math.min(+store.get('sec.' + id) || 0, ed.sections.length - 1));
    refreshTakes();
  }

  async function refreshTakes() {
    if (!ed) return;
    try { const m = await listTakes(ed.id); if (m) { takes = m; drawSections(); } else msg('Add your token in Settings to upload takes.'); }
    catch (e) { msg(e.message, true); }
  }

  function drawSections() {
    $('#sections').replaceChildren(...ed.sections.map((s, i) => {
      const done = takes[s.id];
      const li = el('li', { className: i === cur ? 'on' : '', tabIndex: 0 },
        el('span', { className: 'n', textContent: s.id }), el('span', { className: 'lab', textContent: s.label }),
        el('span', { className: 'd', textContent: s.lines.length + ' lines' }),
        el('span', { className: 'pill' + (done ? ' done' : ''), textContent: done ? 'Take ✓' : 'No take' }));
      const go = () => { if (mode === 'idle' || mode === 'review') { discard(); select(i); window.scrollTo({ top: 0, behavior: 'smooth' }); } };
      li.onclick = go; li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
      return li;
    }));
  }

  function select(i) {
    cur = i; store.set('sec.' + ed.id, String(i));
    const s = ed.sections[i];
    $('#secname').textContent = `${s.id} · ${s.label}`;
    setLine(0); drawSections(); controls(); msg('');
  }

  function setLine(k) {
    const L = ed.sections[cur].lines.map(x => Array.isArray(x) ? x[1] : x);
    line = Math.max(0, Math.min(k, L.length - 1));
    $('#prev').textContent = L[line - 1] || '';
    $('#line').textContent = L[line] || '';
    $('#next').textContent = L[line + 1] || '';
    $('#next2').textContent = L[line + 2] || '';
    $('#lineno').textContent = `line ${line + 1} of ${L.length}`;
  }

  function controls() {
    const c = $('#controls'), B = (t, cls, fn, dis) => el('button', { className: cls, textContent: t, onclick: fn, disabled: !!dis });
    const s = ed && ed.sections[cur], last = s && line >= s.lines.length - 1;
    $('#prompt').classList.toggle('live', mode === 'rec');
    const k = [];
    if (mode === 'idle') {
      k.push(B(takes[s.id] ? '● Record again' : '● Record', 'rec', startTake));
      k.push(B('‹ Line', 'ghost', () => setLine(line - 1), line === 0));
      k.push(B('Line ›', 'ghost', () => setLine(line + 1), last));
      k.push(B('Next chunk ›', 'ghost', () => select(cur + 1), cur >= ed.sections.length - 1));
    } else if (mode === 'count') k.push(B('Cancel', 'ghost', () => { stopAll(); select(cur); }));
    else if (mode === 'rec') {
      k.push(B('↺ Again', 'ghost', again));
      k.push(last ? B('■ Done', 'rec', stopTake) : B('Next line ▸', 'primary', next));
      if (!last) k.push(B('■ Stop', 'ghost', stopTake));
    } else if (mode === 'review') {
      k.push(B('▶ Play back', 'ghost', playback));
      k.push(B('↺ Redo chunk', 'ghost', () => { discard(); startTake(); }));
      k.push(B('⇪ Upload take', 'primary', upload));
    } else if (mode === 'upload') k.push(B('Uploading…', 'ghost', null, true));
    c.replaceChildren(...k);
  }

  // ---------------------------------------------------------------- recording
  // Raw capture through Web Audio, written as a 16-bit mono WAV (MediaRecorder returned no data on iPhone).
  function wav(bufs, rate) {
    const n = bufs.reduce((a, b) => a + b.length, 0);
    const dv = new DataView(new ArrayBuffer(44 + n * 2));
    const str = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    str(36, 'data'); dv.setUint32(40, n * 2, true);
    let o = 44;
    for (const b of bufs) for (let i = 0; i < b.length; i++) { const x = Math.max(-1, Math.min(1, b[i])); dv.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2; }
    return new Blob([dv.buffer], { type: 'audio/wav' });
  }
  const now = () => rec ? rec.got / rec.ac.sampleRate : 0;     // seconds into the take, on the WAV's own clock

  async function startTake() {
    msg('');
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !navigator.mediaDevices) { msg('This browser can’t record audio. Try Safari or Chrome.', true); return; }
    const ac = new AC();                                 // created inside the tap so iOS lets it run
    ac.resume().catch(() => {});
    try {
      if (!stream) stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) { ac.close(); msg('Microphone blocked. Allow mic access for this site in your browser settings.', true); return; }
    try { wake = navigator.wakeLock ? await navigator.wakeLock.request('screen') : null; } catch (e) { wake = null; }
    const src = ac.createMediaStreamSource(stream), proc = ac.createScriptProcessor(4096, 1, 1);
    rec = { ac, bufs: [], got: 0, stop: () => { try { src.disconnect(); proc.disconnect(); } catch (e) {} ac.close().catch(() => {}); } };
    proc.onaudioprocess = e => {
      const d = e.inputBuffer.getChannelData(0);
      let m = 0; for (let i = 0; i < d.length; i += 16) { const v = Math.abs(d[i]); if (v > m) m = v; }
      level = m;
      if (mode === 'rec' && rec) { rec.bufs.push(new Float32Array(d)); rec.got += d.length; if (m > peak) peak = m; }
    };
    src.connect(proc); proc.connect(ac.destination);   // output stays silent; the connection keeps it running
    setLine(0); marks = [];
    mode = 'count'; controls();
    const cd = $('#count'); cd.hidden = false;
    for (const n of [3, 2, 1]) { if (mode !== 'count') { cd.hidden = true; return; } cd.textContent = n; await new Promise(r => setTimeout(r, 800)); }
    cd.hidden = true; if (mode !== 'count') return;
    await ac.resume().catch(() => {});
    peak = 0; mode = 'rec'; controls(); $('#recdot').hidden = false;
    cancelAnimationFrame(raf);
    const tick = () => { $('#rectime').textContent = fmt(now()) + ' ' + '▮'.repeat(Math.min(5, Math.ceil(level * 12))).padEnd(5, '▯'); raf = requestAnimationFrame(tick); };
    tick();
  }

  function next() {
    if (mode !== 'rec') return;
    const L = ed.sections[cur].lines.length;
    marks.push({ t: +now().toFixed(2), line, kind: 'next' });
    if (line < L - 1) { setLine(line + 1); controls(); } else stopTake();
  }
  function again() {
    if (mode !== 'rec') return;
    marks.push({ t: +now().toFixed(2), line, kind: 'again' });
    const p = $('#line'); p.style.opacity = '0.35'; setTimeout(() => { p.style.opacity = ''; }, 180);
    msg(`Line ${line + 1} again. The flubbed try gets cut in post.`);
  }

  async function stopTake() {
    if (!rec) return;
    const r = rec, rate = r.ac.sampleRate, dur = now();
    if (!marks.length || marks[marks.length - 1].kind !== 'next' || marks[marks.length - 1].line !== line)
      marks.push({ t: +dur.toFixed(2), line, kind: 'stop' });
    rec = null; r.stop(); cancelAnimationFrame(raf);
    $('#recdot').hidden = true; releaseMic();
    if (wake) { try { wake.release(); } catch (e) {} wake = null; }
    if (r.got < rate * 0.5) { take = null; mode = 'idle'; setLine(0); controls(); msg(`No audio came through (${(r.got / rate).toFixed(1)} s). Tap Record to try again.`, true); return; }
    const agains = marks.filter(m => m.kind === 'again').length;
    take = { blob: wav(r.bufs, rate), dur: r.got / rate, marks, agains };
    mode = 'review'; setLine(0); controls();
    const quiet = peak < 0.02;
    msg(`Take: ${fmt(take.dur)}${agains ? `, ${agains} line${agains > 1 ? 's' : ''} redone` : ''}` +
        (quiet ? '. It sounds nearly silent: check the mic isn’t covered.' : '. Play it back, redo, or upload.'), quiet);
  }

  function releaseMic() { if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } }

  // ---------------------------------------------------------------- playback (audio only)
  aud.addEventListener('error', () => { if (take) msg(`Playback failed (code ${aud.error ? aud.error.code : '?'}). You can still upload.`, true); });
  aud.addEventListener('ended', () => msg('Done playing. Redo the chunk or upload it.'));
  function playback() {
    if (!take) return;
    if (aud.src) URL.revokeObjectURL(aud.src);
    aud.src = URL.createObjectURL(take.blob);
    msg('Playing your take…');
    const p = aud.play();
    if (p) p.catch(err => msg(`Playback blocked (${err && err.name || 'error'}). Check the silent switch and tap Play back again.`, true));
  }
  function discard() { aud.pause(); take = null; if (mode === 'review') mode = 'idle'; controls(); }

  async function upload() {
    if (!take) return;
    mode = 'upload'; controls(); msg('Uploading to GitHub…');
    try {
      await uploadTake(ed, ed.sections[cur], take);
      takes[ed.sections[cur].id] = {}; take = null; mode = 'idle';
      if (cur < ed.sections.length - 1) { select(cur + 1); msg('Uploaded ✓ Next chunk is up.'); }
      else { drawSections(); controls(); msg('Uploaded ✓ That was the last chunk. Tell Claude to build the voiceover.'); }
    } catch (e) { mode = 'review'; controls(); msg(e.message, true); }
  }

  function stopAll() {
    cancelAnimationFrame(raf);
    if (rec) { rec.stop(); rec = null; }
    aud.pause(); releaseMic();
    $('#count').hidden = true; $('#recdot').hidden = true;
    take = null; mode = 'idle'; msg('');
    if (wake) { try { wake.release(); } catch (e) {} wake = null; }
  }

  // tap the prompt = next line; keyboard: Space / → next, ← / Backspace again
  $('#prompt').addEventListener('click', e => { if (mode === 'rec') next(); });
  document.addEventListener('keydown', e => {
    if (mode !== 'rec' || e.target.closest('input,dialog')) return;
    if (e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); next(); }
    if (e.key === 'ArrowLeft' || e.key === 'Backspace') { e.preventDefault(); again(); }
  });

  // ---------------------------------------------------------------- settings
  const dlg = $('#settings');
  $('#gear').onclick = () => { const c = cfg(); $('#s-token').value = c.token; $('#s-repo').value = c.repo; $('#s-branch').value = c.branch; $('#s-msg').textContent = ''; dlg.showModal(); };
  const save = () => { store.set('token', $('#s-token').value.trim()); store.set('repo', $('#s-repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '')); store.set('branch', $('#s-branch').value.trim() || 'vo-inbox'); };
  $('#setform').addEventListener('submit', () => { save(); if (ed) refreshTakes(); });
  $('#s-test').onclick = async () => {
    save(); const c = cfg(); $('#s-msg').textContent = 'Checking…';
    try {
      await gh('/branches/' + encodeURIComponent(c.branch));
      $('#s-msg').textContent = '✓ Can read. Checking write…';
      const path = 'vo-inbox/.booth-write-test';
      const res = await gh('/contents/' + enc(path), { method: 'PUT', body: JSON.stringify({ message: 'Booth write test', content: btoa('ok'), branch: c.branch }) });
      await gh('/contents/' + enc(path), { method: 'DELETE', body: JSON.stringify({ message: 'Booth write test (cleanup)', sha: res.content.sha, branch: c.branch }) });
      $('#s-msg').textContent = `✓ Can read and write ${c.repo} @ ${c.branch}.`;
    } catch (e) { $('#s-msg').textContent = e.message; }
  };
  $('#s-clear').onclick = () => { ['token', 'repo', 'branch'].forEach(k => store.set(k, '')); $('#s-token').value = ''; $('#s-repo').value = ''; $('#s-msg').textContent = 'Forgotten on this device.'; };

  // ---------------------------------------------------------------- routing
  function route() { if (mode === 'rec') return; const id = decodeURIComponent(location.hash.slice(1)); id ? showEdition(id) : showList(); }
  window.addEventListener('hashchange', route);
  $('#home').onclick = e => { e.preventDefault(); if (mode === 'rec') return; location.hash = ''; };
  route();
})();
