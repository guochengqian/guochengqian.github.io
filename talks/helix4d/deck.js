/* Helix4D deck: slide engine, the native bar chart on the numbers slide, the comparison tabs and the demo player.
   Plain script, no build step, runs from file://. Same engine as the CanvasComposer and EgoPlay decks. */
(() => {
'use strict';
const QS = new URLSearchParams(location.search);
const STILL = QS.has('still');                 // no motion: for screenshots and the PDF backup
if (STILL) document.body.classList.add('still');
const TALK_SECONDS = 12 * 60;                  // 10 min of slides plus the 2:18 demo

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const stage = $('#stage'), ui = $('#ui');
const slides = $$('.slide');
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/* ───────────────────────────── stage fit ───────────────────────────── */
function fit() {
  const s = Math.min(innerWidth / 1920, innerHeight / 1080);
  stage.style.transform = `translate(${(innerWidth - 1920 * s) / 2}px,${(innerHeight - 1080 * s) / 2}px) scale(${s})`;
}

/* ───────────────────────────── the numbers slide ─────────────────────────────
   Helix4DBench, Table 1: [method, ULIP-2, ours' win rate against that method in the user study].
   The ULIP-2 axis is zoomed to 0.410-0.466 so the gaps are visible; the zoom is stated on the axis
   and in the source line, and every bar also carries our margin over that method. */
const TABLE = [
  ['Helix4D (ours)', .4600, null],
  ['Mesh4D',         .4353, 79.8],
  ['Motion 3-to-4',  .4331, 80.7],
  ['ActionMesh',     .4226, 89.8],
  ['SS4D',           .4191, 71.2],
  ['ShapeGen4D',     .4169, 67.9],
];
const BAR = 500, A0 = .410, A1 = .466, OURS = TABLE[0][1];
const xOf = v => (v - A0) / (A1 - A0) * BAR;
const chart = document.getElementById('chart');
if (chart) chart.innerHTML =
  `<div class="head"><span></span><span><b>Semantic fidelity</b>ULIP-2, higher is better</span><span data-step="1" class="swap"><b>User study</b>pairwise win rate of ours against each method, %</span></div>` +
  TABLE.map(([n, ulip, win], k) =>
    `<div class="row${k ? '' : ' ours'}" title="${n}: ULIP-2 ${ulip.toFixed(4)}${win ? ', ours preferred in ' + win + '% of comparisons' : ''}">
       <span class="n">${n}</span>
       <span class="tr"><i class="b" data-w="${xOf(ulip)}"></i><span class="v">${ulip.toFixed(4)}</span>${k ? `<span class="d">ours +${((OURS / ulip - 1) * 100).toFixed(1)}%</span>` : ''}</span>
       <span class="tr swap" data-step="1">${win ? `<i class="b" data-w="${win / 100 * BAR}" data-at="1"></i><span class="v">${win.toFixed(1)}</span>` : '<span class="ref">reference</span><b class="pref">Helix4D is preferred</b>'}</span>
     </div>`).join('') +
  `<div class="axis"><span></span><span><u><i class="cut" style="left:-14px"></i><i style="left:0">0.410</i><i style="left:${xOf(.44)}px">0.440</i><i style="left:${BAR}px;transform:translateX(-100%)">0.466</i></u></span>` +
  `<span data-step="1" class="swap"><u><i style="left:0">0</i><i style="left:${BAR / 2}px;transform:translateX(-50%)">50 = tie</i><i style="left:${BAR}px;transform:translateX(-100%)">100</i></u></span></div>` +
  `<i class="tie" data-step="1" style="left:1335px;top:88px;bottom:40px"></i>`;

/* ───────────────────────────── videos ─────────────────────────────
   Every clip ships as .mp4 and .webm, with a .jpg poster and an animated .webp preview. A video is loaded the first
   time it is needed, and if neither codec plays here the preview image takes its place. */
const previewOf = src => src.replace(/\.mp4$/, '-preview.webp');
function source(v) {
  const mp4 = v.dataset.src;
  if (v.canPlayType('video/mp4; codecs="avc1.42E01E"')) return mp4;
  if (v.canPlayType('video/webm; codecs="vp9"')) return mp4.replace(/\.mp4$/, '.webm');
  return mp4;
}
function fallback(v) {
  v.pause(); v.hidden = true;
  const box = v.parentElement;
  let img = $('.fb', box);
  if (!img) { img = document.createElement('img'); img.className = 'fb'; img.alt = v.getAttribute('aria-label') || ''; box.append(img); }
  const want = STILL ? v.poster : previewOf(v.dataset.src);
  if (img.getAttribute('src') !== want) img.src = want;
}
function load(v) {
  if (v.hidden || v.getAttribute('src')) return;
  v.src = source(v); v.load();
}
function reset(v) {                              // a new comparison case, or a replay
  v.pause(); v.hidden = false; v.removeAttribute('src'); delete v.dataset.retried;
  const img = $('.fb', v.parentElement); if (img) img.remove();
}
for (const v of $$('video')) {
  v.addEventListener('error', () => {
    const src = v.getAttribute('src') || '';
    if (src.endsWith('.mp4') && !v.dataset.retried && v.canPlayType('video/webm; codecs="vp9"')) {
      v.dataset.retried = '1'; v.src = src.replace(/\.mp4$/, '.webm'); v.load(); v.play().catch(() => {});
    } else fallback(v);
  });
}
const seek = (v, t) => { const set = () => { try { v.currentTime = t; } catch (e) {} }; v.readyState ? set() : v.addEventListener('loadedmetadata', set, { once: true }); };
function playVideo(v) {
  load(v);
  if (v.hidden) return;
  v.playbackRate = v.defaultPlaybackRate = +v.dataset.rate || 1;
  if (STILL) { seek(v, +(v.dataset.still || 1.5)); return; }
  seek(v, 0);
  v.play().catch(err => { if (err && err.name !== 'AbortError' && !v.error) fallback(v); });
}

/* ───────────────────────────── comparison tabs (slide 2) ───────────────────────────── */
const CASES = { '11': 'fish in glass', 'a306e2ee': 'breaking ship', '05': 'robot in glass' };
function setCase(slide, id) {
  for (const t of $$('[data-case]', slide)) t.setAttribute('aria-pressed', String(t.dataset.case === id));
  for (const v of $$('video[data-method]', slide)) {
    const stem = 'assets/media/' + v.dataset.method + '-' + id;
    reset(v);
    v.dataset.src = stem + '.mp4';
    v.poster = stem + '.jpg';
    v.dataset.rate = v.dataset.method === 'mesh4d_rgb' ? '0.25' : id === 'a306e2ee' ? '1' : '0.5';
    v.setAttribute('aria-label', (v.closest('.vcard').querySelector('.who b')?.textContent || '') + ': ' + CASES[id] + ' example');
    if (slide.classList.contains('active')) playVideo(v);
  }
}
for (const t of $$('[data-case]')) t.addEventListener('click', () => setCase(t.closest('.slide'), t.dataset.case));

/* ───────────────────────────── the demo player (slide 12) ───────────────────────────── */
const demo = $('#demo');
const D = demo && {
  bar: $('.timebar'), play: $('[data-play]'), sound: $('[data-sound]'), full: $('[data-full]'),
  seek: $('#demo-seek'), cur: $('.cur'), dur: $('.dur'), frame: demo.closest('.frame'), scrub: false,
};
const mmss = s => { const v = Math.max(0, Math.floor(s || 0)); return Math.floor(v / 60) + ':' + String(v % 60).padStart(2, '0'); };
function drawDemo() {
  if (!D) return;
  const total = Number.isFinite(demo.duration) && demo.duration > 0 ? demo.duration : +demo.dataset.duration;
  D.seek.max = String(total);
  if (!D.scrub) D.seek.value = String(demo.currentTime || 0);
  D.cur.textContent = mmss(demo.currentTime); D.dur.textContent = mmss(Math.ceil(total));
  D.seek.setAttribute('aria-valuetext', `${D.cur.textContent} of ${D.dur.textContent}`);
  D.play.textContent = demo.paused ? 'Play' : 'Pause';
  D.play.setAttribute('aria-label', demo.paused ? 'Play the demo' : 'Pause the demo');
  D.sound.textContent = demo.muted ? 'Sound off' : 'Sound on';
  D.sound.setAttribute('aria-pressed', String(!demo.muted));
  D.full.textContent = document.fullscreenElement === D.frame ? 'Exit fullscreen' : 'Fullscreen';
}
if (D) {
  D.seek.addEventListener('pointerdown', () => { D.scrub = true; });
  addEventListener('pointerup', () => { D.scrub = false; });
  D.seek.addEventListener('input', () => { try { demo.currentTime = Math.min(+D.seek.value, (demo.duration || +demo.dataset.duration) - .05); } catch (e) {} drawDemo(); });
  D.play.addEventListener('click', () => { demo.paused ? demo.play().catch(() => {}) : demo.pause(); drawDemo(); });
  D.sound.addEventListener('click', () => { demo.muted = !demo.muted; drawDemo(); });
  D.full.addEventListener('click', async () => {
    try { document.fullscreenElement === D.frame ? await document.exitFullscreen() : await D.frame.requestFullscreen(); }
    catch (e) { toast('Fullscreen is not available here'); }
  });
  for (const ev of ['loadedmetadata', 'timeupdate', 'seeked', 'play', 'pause', 'volumechange']) demo.addEventListener(ev, drawDemo);
  document.addEventListener('fullscreenchange', drawDemo);
}

/* ───────────────────────────── engine ───────────────────────────── */
let cur = 0, step = 0, t0 = null, notesOn = false, clockOn = false, overOn = false, helpOn = false, presenter = null;
const maxStep = s => s._max ??= Math.max(+(s.dataset.steps || 0), ...$$('[data-step]', s).map(e => +e.dataset.step));
const notesOf = s => ($('.notes', s)?.textContent || '').trim();

function show(instant) {
  const s = slides[cur];
  slides.forEach((x, k) => x.classList.toggle('active', k === cur));
  for (const el of $$('[data-step]', s)) el.classList.toggle('on', step >= +el.dataset.step && (el.dataset.until === undefined || step <= +el.dataset.until));
  for (const el of $$('[data-at]', s)) for (const pair of el.dataset.at.split(',')) { const [cls, n] = pair.split(':'); el.classList.toggle(cls, step >= +n); }
  // bars grow when their step arrives, and are wound back when the slide is left
  for (const b of $$('.b', s)) b.style.width = step >= +(b.dataset.at || 0) ? b.dataset.w + 'px' : '0';
  for (const x of slides) if (x !== s) for (const b of $$('.b', x)) b.style.width = '0';
  // a video plays only while it is on screen: on its slide, and in a visible step
  for (const v of $$('video')) {
    const st = v.closest('[data-step]'), mine = s.contains(v) && (!st || st.classList.contains('on'));
    if (mine && !v._on) { v._on = true; playVideo(v); }
    if (!mine && v._on) { v._on = false; v.pause(); }
  }
  $('#chrome').classList.toggle('hide', s.dataset.chrome === 'off');
  $('#pg').textContent = String(cur + 1).padStart(2, '0') + ' / ' + slides.length;
  $('#bar').style.width = (cur / (slides.length - 1) * 100) + '%';
  const h = '#s' + (cur + 1) + (step ? '-' + step : '');
  try { history.replaceState(null, '', h); } catch (e) { try { location.hash = h; } catch (e2) {} }
  drawDemo(); drawUI();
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
  if (helpOn) h += `<div class="help">${[['→ Space PgDn', 'next'], ['← PgUp', 'back'], ['Home / End', 'first / last'], ['F', 'fullscreen'], ['N', 'speaker notes'], ['P', 'presenter window'], ['O', 'overview'], ['C', 'clock'], ['T', 'reset timer'], ['R', 'replay the clips'], ['M', 'video sound on / off'], ['1 2 3', 'comparison example'], ['B', 'black screen']].map(([a, b]) => `<b>${a}</b><span>${b}</span>`).join('')}</div>`;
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
    presenter = window.open('', 'helix4d-presenter', 'width=980,height=640');
    if (!presenter) throw 0;
    presenter.document.open();
    presenter.document.write('<!doctype html><title>Presenter · Helix4D</title><style>body{margin:0;padding:28px 34px;background:#101218;color:#f2f4f8;font:26px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif}#n{white-space:pre-line;max-width:60ch}#s,#m{color:#a4abb8;font:20px/1.6 ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums;white-space:pre}#m{font-size:30px;margin-top:22px}</style><div id="s"></div><div id="n"></div><div id="m"></div>');
    presenter.document.close();
    presenter.document.onkeydown = onKey;
    drawUI();
  } catch (e) { presenter = null; notesOn = true; toast('No popup here: notes shown below (N hides them)'); }
}
setInterval(() => { if (notesOn || clockOn || (presenter && !presenter.closed)) drawUI(); }, 1000);
if (D) setInterval(() => { if (slides[cur].contains(demo)) drawDemo(); }, 200);

// Slides change only on the presenter's keys (or a clicker, which sends PageDown / PageUp). No timer, no mouse click and no
// outside URL change ever moves the deck; videos inside a slide loop on their own.
function onKey(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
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
  else if (k === 'r' || k === 'R') { for (const v of $$('video', slides[cur])) if (v._on) playVideo(v); }
  else if (k === 'm' || k === 'M') { const vs = $$('video', slides[cur]).filter(v => v._on); if (vs.length) { const to = !vs[0].muted; vs.forEach(v => { v.muted = to; }); drawDemo(); toast(to ? 'Sound off' : 'Sound on'); } }
  else if ('123'.includes(k)) { const tabs = $$('[data-case]', slides[cur]); if (tabs[+k - 1]) setCase(slides[cur], tabs[+k - 1].dataset.case); }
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
if (TOUCH) addEventListener('click', e => { if (overOn || e.target.closest('a,button,input')) return; (e.clientX < innerWidth / 3) ? back() : next(); });

fromHash(); fit(); show(true);
window.__deck = { next, back, jump, slides, get cur() { return cur; }, get step() { return step; }, maxStep };
const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
fontsReady.then(() => { window.ready = true; });
if (location.protocol !== 'file:' && !STILL) toast(TOUCH ? 'Tap right for next, left for back' : 'Use ← → to move · ? for all keys');
})();
