/* CanvasComposer deck: slide engine + the three.js scenes. Plain script, no build step, runs from file://. */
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
const fmt = n => Math.round(n).toLocaleString('en-US');

/* ───────────────────────────── stage fit ───────────────────────────── */
let fitScale = 1;
function fit() {
  fitScale = Math.min(innerWidth / 1920, innerHeight / 1080);
  stage.style.transform = `translate(${(innerWidth - 1920 * fitScale) / 2}px,${(innerHeight - 1080 * fitScale) / 2}px) scale(${fitScale})`;
  GL.resize();
}

/* ───────────────────────────── WebGL scenes ─────────────────────────────
   World units are stage pixels on the z = 0 plane (origin at the stage centre, y up), so DOM and 3D line up.
   One object is reused across slides: the multi-reference canvas (a background plus four RGBA subjects, each on
   its own sheet), and a token cloud that the sheets turn into. */
const GL = (() => {
  const E = window.EMB, T = window.THREE, off = { go() {}, resize() {}, ok: false };
  if (!E || !T) { document.body.classList.add('no-gl'); return off; }
  let renderer;
  try { renderer = new T.WebGLRenderer({ canvas: $('#gl'), antialias: true, alpha: true }); }
  catch (e) { document.body.classList.add('no-gl'); return off; }
  renderer.setClearColor(0xffffff, 0);
  const FOV = 30, DIST = 540 / Math.tan(FOV / 2 * Math.PI / 180);
  const camera = new T.PerspectiveCamera(FOV, 16 / 9, 50, 9000); camera.position.z = DIST;
  const scene = new T.Scene(), G = new T.Group(); scene.add(G);
  const CW = E.cw, CH = E.ch, N = E.layers.length;

  // textured planes: element 0 is the optional background, 1..N the subjects
  const loader = new T.TextureLoader();
  const tex = src => { const t = loader.load(src, () => { dirty = 3; }); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; };
  const plane = new T.PlaneGeometry(CW, CH);
  // The subjects are stored left to right, so that when the sheets fan out nobody hides behind anybody. Which one is
  // painted over which (what you see in the flat collage) is a separate rank, 'draw': the index carries no depth order.
  const paint = k => k ? (E.layers[k - 1].draw ?? k - 1) + 1 : 0;
  const imgs = [E.bg, ...E.layers.map(l => l.src)].map((src, k) => {
    const m = new T.Mesh(plane, new T.MeshBasicMaterial({ map: tex(src), transparent: true, depthTest: false, depthWrite: false }));
    m.renderOrder = paint(k) * 2 + 1; G.add(m); return m;
  });
  // the "sheet" of glass each element lives on: a faint fill and a blue frame
  const sheetMat = () => new T.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uA: { value: 1 }, uT: { value: new T.Vector2(3.2 / CW, 3.2 / CH) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec2 vUv; uniform float uA; uniform vec2 uT; void main(){ vec2 e=min(vUv,1.-vUv); float b=step(min(e.x/uT.x,e.y/uT.y),1.); gl_FragColor=vec4(.44,.64,.93,(b*.95+(1.-b)*.07)*uA); }'
  });
  const sheets = imgs.map((_, k) => { const m = new T.Mesh(plane, sheetMat()); m.renderOrder = paint(k) * 2; G.add(m); return m; });

  // token cloud: one quad per latent token of every subject, plus one block of "noisy latents"
  const GW = E.gw, GH = E.gh, PER = GW * GH;
  const grids = E.layers.map(l => Uint8Array.from(atob(l.grid), c => c.charCodeAt(0)));
  const COUNT = PER * N + PER;
  const aCell = new Float32Array(COUNT * 2), aLayer = new Float32Array(COUNT), aCol = new Float32Array(COUNT * 4),
        aSeq = new Float32Array(COUNT * 2), aRnd = new Float32Array(COUNT * 2);
  let rs = 7; const rnd = () => (rs = (rs * 16807) % 2147483647) / 2147483647;
  // where kept tokens land when they are concatenated (stage px -> world)
  const SEQ = { x: 150, y: 366, cell: 9, cols: 59 }, NOISE = { x: 150, y: 696, cell: 5.5 };
  let kept = 0, i = 0;
  for (let l = 0; l < N; l++) for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++, i++) {
    const p = (y * GW + x) * 4, g = grids[l], a = g[p + 3] / 255, keep = a > 0.5;
    aCell[i * 2] = x; aCell[i * 2 + 1] = y; aLayer[i] = l + 1;
    aCol[i * 4] = keep ? g[p] / 255 / a : 0; aCol[i * 4 + 1] = keep ? g[p + 1] / 255 / a : 0; aCol[i * 4 + 2] = keep ? g[p + 2] / 255 / a : 0; aCol[i * 4 + 3] = keep ? 1 : 0;
    if (keep) { aSeq[i * 2] = SEQ.x + (kept % SEQ.cols + .5) * SEQ.cell - 960; aSeq[i * 2 + 1] = 540 - (SEQ.y + (Math.floor(kept / SEQ.cols) + .5) * SEQ.cell); kept++; }
    aRnd[i * 2] = rnd(); aRnd[i * 2 + 1] = rnd();
  }
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++, i++) {      // noisy latents, element index 0
    aCell[i * 2] = x; aCell[i * 2 + 1] = y; aLayer[i] = 0; aCol[i * 4 + 3] = 2;
    aSeq[i * 2] = NOISE.x + (x + .5) * NOISE.cell - 960; aSeq[i * 2 + 1] = 540 - (NOISE.y + (y + .5) * NOISE.cell);
    aRnd[i * 2] = rnd(); aRnd[i * 2 + 1] = rnd();
  }
  const tg = new T.InstancedBufferGeometry(); tg.index = plane.index;
  tg.setAttribute('position', new T.Float32BufferAttribute([-.5, .5, 0, .5, .5, 0, -.5, -.5, 0, .5, -.5, 0], 3));
  for (const [n, arr, k] of [['aCell', aCell, 2], ['aLayer', aLayer, 1], ['aCol', aCol, 4], ['aSeq', aSeq, 2], ['aRnd', aRnd, 2]]) tg.setAttribute(n, new T.InstancedBufferAttribute(arr, k));
  tg.instanceCount = COUNT;
  const U = { uGroup: { value: new T.Matrix4() }, uDz: { value: 0 }, uGrid: { value: 0 }, uPrune: { value: 0 }, uSeq: { value: 0 }, uTime: { value: 0 },
              uG: { value: new T.Vector2(GW, GH) }, uC: { value: new T.Vector2(CW, CH) }, uCells: { value: new T.Vector2(SEQ.cell, NOISE.cell) }, uMid: { value: N / 2 }, uDir: { value: 1 }, uN: { value: N } };
  const tokens = new T.Mesh(tg, new T.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, uniforms: U,
    vertexShader: `
      attribute vec2 aCell, aSeq, aRnd; attribute float aLayer; attribute vec4 aCol;
      uniform mat4 uGroup; uniform float uDz, uGrid, uPrune, uSeq, uTime, uMid, uDir, uN; uniform vec2 uG, uC, uCells;
      varying vec4 vCol; varying vec2 vQ;
      float ease(float t){ return t*t*(3.-2.*t); }
      void main(){
        vQ = position.xy;
        vec2 cs = uC/uG;
        vec3 lp = vec3((aCell.x+.5)*cs.x - uC.x*.5 + position.x*cs.x*.84, uC.y*.5 - (aCell.y+.5)*cs.y + position.y*cs.y*.84, ((uDir < 0. ? uN + 1. - aLayer : aLayer)-uMid)*uDz);
        vec3 wp = (uGroup*vec4(lp,1.)).xyz;
        float a = uGrid;
        vec3 c = aCol.rgb;
        if (aCol.a < .5) {                       // transparent token: pruned
          float tp = clamp(uPrune*1.7 - aRnd.x*.7, 0., 1.);
          wp.y -= 820.*tp*tp; wp.x += (aRnd.y-.5)*160.*tp; wp.z += (aRnd.y-.5)*200.*tp;
          c = vec3(.80,.83,.88); a *= .62*(1.-tp*tp);
        } else {                                 // kept, or a noisy latent: joins the sequence
          float ts = ease(clamp(uSeq*1.7 - aRnd.x*.7, 0., 1.));
          bool noise = aCol.a > 1.5;
          vec3 target = vec3(aSeq + position.xy*(noise ? uCells.y : uCells.x)*.86, 0.);
          if (noise) { wp = target; float n = fract(sin(dot(aCell, vec2(12.9898,78.233)) + floor(uTime*7.+aRnd.x*7.)*1.37)*43758.5453); c = vec3(.50+.42*n); a = ease(clamp(uSeq*2.-1., 0., 1.)); }
          else { wp = mix(wp, target, ts); wp.z += sin(ts*3.14159)*260.*(.4+aRnd.y); }
        }
        vCol = vec4(c, a);
        gl_Position = projectionMatrix*viewMatrix*vec4(wp,1.);
      }`,
    fragmentShader: 'varying vec4 vCol; varying vec2 vQ; void main(){ if(vCol.a<.004) discard; gl_FragColor=vCol; }'
  }));
  tokens.frustumCulled = false; tokens.renderOrder = 50; scene.add(tokens);

  /* cross-reference training (slide 8). Two source photos of one scene tilt and come apart into their segments
     (background, left person, right person). Then one segment per element is sampled, each person from a different
     photo, and fitted to that person's box in the target on the multi-reference canvas. Plays once when shown. */
  const XR = (() => {
    const X = window.EMB_XR; if (!X) return null;
    const RX = -.14, RY = .75, D = 108, DC = 84, WS = 280, WC = 400, HC = WC * X.target.h / X.target.w;
    const C = [[288, 524], [288, 780], [740, 652]];              // stage centres: source 1, source 2, the canvas
    const unit = new T.PlaneGeometry(1, 1), eul = new T.Euler(), off = new T.Vector3();
    const items = [];
    // one key per phase: c = which centre, x y z = offset inside that stack, w h = size, a = image alpha, f = frame alpha, tilt
    const add = (src, keys) => {
      const it = { keys, img: null, frame: new T.Mesh(unit, sheetMat()) };
      if (src) { it.img = new T.Mesh(unit, new T.MeshBasicMaterial({ map: tex(src), transparent: true, depthTest: false, depthWrite: false })); it.img.renderOrder = 200 + items.length * 2; scene.add(it.img); }
      it.frame.renderOrder = 201 + items.length * 2; scene.add(it.frame); items.push(it); return it;
    };
    const K = o => Object.assign({ c: 0, x: 0, y: 0, z: 0, w: WS, h: WS, a: 1, f: 0, tilt: 1 }, o);
    // where a full-frame cut-out must sit on the canvas so that the person's box lands on the target's box
    const fit = (s, box, tb) => {
      const f = Math.min((tb[2] - tb[0]) * WC / ((box[2] - box[0]) * WC), (tb[3] - tb[1]) * HC / ((box[3] - box[1]) * WC * s.h / s.w));
      const w = WC * f, h = w * s.h / s.w;
      return { w, h, x: ((tb[0] + tb[2]) / 2 - .5) * WC - ((box[0] + box[2]) / 2 - .5) * w, y: (.5 - (tb[1] + tb[3]) / 2) * HC - (.5 - (box[1] + box[3]) / 2) * h };
    };
    const seg = {};
    X.sources.forEach((s, k) => {
      const h = WS * s.h / s.w;
      [['bg', s.bg, -1], ['L', s.L, 0], ['R', s.R, 1]].forEach(([n, src, di]) => {
        const picked = (k === 0 && n !== 'R') || (k === 1 && n === 'R');
        seg[n + k] = { h, di };
        add(src, [K({ c: k, h, tilt: 0 }), K({ c: k, h, z: di * D, f: 1 }), K({ c: k, h, z: di * D, f: .45, a: picked ? .16 : .5 })]);
      });
      // the untouched photo sits on top at first, so the scene opens on a plain photograph, and fades as the segments part
      add(s.photo, [K({ c: k, h, tilt: 0 }), K({ c: k, h, z: -D, a: 0 }), K({ c: k, h, z: -D, a: 0 })]);
    });
    // the canvas: three empty sheets, then the sampled segments fly in (background and left person from photo 1, right person from photo 2)
    const s1 = X.sources[0], s2 = X.sources[1], fl = fit(s1, s1.boxL, X.target.boxL), fr = fit(s2, s2.boxR, X.target.boxR);
    const flyer = (src, k, n, to) => {
      const from = { c: k, h: seg[n + k].h, z: seg[n + k].di * D, a: 0 };
      add(null, [K({ c: 2, w: WC, h: HC, z: to.z, a: 0 }), K({ c: 2, w: WC, h: HC, z: to.z, a: 0 }), K({ c: 2, w: WC, h: HC, z: to.z, a: 0, f: 1 })]);
      add(src, [K(from), K(from), K(Object.assign({ c: 2 }, to))]);
    };
    flyer(s1.bg, 0, 'bg', { w: WC, h: HC, z: -DC });
    flyer(s1.L, 0, 'L', { w: fl.w, h: fl.h, x: fl.x, y: fl.y, z: 0 });
    flyer(s2.R, 1, 'R', { w: fr.w, h: fr.h, x: fr.x, y: fr.y, z: DC });

    let on = false, xa = 0, xt = 0, shown = false;
    const ease = u => u * u * (3 - 2 * u), mix = (a, b, u) => a + (b - a) * u;
    const END = 5.0;
    function tick(dt) {
      if (STILL) { xa = on ? 1 : 0; xt = END; }
      else { xa += ((on ? 1 : 0) - xa) * (1 - Math.exp(-dt * 7)); if (on) xt = Math.min(END, xt + dt); }
      const busy = Math.abs((on ? 1 : 0) - xa) > .002 || (on && xt < END && !STILL);
      if (xa < .003 && !on) { if (!shown) return false; shown = false; for (const it of items) { it.frame.visible = false; if (it.img) it.img.visible = false; } return true; }
      shown = true;
      // 0.6 s still, 1.5 s to come apart, 0.6 s pause, 1.9 s to sample and fit
      const p = xt < .6 ? 0 : xt < 2.1 ? (xt - .6) / 1.5 : xt < 2.7 ? 1 : 1 + Math.min(1, (xt - 2.7) / 1.9);
      const i = Math.min(1, Math.floor(p)), u = ease(p - i), ua = Math.min(1, (p - i) * 3);
      for (const it of items) {
        const A = it.keys[i], B = it.keys[i + 1], tilt = mix(A.tilt, B.tilt, u);
        eul.set(RX * tilt, RY * tilt, 0);
        off.set(mix(A.x, B.x, u), mix(A.y, B.y, u), mix(A.z, B.z, u) + (A.c !== B.c ? Math.sin(u * Math.PI) * 150 : 0)).applyEuler(eul);
        const cx = mix(C[A.c][0], C[B.c][0], u) - 960 + off.x, cy = 540 - mix(C[A.c][1], C[B.c][1], u) + off.y, w = mix(A.w, B.w, u), h = mix(A.h, B.h, u);
        const a = mix(A.a, B.a, ua) * xa, f = mix(A.f, B.f, ua) * xa;
        for (const m of [it.img, it.frame]) { if (!m) continue; m.position.set(cx, cy, off.z); m.rotation.copy(eul); m.scale.set(w, h, 1); }
        if (it.img) { it.img.material.opacity = a; it.img.visible = a > .003; }
        it.frame.material.uniforms.uA.value = f; it.frame.material.uniforms.uT.value.set(2.6 / w, 2.6 / h); it.frame.visible = f > .003;
      }
      return busy;
    }
    for (const it of items) { it.frame.visible = false; if (it.img) it.img.visible = false; }
    return { tick, set(v) { if (v && !on) xt = 0; on = v; }, replay() { if (on) xt = 0; } };
  })();

  /* poses: where the canvas sits for each slide and step */
  const base = { vis: 1, x: 0, y: 0, w: 800, rx: 0, ry: 0, d: 0, frame: 1, subj: 1, bg: 1, sway: 0, grid: 0, prune: 0, seq: 0, dir: 1, tags: 1 };
  const P = (o) => Object.assign({}, base, o);
  const POSES = {
    title:    [P({ x: -470, y: -130, w: 540, rx: -.13, ry: -.5, d: 105, sway: 1, dir: -1, tags: 0 })],
    canvas:   [P({ x: 330, y: -70, w: 900, frame: 0 }),
               P({ x: 380, y: -70, w: 640, rx: -.15, ry: .78, d: 120, sway: .5 }),
               P({ x: 360, y: -70, w: 600, rx: -.2, ry: 1.0, d: 165, sway: 1 })],
    pipeline: [P({ x: -400, y: -130, w: 620, rx: -.16, ry: .8, d: 150, subj: 0, bg: 0, grid: 1 }),
               P({ x: -400, y: -130, w: 620, rx: -.16, ry: .8, d: 150, subj: 0, bg: 0, grid: 1, prune: 1 }),
               P({ x: -400, y: -130, w: 620, rx: -.16, ry: .8, d: 150, subj: 0, bg: 0, grid: 1, prune: 1, seq: 1, frame: 0 })],
    close:    [P({ x: 470, y: -60, w: 620, rx: -.13, ry: -.5, d: 115, sway: 1, dir: -1, tags: 0 })],
  };
  // The title and closing slides replay the pruning by themselves, in a slow loop: the subjects, then their token grids, the transparent
  // tokens fall away, the kept ones hold, and the subjects come back. Seconds within one loop:
  const LOOP = { period: 13, tokens: 3.5, prune: 5, back: 10.5 };
  let sName = '', ct = 0;
  const HIDDEN = { vis: 0 };
  const LIN = { grid: 1.1, prune: 2.4, seq: 2.6 };            // seconds for a 0..1 progress; everything else eases exponentially
  const cur = P({ vis: 0 }), tgt = Object.assign({}, cur);
  let dirty = 3, last = performance.now(), t = 0;
  const jtags = $$('#jtags span'), v3 = new T.Vector3();

  function go(name, step, instant) {
    const list = POSES[name];
    Object.assign(tgt, list ? list[Math.min(step, list.length - 1)] : HIDDEN);
    if (!list) { tgt.grid = 0; }                               // tokens leave with the slide
    if (name !== sName) { sName = name; ct = 0; }
    if (XR) XR.set(name === 'training' && step >= 1);
    if (instant || STILL || cur.vis < .02 && cur.grid < .02) {  // nothing on screen: appear in place, do not fly in
      const v = cur.vis; Object.assign(cur, tgt); if (!instant && !STILL) cur.vis = v;
    }
    dirty = 3;
  }
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(.05, (now - last) / 1000); last = now; if (!STILL) t += dt;
    if ((sName === 'close' || sName === 'title') && !STILL) {
      ct += dt; const u = ct % LOOP.period, tok = u > LOOP.tokens && u < LOOP.back;
      tgt.subj = tgt.bg = tok ? 0 : 1; tgt.grid = tok ? 1 : 0;
      if (u > LOOP.prune && u < LOOP.back) tgt.prune = 1;
      else if (cur.grid < .01) cur.prune = tgt.prune = 0;       // reset out of sight, so pruned tokens never fly back up
    }
    let moving = false;
    for (const k in tgt) {
      const d = tgt[k] - cur[k]; if (Math.abs(d) < 1e-4) { cur[k] = tgt[k]; continue; }
      moving = true;
      if (LIN[k]) cur[k] += Math.sign(d) * Math.min(Math.abs(d), dt / (d < 0 ? LIN[k] * .5 : LIN[k]));
      else cur[k] += d * (1 - Math.exp(-dt * (k === 'vis' ? 7 : 3.4)));
    }
    const live = cur.vis > .003 || cur.grid > .003;
    const animated = live && !STILL && (cur.sway > .01 || cur.seq > .01);     // idle sway, flickering noise
    const xrBusy = XR ? XR.tick(dt) : false;
    if (!moving && !animated && !xrBusy) { if (dirty <= 0) return; dirty--; }
    const s = cur.w / CW, dz = cur.d / s;
    G.position.set(cur.x, cur.y, 0); G.scale.setScalar(s);
    G.rotation.set(cur.rx + Math.cos(t * .45) * .025 * cur.sway, cur.ry + Math.sin(t * .55) * .075 * cur.sway, 0);
    const mid = N / 2;
    imgs.forEach((m, k) => {
      const slot = k && cur.dir < 0 ? N + 1 - k : k;        // dir -1: seen from the other side, so the leftmost subject is the nearest sheet
      m.position.z = sheets[k].position.z = (slot - mid) * dz;
      const a = cur.vis * (k ? cur.subj : cur.bg);
      m.material.opacity = a; m.visible = a > .003;
      const fa = cur.vis * cur.frame * (k ? 1 : cur.bg);
      sheets[k].material.uniforms.uA.value = fa; sheets[k].visible = fa > .003;
    });
    G.updateMatrixWorld(true);
    U.uGroup.value.copy(G.matrixWorld); U.uDz.value = dz; U.uGrid.value = cur.grid; U.uPrune.value = cur.prune; U.uSeq.value = cur.seq; U.uTime.value = t; U.uDir.value = cur.dir;
    tokens.visible = cur.grid > .003;
    renderer.render(scene, camera);
    // "j = k" labels ride on the top-left corner of each subject's sheet while the token grids are shown
    const ja = clamp(cur.grid * 1.4 - .4) * clamp(1 - cur.seq * 4) * cur.tags;
    jtags.forEach((el, n) => {
      el.style.opacity = ja;
      if (ja < .01) return;
      v3.set(-CW / 2, CH / 2, ((cur.dir < 0 ? N - n : n + 1) - mid) * dz).applyMatrix4(G.matrixWorld).project(camera);
      el.style.transform = 'translate(' + ((v3.x * .5 + .5) * 1920) + 'px,' + ((-v3.y * .5 + .5) * 1080) + 'px)';
    });
  }
  function resize() {
    renderer.setPixelRatio(clamp(fitScale * (window.devicePixelRatio || 1), 1, 2.5));
    renderer.setSize(1920, 1080, false); dirty = 3;
  }
  requestAnimationFrame(frame);
  return { go, resize, ok: true, kept, total: PER * N, replay() { if (XR) XR.replay(); if (sName === 'close' || sName === 'title') ct = LOOP.tokens - .3; dirty = 3; } };
})();

