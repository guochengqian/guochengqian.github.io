/* EgoPlay deck: slide engine, one three.js scene (the film strips on the Task slide) and the event timelines that follow
   the videos. Plain script, no build step, runs from file://. Same engine as the CanvasComposer deck. */
(() => {
'use strict';
const QS = new URLSearchParams(location.search);
const STILL = QS.has('still');                 // no motion: for screenshots and the PDF backup
if (STILL) document.body.classList.add('still');
const TALK_SECONDS = 10 * 60;

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const stage = $('#stage'), ui = $('#ui');
const slides = $$('.slide');
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/* ───────────────────────────── stage fit ───────────────────────────── */
let fitScale = 1;
function fit() {
  fitScale = Math.min(innerWidth / 1920, innerHeight / 1080);
  stage.style.transform = `translate(${(innerWidth - 1920 * fitScale) / 2}px,${(innerHeight - 1080 * fitScale) / 2}px) scale(${fitScale})`;
  GL.resize();
}

/* ───────────────────────────── WebGL: "when X happens, do Y" as two film strips ─────────────────────────────
   Twelve frames of one real clip. Top strip: the source stream. Bottom strip: the output, which is
   step 0  edited on every frame (a regular prompt),
   step 1  identical to the source until the event has happened, edited afterwards (an event prompt),
   step 2  never edited (the event does not happen),
   step 3  as step 1, but revealed chunk by chunk: the causal variant sees no future frames.
   World units are stage pixels on the z = 0 plane (origin at the stage centre, y up), so DOM labels line up. */
const GL = (() => {
  const E = window.EMB, T = window.THREE, off = { go() {}, resize() {}, replay() {}, ok: false };
  if (!E || !T) { document.body.classList.add('no-gl'); return off; }
  let renderer;
  try { renderer = new T.WebGLRenderer({ canvas: $('#gl'), antialias: true, alpha: true }); }
  catch (e) { document.body.classList.add('no-gl'); return off; }
  renderer.setClearColor(0xffffff, 0);
  const FOV = 30, DIST = 540 / Math.tan(FOV / 2 * Math.PI / 180);
  const camera = new T.PerspectiveCamera(FOV, 16 / 9, 50, 9000); camera.position.z = DIST;
  const scene = new T.Scene(), G = new T.Group(); scene.add(G);
  G.position.set(-150, 30, 0); G.rotation.set(-.1, -.42, 0);

  const N = E.n, FW = 118, FH = FW * E.fh / E.fw, PITCH = 126, ROW = 76, CHUNK = 3;
  const xOf = k => (k - (N - 1) / 2) * PITCH;
  const inEvent = E.frames.map(f => f >= E.before && f < E.before + E.event);
  const edited = E.frames.map(f => f >= E.before + E.event);
  const firstEv = inEvent.indexOf(true), lastEv = inEvent.lastIndexOf(true), firstEd = edited.indexOf(true);

  let dirty = 3;
  const loader = new T.TextureLoader();
  const tex = src => { const t = loader.load(src, () => { dirty = 3; }); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; };
  const atlas = { source: tex(E.source), everywhere: tex(E.everywhere), triggered: tex(E.triggered) };
  const frameGeo = k => { const g = new T.PlaneGeometry(FW, FH), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, (k + uv.getX(i)) / N); return g; };
  let order = 10;
  const pic = (k, map, y) => { const m = new T.Mesh(frameGeo(k), new T.MeshBasicMaterial({ map, transparent: true, depthTest: false, depthWrite: false })); m.position.set(xOf(k), y, 0); m.renderOrder = order++; G.add(m); return m; };
  const flat = (w, h, color, x, y) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false })); m.position.set(x, y, 0); m.renderOrder = order++; G.add(m); return m; };
  const GRAY = new T.Color(0xb9bfc9), ORANGE = new T.Color(0xd95f02);

  // behind the frames: the event window on the source strip, a border per frame, and the line where the edit starts
  const evBand = flat((lastEv - firstEv) * PITCH + FW + 22, FH + 22, 0xeecf12, (xOf(firstEv) + xOf(lastEv)) / 2, ROW);
  const border = []; for (let k = 0; k < N; k++) border.push({ s: flat(FW + 8, FH + 8, 0xb9bfc9, xOf(k), ROW), o: flat(FW + 8, FH + 8, 0xb9bfc9, xOf(k), -ROW) });
  const trigger = flat(5, 2 * ROW + FH + 60, 0xd95f02, xOf(firstEd) - PITCH / 2, 0);
  const src = [], out = [];
  for (let k = 0; k < N; k++) { src.push(pic(k, atlas.source, ROW)); out.push({ s: pic(k, atlas.source, -ROW), e: pic(k, atlas.everywhere, -ROW), t: pic(k, atlas.triggered, -ROW) }); }

  // DOM labels that ride on the strips
  const tags = $$('#gl-labels span'), v3 = new T.Vector3();
  const top = ROW + FH / 2 + 22, bottom = -ROW - FH / 2 - 22;
  const anchors = [[xOf(0) - FW / 2, top, 0, 1], [xOf(0) - FW / 2, bottom, 0, 0], [(xOf(firstEv) + xOf(lastEv)) / 2, top, .5, 1], [xOf(firstEd) - PITCH / 2 + 10, bottom, 0, 0], [xOf(N / 2), bottom, .5, 0], [xOf(N / 2), bottom, .5, 0]];

  const STEPS = [{ wE: 1, wT: 0, ev: 0, neg: 0, causal: 0 }, { wE: 0, wT: 1, ev: 1, neg: 0, causal: 0 }, { wE: 0, wT: 0, ev: 0, neg: 1, causal: 0 }, { wE: 0, wT: 1, ev: 1, neg: 0, causal: 1 }];
  const cur = Object.assign({ vis: 0 }, STEPS[0]), tgt = Object.assign({}, cur);
  const shown = new Array(N).fill(1);            // per-frame reveal for the causal step
  let last = performance.now(), tc = 0, on = false;

  function go(name, step, instant) {
    const was = on; on = name === 'task';
    Object.assign(tgt, on ? STEPS[Math.min(step, STEPS.length - 1)] : {}, { vis: on ? 1 : 0 });
    if (instant || STILL || (!was && cur.vis < .02)) { const v = cur.vis; Object.assign(cur, tgt); if (!instant && !STILL) cur.vis = v; }
    if (tgt.causal > .5 && cur.causal < .5) tc = 0;
    dirty = 3;
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    let moving = false;
    for (const k in tgt) { const d = tgt[k] - cur[k]; if (Math.abs(d) < 1e-3) { cur[k] = tgt[k]; continue; } moving = true; cur[k] += d * (1 - Math.exp(-dt * (k === 'vis' ? 7 : 4.2))); }
    // causal: chunks arrive one at a time, hold, then start over
    let arrived = N;
    if (cur.causal > .5) { if (STILL) arrived = 3 * CHUNK; else { tc += dt; arrived = Math.min(N, (Math.floor((tc % 8.4) / 1.2) + 1) * CHUNK); } }
    for (let k = 0; k < N; k++) { const want = k < arrived ? 1 : 0, d = want - shown[k]; if (Math.abs(d) > .002) { shown[k] += d * (STILL ? 1 : 1 - Math.exp(-dt * 9)); moving = true; } else shown[k] = want; }
    const live = cur.vis > .003;
    if (!moving && !(live && cur.causal > .5 && !STILL)) { if (dirty <= 0) return; dirty--; }
    const a = cur.vis;
    for (let k = 0; k < N; k++) {
      const sk = shown[k], ed = clamp(cur.wE + cur.wT * (edited[k] ? 1 : 0));
      src[k].material.opacity = a * (.3 + .7 * sk);
      out[k].s.material.opacity = a * sk; out[k].e.material.opacity = a * sk * cur.wE; out[k].t.material.opacity = a * sk * cur.wT;
      border[k].s.material.opacity = a * (.3 + .7 * sk); border[k].o.material.opacity = a * (.12 + .88 * sk);
      border[k].o.material.color.copy(GRAY).lerp(ORANGE, ed * sk);
    }
    evBand.material.opacity = a * cur.ev; trigger.material.opacity = a * cur.wT * .9;
    renderer.render(scene, camera);
    const alpha = [a, a, a * cur.ev, a * cur.wT, a * cur.neg, a * cur.wE];
    G.updateMatrixWorld(true);
    tags.forEach((el, n) => {
      el.style.opacity = alpha[n]; if (alpha[n] < .01) return;
      const [x, y, ax, ay] = anchors[n]; v3.set(x, y, 0).applyMatrix4(G.matrixWorld).project(camera);
      el.style.transform = `translate(${(v3.x * .5 + .5) * 1920}px,${(-v3.y * .5 + .5) * 1080}px) translate(${-ax * 100}%,${-ay * 100}%)`;
    });
  }
  function resize() { renderer.setPixelRatio(clamp(fitScale * (window.devicePixelRatio || 1), 1, 2.5)); renderer.setSize(1920, 1080, false); dirty = 3; }
  requestAnimationFrame(frame);
  return { go, resize, ok: true, replay() { tc = 0; dirty = 3; } };
})();

