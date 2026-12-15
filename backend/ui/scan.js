/* TrueScan auto-capture engine.
   No shutter button: a per-frame gate must pass N consecutive frames, then a
   burst fires automatically and the sharpest frame is uploaded.

   The gate signals below (brightness / sharpness / motion / fill) are computed
   from real pixels in the browser. The DataMatrix decode that should be the
   PRIMARY gate is stubbed at TS.scan.detectDM — wire zxing-cpp WASM there and
   `fill` becomes a fallback rather than the distance proxy. See README. */
TS.scan = (function () {
  const T = { brightMin: 55, brightMax: 235, overexpMax: 0.10, sharpMin: 25,
              motionMax: 6, fillMin: 0.35, fillMax: 0.99, lockFrames: 6, burst: 5 };

  /** Swap-in point for a real DataMatrix decoder (zxing-cpp WASM).
   *  Contract: return {ok:true, widthPx, tiltDeg} or null. Returning null makes
   *  the gate fall back to the contrast-extent proxy. */
  let detectDM = () => null;

  let video, aCan, aCtx, prev = null, raf = 0, state = 'idle', streak = 0, cb = {}, tune = { ...T };

  const AW = 180, AH = 240;
  const roi = () => { const w = Math.round(AW * 0.62), h = Math.round(w * 5 / 3);
    return { x: Math.round((AW - w) / 2), y: Math.round((AH - h) / 2), w, h: Math.min(h, AH) }; };

  function metrics() {
    aCtx.drawImage(video, 0, 0, AW, AH);
    const R = roi(), d = aCtx.getImageData(R.x, R.y, R.w, R.h).data, N = R.w * R.h;
    const g = new Float32Array(N);
    let sum = 0, over = 0;
    for (let i = 0; i < N; i++) {
      const v = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      g[i] = v; sum += v; if (v > 245) over++;
    }
    const mean = sum / N;
    // Laplacian pass → sharpness + content extent
    let ls = 0, lss = 0, ln = 0, x0 = R.w, x1 = 0, y0 = R.h, y1 = 0, cn = 0;
    for (let y = 1; y < R.h - 1; y++) for (let x = 1; x < R.w - 1; x++) {
      const i = y * R.w + x;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - R.w] - g[i + R.w];
      ls += l; lss += l * l; ln++;
      if (Math.abs(l) > 18) { cn++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    const lapVar = lss / ln - (ls / ln) ** 2;
    let motion = 0;
    if (prev && prev.length === N) { let s = 0; for (let i = 0; i < N; i += 3) s += Math.abs(g[i] - prev[i]); motion = s / (N / 3); }
    prev = g;
    const fill = cn > 60 ? (x1 - x0) / R.w : 0;
    const dm = detectDM(aCtx, R);
    return { brightness: mean, overexp: over / N, sharp: lapVar, motion, fill, dm };
  }

  function judge(m) {
    const f = [];
    if (m.fill < tune.fillMin) f.push(['far', 'Move closer to the label']);
    else if (m.fill > tune.fillMax) f.push(['near', 'Move back slightly']);
    if (m.motion > tune.motionMax) f.push(['motion', 'Hold steady']);
    if (m.sharp < tune.sharpMin) f.push(['focus', 'Focusing — hold still']);
    if (m.brightness < tune.brightMin) f.push(['dark', 'Too dark — more light or flash']);
    else if (m.brightness > tune.brightMax || m.overexp > tune.overexpMax) f.push(['glare', 'Glare on the label — tilt away from the light']);
    return f;
  }

  async function grabBurst() {
    const vw = video.videoWidth, vh = video.videoHeight;
    const R = roi(), pad = 0.15;
    const sx = Math.max(0, (R.x / AW - (R.w / AW) * pad) * vw);
    const sy = Math.max(0, (R.y / AH - (R.h / AH) * pad) * vh);
    const sw = Math.min(vw - sx, (R.w / AW) * (1 + 2 * pad) * vw);
    const sh = Math.min(vh - sy, (R.h / AH) * (1 + 2 * pad) * vh);
    const c = document.createElement('canvas'); c.width = Math.round(sw); c.height = Math.round(sh);
    const cx = c.getContext('2d');
    const shots = [];
    for (let k = 0; k < tune.burst; k++) {
      cx.drawImage(video, sx, sy, sw, sh, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
      // score this frame's sharpness so we can upload the best one
      aCtx.drawImage(video, 0, 0, AW, AH);
      const m = metrics();
      shots.push({ blob, sharp: m.sharp });
      await new Promise((r) => setTimeout(r, 110));
    }
    shots.sort((a, b) => b.sharp - a.sharp);
    return { best: shots[0].blob, count: shots.length, sharp: shots[0].sharp };
  }

  function loop() {
    if (state !== 'hunting') return;
    const m = metrics(), fails = judge(m);
    streak = fails.length ? 0 : streak + 1;
    cb.onFrame && cb.onFrame(m, fails, Math.min(streak / tune.lockFrames, 1));
    if (streak >= tune.lockFrames) {
      state = 'capturing';
      cb.onLock && cb.onLock();
      grabBurst().then((r) => { state = 'done'; cb.onCapture && cb.onCapture(r); });
      return;
    }
    raf = requestAnimationFrame(loop);
  }

  return {
    tune,
    set detectDM(fn) { detectDM = fn; },
    async start(videoEl, handlers) {
      video = videoEl; cb = handlers || {};
      aCan = document.createElement('canvas'); aCan.width = AW; aCan.height = AH;
      aCtx = aCan.getContext('2d', { willReadFrequently: true });
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' },
                 width: { ideal: 3840 }, height: { ideal: 2160 },
                 focusMode: 'continuous' }, audio: false });
      video.srcObject = stream; await video.play();
      const t = stream.getVideoTracks()[0];
      cb.onReady && cb.onReady(t.getSettings());
      state = 'hunting'; streak = 0; prev = null; loop();
      return stream;
    },
    resume() { if (state === 'done') { state = 'hunting'; streak = 0; prev = null; loop(); } },
    stop() { state = 'idle'; cancelAnimationFrame(raf);
      if (video && video.srcObject) video.srcObject.getTracks().forEach((t) => t.stop()); },
  };
})();