/* ───────────────────────────── slide content that is built from data ───────────────────────────── */
// occlusion in the collage, measured on the embedded layout
if (window.EMB) { $('#occ-a').textContent = Math.round(EMB.occlusion[0].pct) + '%'; $('#occ-b').textContent = Math.round(EMB.occlusion[1].pct) + '%'; }

// Table 1, four-person benchmark: [method, ArcFace, HPSv3, VQAScore, ours-win-rate %]
const TABLE = [
  ['CanvasComposer (ours)', .533, 12.5, .840, null],
  ['Nano-Banana', .434, 10.4, .826, 60.6],
  ['UniPortrait', .309, 12.4, .786, 95.6],
  ['Overlay Kontext', .251, 11.2, .828, 93.0],
  ['Qwen-Image-Edit', .223, 13.0, .895, 68.9],
  ['FLUX Kontext', .217, 12.8, .869, 92.2],
  ['OmniGen2', .086, 13.0, .805, 97.8],
  ['ID-Patch', .082, 7.13, .785, 98.0],
  ['UNO', .077, 12.2, .840, 94.3],
];
const BAR_MAX = 500;
$('#chart').innerHTML =
  `<div class="head"><span></span><span><b>Identity similarity</b>ArcFace, higher is better</span><span data-step="1" class="swap"><b>Users prefer ours</b>pairwise win rate of ours against each method, %</span></div>` +
  TABLE.map(([n, arc, hps, vqa, win], k) =>
    `<div class="row${k ? '' : ' ours'}" title="${n}: ArcFace ${arc.toFixed(3)}, HPSv3 ${hps}, VQAScore ${vqa.toFixed(3)}${win ? ', ours preferred in ' + win + '% of comparisons' : ''}">
       <span class="n">${n}</span>
       <span class="tr"><i class="b" data-w="${arc / .6 * BAR_MAX}"></i><span class="v">${arc.toFixed(3)}</span></span>
       <span class="tr swap" data-step="1">${win ? `<i class="b" data-w="${win / 100 * BAR_MAX}" data-at="1"></i><span class="v">${win.toFixed(1)}</span>` : '<span class="ref">reference</span>'}</span>
     </div>`).join('') +
  `<i class="tie" data-step="1"><span>50% = tie</span></i>`;