/* ───────────────────────────── event timelines ─────────────────────────────
   <div class="tl" data-video="id" data-b data-e data-a> draws unchanged | event | edit segments (in frames) and a playhead that
   follows the video. Its closest .cell (title preview) gets class "on" while the playhead is in the edited part. */
const timelines = $$('.tl').map(el => {
  const b = +el.dataset.b, e = +el.dataset.e, a = +el.dataset.a, n = b + e + a;
  el.innerHTML = `<i class="b" style="width:${b / n * 100}%"></i><i class="e" style="width:${e / n * 100}%"></i><i class="a" style="width:${a / n * 100}%"></i><u></u>`;
  return { el, head: $('u', el), video: document.getElementById(el.dataset.video), from: a ? (b + e) / n : 2, cell: el.closest('.cell'), slide: el.closest('.slide') };
});
function tickTimelines() {
  requestAnimationFrame(tickTimelines);
  for (const t of timelines) {
    if (!t.slide.classList.contains('active') || !t.video || !t.video.duration) continue;
    const p = clamp(t.video.currentTime / t.video.duration);
    t.head.style.left = (p * 100) + '%';
    if (t.cell) t.cell.classList.toggle('on', p >= t.from);
  }
}
requestAnimationFrame(tickTimelines);

/* ───────────────────────────── engine ───────────────────────────── */
let cur = 0, step = 0, t0 = null, notesOn = false, clockOn = false, overOn = false, helpOn = false, presenter = null;
const maxStep = s => s._max ??= Math.max(+(s.dataset.steps || 0), ...$$('[data-step]', s).map(e => +e.dataset.step));
const notesOf = s => ($('.notes', s)?.textContent || '').trim();
const seek = (v, t) => { const set = () => { try { v.currentTime = t; } catch (e) {} }; v.readyState ? set() : v.addEventListener('loadedmetadata', set, { once: true }); };

