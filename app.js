// CLAW voiceover booth. Static page: no third-party code. The GitHub token is kept in this
// device's localStorage and sent only to api.github.com (the page's CSP allows nothing else).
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
      if (r.status === 401) throw new Error('GitHub rejected the token (expired or mistyped). Update it in Settings.');
      if (r.status === 403) throw new Error('The token can’t write here. It needs Contents: Read and write on ' + c.repo + '.');
      if (r.status === 404) throw new Error('Not found: check the repo name, and that the ' + c.branch + ' branch exists.');
      throw new Error('GitHub ' + r.status + (m ? ': ' + m : ''));
    }
    return r.status === 204 ? null : r.json();
  }
  const enc = s => s.split('/').map(encodeURIComponent).join('/');
  async function listTakes(id) {
    const c = cfg(); if (!c.token || !c.repo) return null;
    const r = await gh('/contents/' + enc('vo-inbox/' + id) + '?ref=' + encodeURIComponent(c.branch), { allow404: true });
    const m = {}; (Array.isArray(r) ? r : []).forEach(f => { if (f.type === 'file') m[f.name.replace(/\.[^.]+$/, '')] = f; });
    return m;
  }
  const b64 = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
  async function uploadTake(ed, sec, blob, ext, durS) {
    const c = cfg();
    const path = `vo-inbox/${ed.id}/${sec.id}.${ext}`;
    const existing = await gh('/contents/' + enc(path) + '?ref=' + encodeURIComponent(c.branch), { allow404: true });
    await gh('/contents/' + enc(path), { method: 'PUT', body: JSON.stringify({
      message: `VO take: ${ed.id} / ${sec.id} (${fmt(durS)})`, content: await b64(blob), branch: c.branch,
      ...(existing && existing.sha ? { sha: existing.sha } : {}) }) });
    // one take per section: remove an older take saved in another format
    const all = await listTakesRaw(ed.id);
    for (const f of all) if (f.name !== `${sec.id}.${ext}` && f.name.replace(/\.[^.]+$/, '') === sec.id)
      await gh('/contents/' + enc(f.path), { method: 'DELETE', body: JSON.stringify({ message: `VO take: drop old ${f.name}`, sha: f.sha, branch: c.branch }) });
  }
  async function listTakesRaw(id) {
    const r = await gh('/contents/' + enc('vo-inbox/' + id) + '?ref=' + encodeURIComponent(cfg().branch), { allow404: true });
    return Array.isArray(r) ? r : [];
  }

  // ---------------------------------------------------------------- state
  const vid = $('#vid');
  let editions = [], ed = null, cur = 0, takes = {}, mode = 'idle';   // idle | count | rec | review | upload
  let stream = null, rec = null, chunks = [], recStart = 0, take = null, raf = 0, wake = null;

  function msg(t, err) { const m = $('#msg'); m.textContent = t || ''; m.className = 'msg' + (err ? ' err' : ''); }

  // ---------------------------------------------------------------- views
  async function showList() {
    stopAll(); ed = null;
    $('#ed-view').hidden = true; $('#list-view').hidden = false;
    const box = $('#editions');
    try {
      editions = await (await fetch('editions.json', { cache: 'no-store' })).json();
    } catch (e) { box.replaceChildren(el('p', { className: 'dim', textContent: 'Could not load editions.json.' })); return; }
    if (!editions.length) { box.replaceChildren(el('p', { className: 'dim', textContent: 'No editions waiting. New ones land here after each build.' })); return; }
    box.replaceChildren(...editions.map(e => {
      const pill = el('span', { className: 'pill', textContent: e.sections + ' sections' });
      const a = el('a', { className: 'card', href: '#' + e.id },
        pill, el('div', { className: 't', textContent: e.title }),
        el('div', { className: 'm', textContent: [e.window, fmt(e.total)].filter(Boolean).join(' · ') }));
      listTakes(e.id).then(m => { if (!m) return; const n = Object.keys(m).length; pill.textContent = `${n} of ${e.sections} recorded`; if (n >= e.sections) pill.classList.add('done'); }).catch(() => {});
      return a;
    }));
  }

  async function showEdition(id) {
    stopAll();
    $('#list-view').hidden = true; $('#ed-view').hidden = false;
    try { ed = await (await fetch(`editions/${encodeURIComponent(id)}/edition.json`, { cache: 'no-store' })).json(); }
    catch (e) { ed = null; $('#edtitle').textContent = 'Edition not found'; return; }
    vid.src = `editions/${encodeURIComponent(id)}/${ed.video}`;
    $('#edtitle').textContent = ed.title;
    $('#edsub').textContent = [ed.window, fmt(ed.total), ed.sections.length + ' sections'].filter(Boolean).join(' · ');
    const saved = +store.get('sec.' + id) || 0;
    cur = Math.min(saved, ed.sections.length - 1);
    takes = {};
    drawSections(); select(cur, false); controls();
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
        el('span', { className: 'd', textContent: '~' + fmt(s.dur) }),
        el('span', { className: 'pill' + (done ? ' done' : ''), textContent: done ? 'Take ✓' : 'No take' }));
      const go = () => { if (mode === 'idle' || mode === 'review') { discard(); select(i, true); } };
      li.onclick = go; li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
      return li;
    }));
  }

  function select(i, scroll) {
    cur = i; store.set('sec.' + ed.id, String(i));
    const s = ed.sections[i];
    [...$('#sections').children].forEach((li, k) => li.classList.toggle('on', k === i));
    $('#secname').textContent = `${s.id} · ${s.label} · ~${fmt(s.dur)}`;
    showLine(0);
    const seek = () => { vid.currentTime = s.start + 0.05; };
    vid.readyState >= 1 ? seek() : vid.addEventListener('loadedmetadata', seek, { once: true });
    $('#sprog').style.width = '0';
    controls();
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function lineAt(lt) {
    const L = ed.sections[cur].lines; let k = 0;
    for (let j = 0; j < L.length; j++) if (lt >= L[j][0] - 0.25) k = j;
    return k;
  }
  let shown = -1;
  function showLine(k) {
    if (k === shown) return; shown = k;
    const L = ed.sections[cur].lines;
    $('#line').textContent = L[k] ? L[k][1] : '';
    $('#next').textContent = L[k + 1] ? L[k + 1][1] : '';
  }

  function controls() {
    const c = $('#controls'); const B = (t, cls, fn, dis) => el('button', { className: cls, textContent: t, onclick: fn, disabled: !!dis });
    const s = ed && ed.sections[cur];
    const kids = [];
    if (mode === 'idle') {
      kids.push(B(takes[s.id] ? '● Record again' : '● Record', 'rec', startTake));
      kids.push(B('▶ Watch', 'ghost', () => watch()));
      kids.push(B('Next ›', 'ghost', () => { if (cur < ed.sections.length - 1) select(cur + 1, false); }, cur >= ed.sections.length - 1));
    } else if (mode === 'count') kids.push(B('Cancel', 'ghost', () => { stopAll(); select(cur, false); }));
    else if (mode === 'rec') kids.push(B('■ Stop', 'rec', stopTake));
    else if (mode === 'review') {
      kids.push(B('▶ Play back', 'ghost', playback));
      kids.push(B('↺ Redo', 'ghost', () => { discard(); startTake(); }));
      kids.push(B('⇪ Upload take', 'primary', upload));
    } else if (mode === 'upload') kids.push(B('Uploading…', 'ghost', null, true));
    c.replaceChildren(...kids);
  }

  // ---------------------------------------------------------------- playback loop
  function loop() {
    const s = ed.sections[cur]; const lt = vid.currentTime - s.start;
    showLine(lineAt(lt));
    $('#sprog').style.width = Math.min(100, Math.max(0, 100 * lt / s.dur)) + '%';
    if (mode === 'rec') $('#rectime').textContent = fmt((performance.now() - recStart) / 1000) + ' ' + '▮'.repeat(Math.min(5, Math.ceil(level * 12))).padEnd(5, '▯');
    if (mode === 'review' && take && !aud.paused) {      // playback: the picture follows the take
      const v0 = s.start + 0.05, want = v0 + (aud.currentTime - take.sync);
      if (want < v0) { if (!vid.paused) vid.pause(); if (!vid.seeking && Math.abs(vid.currentTime - v0) > 0.1) vid.currentTime = v0; }
      else if (want < s.start + s.dur - 0.05) {
        if (vid.paused) vid.play().catch(() => {});
        if (!vid.seeking && Math.abs(vid.currentTime - want) > 0.2) vid.currentTime = want;
      }
    }
    if (lt >= s.dur - 0.05 && !vid.paused) {
      vid.pause();
      if (mode === 'rec') msg('Section finished. Wrap up your line, then tap Stop.');
    }
    raf = requestAnimationFrame(loop);
  }
  function startLoop() { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); }

  function watch(fromAudio) {
    const s = ed.sections[cur];
    vid.currentTime = s.start + 0.05; shown = -1;
    vid.play().catch(() => msg('Tap Watch again to start the video.', true));
    startLoop();
  }

  // ---------------------------------------------------------------- recording
  // Raw capture, no MediaRecorder: on iPhone, MediaRecorder can hand back zero data while the mic is
  // live (it did, in every format). Instead the mic feeds Web Audio, we keep the raw samples and write
  // a 16-bit mono WAV ourselves. Plays everywhere, and the build pipeline reads it directly.
  const extOf = () => 'wav';
  let level = 0, peak = 0;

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

  async function startTake() {
    msg('');
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC || !navigator.mediaDevices) { msg('This browser can’t record audio. Try Safari or Chrome.', true); return; }
    const ac = new AC();                                  // created inside the tap, so iOS lets it run
    ac.resume().catch(() => {});
    try {
      if (!stream) stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) { ac.close(); msg('Microphone blocked. Allow mic access for this site in your browser settings.', true); return; }
    try { wake = navigator.wakeLock ? await navigator.wakeLock.request('screen') : null; } catch (e) { wake = null; }
    const s = ed.sections[cur];
    vid.pause(); vid.currentTime = s.start + 0.05; shown = -1; showLine(0);
    // wire the mic now (during the countdown) so capture is warm when recording starts
    const src = ac.createMediaStreamSource(stream);
    const proc = ac.createScriptProcessor(4096, 1, 1);
    const bufs = [], syncs = []; let got = 0; const v0 = s.start + 0.05;
    proc.onaudioprocess = e => {
      const d = e.inputBuffer.getChannelData(0);
      let m = 0; for (let i = 0; i < d.length; i += 16) { const v = Math.abs(d[i]); if (v > m) m = v; }
      level = m;
      if (mode === 'rec') {
        bufs.push(new Float32Array(d)); if (m > peak) peak = m;
        // sync probe: how far the take is ahead of the picture (iPhone starts the video late)
        got += d.length;
        if (!vid.paused && !vid.seeking && vid.readyState >= 3) syncs.push(got / ac.sampleRate - (vid.currentTime - v0));
      }
    };
    src.connect(proc); proc.connect(ac.destination);     // output stays silent; the connection keeps it running
    rec = { ac, bufs, syncs, stop: () => { try { src.disconnect(); proc.disconnect(); } catch (e) {} ac.close().catch(() => {}); } };
    mode = 'count'; controls();
    const cd = $('#count'); cd.hidden = false;
    for (const n of [3, 2, 1]) { if (mode !== 'count') { cd.hidden = true; return; } cd.textContent = n; await new Promise(r => setTimeout(r, 850)); }
    cd.hidden = true; if (mode !== 'count') return;
    await ac.resume().catch(() => {});
    peak = 0; recStart = performance.now();
    mode = 'rec'; controls(); $('#recdot').hidden = false;
    vid.play().catch(() => {});
    startLoop();
  }

  async function stopTake() {
    if (!rec) return;
    const r = rec; rec = null;
    mode = 'stopping';
    const track = stream && stream.getAudioTracks()[0];
    const diag = `${track ? 'mic ' + track.readyState + (track.muted ? ', muted' : '') : 'no mic'}, audio ${r.ac.state}, ${r.ac.sampleRate} Hz`;
    const rate = r.ac.sampleRate;
    r.stop();
    const dur = (performance.now() - recStart) / 1000;
    vid.pause(); $('#recdot').hidden = true; releaseMic();
    if (wake) { try { wake.release(); } catch (e) {} wake = null; }
    const samples = r.bufs.reduce((a, b) => a + b.length, 0);
    if (samples < rate * 0.5) {
      take = null; mode = 'idle'; controls();
      msg(`No audio came through (${(samples / rate).toFixed(1)} s captured; ${diag}). Tap Record to try again.`, true);
      return;
    }
    const sv = r.syncs.slice(Math.floor(r.syncs.length * 0.2)).sort((a, b) => a - b);   // skip start-up jitter
    const sync = sv.length ? Math.max(0, sv[Math.floor(sv.length / 2)]) : 0;
    take = { blob: wav(r.bufs, rate), ext: 'wav', dur: samples / rate, sync };
    mode = 'review'; controls();
    const quiet = peak < 0.02;
    msg(`Take: ${fmt(take.dur)}, ${(take.blob.size / 1048576).toFixed(1)} MB` +
        (quiet ? '. It sounds nearly silent: check the mic isn’t covered.' : '. Play it back, redo, or upload.'), quiet);
  }

  // Take playback. iPhone notes: (1) while the mic is open, iOS routes audio to the quiet earpiece,
  // so the mic is released at Stop; (2) a persistent <audio> element, started inside the tap, is the
  // reliable path; the muted video is slaved to the audio clock in loop(), offset by the sync measured while recording.
  const aud = $('#aud');
  aud.addEventListener('ended', () => { vid.pause(); });
  aud.addEventListener('error', () => {
    const e = aud.error; if (!take) return;
    msg(`Playback failed (${e ? 'code ' + e.code : 'unknown'}, ${take.blob.type || 'no type'}, ${(take.blob.size / 1024).toFixed(0)} KB). You can still upload; Claude can check the file.`, true);
  });
  function playback() {
    if (!take) return;
    releaseMic();
    if (aud.src) URL.revokeObjectURL(aud.src);
    aud.src = URL.createObjectURL(take.blob);
    const s = ed.sections[cur];
    vid.pause(); vid.currentTime = s.start + 0.05; shown = -1;
    msg('Playing your take…');
    const p = aud.play();
    if (p) p.catch(err => msg(`Playback blocked (${err && err.name || 'error'}). Check the silent switch is off and tap Play back again.`, true));
    startLoop();
  }

  function releaseMic() { if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } }

  function discard() { aud.pause(); take = null; if (mode === 'review') mode = 'idle'; controls(); }

  async function upload() {
    if (!take) return;
    mode = 'upload'; controls(); msg('Uploading to GitHub…');
    try {
      await uploadTake(ed, ed.sections[cur], take.blob, take.ext, take.dur);
      takes[ed.sections[cur].id] = { name: ed.sections[cur].id + '.' + take.ext };
      take = null; mode = 'idle'; drawSections();
      msg('Uploaded ✓');
      if (cur < ed.sections.length - 1) select(cur + 1, false); else { controls(); msg('Uploaded ✓ That was the last section. Tell Claude to build the voiceover.'); }
    } catch (e) { mode = 'review'; controls(); msg(e.message, true); }
  }

  function stopAll() {
    cancelAnimationFrame(raf);
    if (rec) { try { rec.stop(); } catch (e) {} rec = null; }
    aud.pause(); releaseMic();
    try { vid.pause(); } catch (e) {}
    $('#count').hidden = true; $('#recdot').hidden = true;
    take = null; mode = 'idle'; msg('');
    if (wake) { try { wake.release(); } catch (e) {} wake = null; }
  }

  // ---------------------------------------------------------------- settings
  const dlg = $('#settings');
  $('#gear').onclick = () => { const c = cfg(); $('#s-token').value = c.token; $('#s-repo').value = c.repo; $('#s-branch').value = c.branch; $('#s-msg').textContent = ''; dlg.showModal(); };
  const save = () => { store.set('token', $('#s-token').value.trim()); store.set('repo', $('#s-repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '')); store.set('branch', $('#s-branch').value.trim() || 'vo-inbox'); };
  $('#setform').addEventListener('submit', () => { save(); if (ed) refreshTakes(); });
  $('#s-test').onclick = async () => {
    save(); const c = cfg(); $('#s-msg').textContent = 'Checking…';
    try { await gh('/branches/' + encodeURIComponent(c.branch)); $('#s-msg').textContent = `✓ Can reach ${c.repo} @ ${c.branch}.`; }
    catch (e) { $('#s-msg').textContent = e.message; }
  };
  $('#s-clear').onclick = () => { ['token', 'repo', 'branch'].forEach(k => store.set(k, '')); $('#s-token').value = ''; $('#s-repo').value = ''; $('#s-msg').textContent = 'Forgotten on this device.'; };

  // ---------------------------------------------------------------- routing
  function route() { const id = decodeURIComponent(location.hash.slice(1)); id ? showEdition(id) : showList(); }
  window.addEventListener('hashchange', route);
  $('#home').onclick = e => { e.preventDefault(); if (mode === 'rec') return; location.hash = ''; };
  route();
})();