/* ───────────────────────────── engine ───────────────────────────── */
let cur = 0, step = 0, t0 = null, notesOn = false, clockOn = false, overOn = false, helpOn = false, presenter = null;
const maxStep = s => s._max ??= Math.max(+(s.dataset.steps || 0), ...$$('[data-step]', s).map(e => +e.dataset.step));
const notesOf = s => ($('.notes', s)?.textContent || '').trim();
let tokTween = 0;
// a <video data-rate="2"> plays at twice its recorded speed
const setRate = v => { const r = +v.dataset.rate || 1; v.defaultPlaybackRate = r; v.playbackRate = r; };

function show(instant) {
  const s = slides[cur];
  slides.forEach((x, k) => x.classList.toggle('active', k === cur));
  for (const el of $$('[data-step]', s)) {
    const on = step >= +el.dataset.step && (el.dataset.until === undefined || step <= +el.dataset.until);
    el.classList.toggle('on', on);
  }
  for (const im of $$('img[data-shift]', s)) im.style.transform = step >= 1 ? `translateY(${im.dataset.shift})` : 'none';
  for (const b of $$('.b', s)) b.style.width = step >= +(b.dataset.at || 0) ? b.dataset.w + 'px' : '0';
  for (const x of slides) if (x !== s) { for (const b of $$('.b', x)) b.style.width = '0'; }
  // videos play only on their slide
  for (const v of $$('video')) {
    const mine = s.contains(v);
    if (mine && v._on !== cur) { v._on = cur; if (STILL) { const tt = v.dataset.hold !== undefined ? 20.5 : 5.2, set = () => { v.currentTime = tt; }; v.readyState ? set() : v.addEventListener('loadedmetadata', set, { once: true }); } else { try { v.currentTime = 0; } catch (e) {} setRate(v); v.play().catch(() => {}); } }
    if (!mine) { v._on = null; v.pause(); }
  }
  // token counter
  cancelAnimationFrame(tokTween);
  const tok = $('#tok');
  if (s.id === 'pipeline' && step === 1 && !STILL && !instant) {
    const a = performance.now(); tok.textContent = '16,384';
    const run = now => { const p = clamp((now - a - 500) / 1900); tok.textContent = fmt(16384 + (2200 - 16384) * (1 - Math.pow(1 - p, 3))); if (p < 1) tokTween = requestAnimationFrame(run); };
    tokTween = requestAnimationFrame(run);
  } else tok.textContent = s.id === 'pipeline' && step >= 1 ? '2,200' : '16,384';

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
function toast(m) { toastMsg = m; clearTimeout(toastT); toastT = setTimeout(() => { toastMsg = ''; drawUI(); }, 1800); drawUI(); }
function drawUI() {
  const s = slides[cur], st = maxStep(s);
  let h = '';
  if (clockOn && !notesOn) h += `<div class="clock${isOver() ? ' over' : ''}">${clockText()} · ${cur + 1}/${slides.length}</div>`;
  if (notesOn) h += `<div class="notesbar"><p>${esc(notesOf(s))}</p><div class="meta"><b class="${isOver() ? 'over' : ''}">${clockText()}</b><br>slide ${cur + 1} / ${slides.length}${st ? '<br>step ' + (step + 1) + ' / ' + (st + 1) : ''}<br>next: ${esc(step < st ? 'next step' : (slides[cur + 1]?.dataset.title || 'end'))}</div></div>`;
  if (helpOn) h += `<div class="help">${[['→ Space PgDn', 'next'], ['← PgUp', 'back'], ['Home / End', 'first / last'], ['F', 'fullscreen'], ['N', 'speaker notes'], ['P', 'presenter window'], ['O', 'overview'], ['C', 'clock'], ['T', 'reset timer'], ['B', 'black screen'], ['R', 'replay video / animation']].map(([a, b]) => `<b>${a}</b><span>${b}</span>`).join('')}</div>`;
  if (toastMsg) h += `<div class="toast">${esc(toastMsg)}</div>`;
  if (overOn) h = `<div class="over">${slides.map((x, k) => `<button data-k="${k}" aria-current="${k === cur}"><div class="th">${esc(x.dataset.title || '')}</div><span>${String(k + 1).padStart(2, '0')}${maxStep(x) ? ' · ' + (maxStep(x) + 1) + ' steps' : ''}</span></button>`).join('')}</div>`;
  ui.innerHTML = h;
  if (presenter && !presenter.closed) {
    const d = presenter.document, st2 = maxStep(s);
    d.getElementById('s').textContent = `${cur + 1} / ${slides.length}` + (st2 ? `   step ${step + 1} / ${st2 + 1}` : '') + '   ' + (s.dataset.title || '');
    d.getElementById('n').textContent = notesOf(s);
    d.getElementById('m').textContent = clockText() + '   next: ' + (step < st2 ? 'next step' : (slides[cur + 1]?.dataset.title || 'end'));
    d.getElementById('m').style.color = isOver() ? '#ff7a6b' : '#a4abb8';
  }
}
function openPresenter() {
  try {
    presenter = window.open('', 'canvascomposer-presenter', 'width=980,height=640');
    if (!presenter) throw 0;
    presenter.document.open();
    presenter.document.write('<!doctype html><title>Presenter · CanvasComposer</title><style>body{margin:0;padding:28px 34px;background:#101218;color:#f2f4f8;font:26px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif}#n{white-space:pre-line;max-width:60ch}#s,#m{color:#a4abb8;font:20px/1.6 ui-monospace,Menlo,monospace;font-variant-numeric:tabular-nums;white-space:pre}#m{font-size:30px;margin-top:22px}</style><div id="s"></div><div id="n"></div><div id="m"></div>');
    presenter.document.close();
    presenter.document.onkeydown = onKey;
    drawUI();
  } catch (e) { presenter = null; notesOn = true; toast('No popup here: notes shown below (N hides them)'); }
}
setInterval(() => { if (notesOn || clockOn || (presenter && !presenter.closed)) drawUI(); }, 1000);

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
  else if (k === 'r' || k === 'R') { for (const v of $$('video', slides[cur])) { v.currentTime = 0; setRate(v); v.play().catch(() => {}); } GL.replay?.(); }
  else if (k === '.' || k === 'b' || k === 'B') document.body.classList.toggle('black');
  else if (k === '?' || k === 'h' || k === 'H') { helpOn = !helpOn; drawUI(); }
  else if (k === 'Escape') { overOn = helpOn = false; drawUI(); }
}
addEventListener('keydown', onKey);
ui.addEventListener('click', e => { const b = e.target.closest('button[data-k]'); if (b) { overOn = false; jump(+b.dataset.k); } });
// Slides change only on the presenter's keys (or a clicker, which sends PageDown / PageUp). No timer, no mouse click
// and no outside URL change ever moves the deck; animations inside a slide may play on their own.
let idleT = 0;
addEventListener('pointermove', () => { document.body.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => document.body.classList.add('idle'), 2500); });
addEventListener('resize', fit);
// A phone or tablet has no keys, so there a tap is the key: right two thirds = next, left third = back.
// With a mouse (the presenting laptop) a click still does nothing.
const TOUCH = matchMedia('(pointer: coarse)').matches;
if (TOUCH) addEventListener('click', e => { if (overOn || e.target.closest('a,button')) return; (e.clientX < innerWidth / 3) ? back() : next(); });

fromHash(); fit(); show(true);
window.__deck = { next, back, jump, slides, get cur() { return cur; }, get step() { return step; }, maxStep, GL };
const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
fontsReady.then(() => { window.ready = true; });
// when the deck is opened from a website (not the local file used on stage), say once how to move through it
if (location.protocol !== 'file:' && !STILL) toast(TOUCH ? 'Tap right for next, left for back' : 'Use ← → to move · ? for all keys');
})();