function show(instant) {
  const s = slides[cur];
  slides.forEach((x, k) => x.classList.toggle('active', k === cur));
  for (const el of $$('[data-step]', s)) el.classList.toggle('on', step >= +el.dataset.step && (el.dataset.until === undefined || step <= +el.dataset.until));
  for (const el of $$('[data-at]', s)) for (const pair of el.dataset.at.split(',')) { const [cls, n] = pair.split(':'); el.classList.toggle(cls, step >= +n); }
  // a video plays only while it is on screen: on its slide, and in a visible step
  for (const v of $$('video')) {
    const st = v.closest('[data-step]'), mine = s.contains(v) && (!st || st.classList.contains('on'));
    if (mine && !v._on) { v._on = true; if (STILL) seek(v, +(v.dataset.still || 3)); else { seek(v, 0); v.play().catch(() => {}); } }
    if (!mine && v._on) { v._on = false; v.pause(); }
  }
  $('#chrome').classList.toggle('hide', s.dataset.chrome === 'off');
  $('#pg').textContent = String(cur + 1).padStart(2, '0') + ' / ' + slides.length;
  $('#bar').style.width = (cur / (slides.length - 1) * 100) + '%';
  GL.go(s.dataset.gl, step, instant);
  const h = '#s' + (cur + 1) + (step ? '-' + step : '');
  try { history.replaceState(null, '', h); } catch (e) { try { location.hash = h; } catch (e2) {} }
  drawUI();
}
function next() { if (t0 === null) t0 = Date.now(); if (step < maxStep(slides[cur])) step++; else if (cur < slides.length - 1) { cur++; step = 0; } show(); }
function back() { if (step > 0) step--; else if (cur > 0) { cur--; step = maxStep(slides[cur]); } show(); }
function jump(k, st = 0) { cur = clamp(k, 0, slides.length - 1); step = clamp(st, 0, maxStep(slides[cur])); show(true); }
function fromHash() { const m = /^#s(\d+)(?:-(\d+))?$/.exec(location.hash || ''); if (m) { cur = clamp(+m[1] - 1, 0, slides.length - 1); step = clamp(+(m[2] || 0), 0, maxStep(slides[cur])); } }

/* ───────────────────────────── presenter UI ───────────────────────────── */
const clockText = () => { if (t0 === null) return '0:00'; const e = Math.floor((Date.now() - t0) / 1000); return Math.floor(e / 60) + ':' + String(e % 60).padStart(2, '0'); };
const isOver = () => t0 !== null && (Date.now() - t0) / 1000 > TALK_SECONDS;
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
let toastT = 0, toastMsg = '';
function toast(m) { toastMsg = m; clearTimeout(toastT); toastT = setTimeout(() => { toastMsg = ''; drawUI(); }, 2400); drawUI(); }
function drawUI() {
  const s = slides[cur], st = maxStep(s);
  let h = '';
  if (clockOn && !notesOn) h += `<div class="clock${isOver() ? ' over' : ''}">${clockText()} · ${cur + 1}/${slides.length}</div>`;
  if (notesOn) h += `<div class="notesbar"><p>${esc(notesOf(s))}</p><div class="meta"><b class="${isOver() ? 'over' : ''}">${clockText()}</b><br>slide ${cur + 1} / ${slides.length}${st ? '<br>step ' + (step + 1) + ' / ' + (st + 1) : ''}<br>next: ${esc(step < st ? 'next step' : (slides[cur + 1]?.dataset.title || 'end'))}</div></div>`;
  if (helpOn) h += `<div class="help">${[['→ Space PgDn', 'next'], ['← PgUp', 'back'], ['Home / End', 'first / last'], ['F', 'fullscreen'], ['N', 'speaker notes'], ['P', 'presenter window'], ['O', 'overview'], ['C', 'clock'], ['T', 'reset timer'], ['R', 'replay video / animation'], ['M', 'video sound on / off'], ['B', 'black screen']].map(([a, b]) => `<b>${a}</b><span>${b}</span>`).join('')}</div>`;
  if (toastMsg) h += `<div class="toast">${esc(toastMsg)}</div>`;
  if (overOn) h = `<div class="over">${slides.map((x, k) => `<button data-k="${k}" aria-current="${k === cur}"><div class="th">${esc(x.dataset.title || '')}</div><span>${String(k + 1).padStart(2, '0')}${maxStep(x) ? ' · ' + (maxStep(x) + 1) + ' steps' : ''}</span></button>`).join('')}</div>`;
  ui.innerHTML = h;
  if (presenter && !presenter.closed) {
    const d = presenter.document;
    d.getElementById('s').textContent = `${cur + 1} / ${slides.length}` + (st ? `   step ${step + 1} / ${st + 1}` : '') + '   ' + (s.dataset.title || '');
    d.getElementById('n').textContent = notesOf(s);
    d.getElementById('m').textContent = clockText() + '   next: ' + (step < st ? 'next step' : (slides[cur + 1]?.dataset.title || 'end'));
    d.getElementById('m').style.color = isOver() ? '#ff7a6b' : '#a4abb8';
  }
}
function openPresenter() {
  try {
    presenter = window.open('', 'egoplay-presenter', 'width=980,height=640');
    if (!presenter) throw 0;
    presenter.document.open();
    presenter.document.write('<!doctype html><title>Presenter · EgoPlay</title><style>body{margin:0;padding:28px 34px;background:#101218;color:#f2f4f8;font:26px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif}#n{white-space:pre-line;max-width:60ch}#s,#m{color:#a4abb8;font:20px/1.6 ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums;white-space:pre}#m{font-size:30px;margin-top:22px}</style><div id="s"></div><div id="n"></div><div id="m"></div>');
    presenter.document.close();
    presenter.document.onkeydown = onKey;
    drawUI();
  } catch (e) { presenter = null; notesOn = true; toast('No popup here: notes shown below (N hides them)'); }
}
setInterval(() => { if (notesOn || clockOn || (presenter && !presenter.closed)) drawUI(); }, 1000);

// Slides change only on the presenter's keys (or a clicker, which sends PageDown / PageUp). No timer, no mouse click and no
// outside URL change ever moves the deck; videos and animations inside a slide play on their own.
function onKey(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (overOn && k !== 'Escape' && k !== 'o' && k !== 'O') return;
  if (['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter'].includes(k)) { e.preventDefault(); if (!e.repeat) next(); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) { e.preventDefault(); if (!e.repeat) back(); }
  else if (k === 'Home') jump(0);
  else if (k === 'End') jump(slides.length - 1);
  else if (k === 'f' || k === 'F') { try { (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())?.catch?.(() => toast('Fullscreen is not available here')); } catch (e2) { toast('Fullscreen is not available here'); } }
  else if (k === 'n' || k === 'N') { notesOn = !notesOn; drawUI(); }
  else if (k === 'p' || k === 'P') openPresenter();
  else if (k === 'o' || k === 'O') { overOn = !overOn; drawUI(); }
  else if (k === 'c' || k === 'C') { clockOn = !clockOn; drawUI(); }
  else if (k === 't' || k === 'T') { t0 = null; toast('Timer reset: it starts on the next advance'); }
  else if (k === 'r' || k === 'R') { for (const v of $$('video', slides[cur])) if (v._on) { v.currentTime = 0; v.play().catch(() => {}); } GL.replay(); }
  else if (k === 'm' || k === 'M') { const vs = $$('video', slides[cur]).filter(v => v._on); if (vs.length) { const to = !vs[0].muted; vs.forEach(v => { v.muted = to; }); toast(to ? 'Sound off' : 'Sound on'); } }
  else if (k === '.' || k === 'b' || k === 'B') document.body.classList.toggle('black');
  else if (k === '?' || k === 'h' || k === 'H') { helpOn = !helpOn; drawUI(); }
  else if (k === 'Escape') { overOn = helpOn = false; drawUI(); }
}
addEventListener('keydown', onKey);
ui.addEventListener('click', e => { const b = e.target.closest('button[data-k]'); if (b) { overOn = false; jump(+b.dataset.k); } });
let idleT = 0;
addEventListener('pointermove', () => { document.body.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => document.body.classList.add('idle'), 2500); });
addEventListener('resize', fit);
// A phone or tablet has no keys, so there a tap is the key: right two thirds = next, left third = back.
const TOUCH = matchMedia('(pointer: coarse)').matches;
if (TOUCH) addEventListener('click', e => { if (overOn || e.target.closest('a,button')) return; (e.clientX < innerWidth / 3) ? back() : next(); });

fromHash(); fit(); show(true);
window.__deck = { next, back, jump, slides, get cur() { return cur; }, get step() { return step; }, maxStep, GL };
const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
fontsReady.then(() => { window.ready = true; });
if (location.protocol !== 'file:' && !STILL) toast(TOUCH ? 'Tap right for next, left for back' : 'Use ← → to move · ? for all keys');
})();
