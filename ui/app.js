/* TrueScan UI trial — shared runtime.
   Talks to the existing PhoneCDP FastAPI engine through /api (proxied by serve.py).
   MOCK mode fabricates data so every screen is browsable with no backend running. */
const TS = (window.TS = {});

/* ── config ─────────────────────────────────────────── */
TS.cfg = {
  // Default to live when the page is served by the engine itself (same origin,
  // e.g. https://<host>/app/). Served from ui/serve.py on :8002 it defaults to
  // mock so the screens are browsable with no backend. Explicit choice wins.
  get mode() {
    const stored = localStorage.getItem('ts.mode');
    if (stored) return stored;
    return location.pathname.startsWith('/app/') ? 'live' : 'mock';
  },
  set mode(v) { localStorage.setItem('ts.mode', v); },
  api: '/api',
};
TS.isMock = () => TS.cfg.mode === 'mock';

TS.modeSwitch = function (host) {
  const el = document.createElement('div');
  el.className = 'row';
  el.innerHTML = `<span class="mut" style="font-size:12px">data</span>
    <select id="tsmode" style="width:auto;padding:5px 8px">
      <option value="mock">Mock</option><option value="live">Live engine :8000</option></select>`;
  host.appendChild(el);
  const s = el.querySelector('#tsmode');
  s.value = TS.cfg.mode;
  s.onchange = () => { TS.cfg.mode = s.value; location.reload(); };
};

/* ── api ────────────────────────────────────────────── */
async function j(path, opt) {
  const r = await fetch(TS.cfg.api + path, opt);
  if (!r.ok) { let d; try { d = await r.json(); } catch { d = { detail: r.statusText }; } 
    throw Object.assign(new Error('http ' + r.status), { status: r.status, detail: d.detail }); }
  return r.json();
}

TS.api = {
  async stats() { return TS.isMock() ? TS.mock.stats() : j('/results/stats'); },
  async results(n = 50) { return TS.isMock() ? TS.mock.results(n) : j(`/results?limit=${n}`); },
  async patterns() { return TS.isMock() ? TS.mock.patterns() : j('/patterns'); },
  async generate(body) {
    if (TS.isMock()) return TS.mock.generate(body);
    return j('/patterns/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  },
  async verify(blob) {
    if (TS.isMock()) return TS.mock.verify();
    const fd = new FormData();
    fd.append('captured', blob, 'capture.jpg');
    return j('/verify', { method: 'POST', body: fd });
  },
  // No backend collections exist for these yet — always mocked. See README.
  product: (seed) => TS.mock.product(seed),
  recall: (seed) => TS.mock.recall(seed),
};

/* ── mock data ──────────────────────────────────────── */
const rnd = (s) => { let x = s || 1; return () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296; };
TS.mock = {
  stats: () => ({ total_patterns: 4820, total_verifications: 13974,
    verdicts: { authentic: 12610, suspicious: 902, counterfeit: 462 },
    pass_rate: 90.2, avg_confidence: 0.731, avg_markers: 3.8,
    avg_scores: { moire: 0.702, color: 0.815, correlation: 0.664, gradient: 0.788 } }),
  series() {
    const r = rnd(7), out = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(Date.now() - i * 864e5);
      const base = 380 + Math.sin(i / 4) * 90 + r() * 70;
      out.push({ d, total: Math.round(base), failed: Math.round(base * (0.05 + r() * 0.05)) });
    } return out;
  },
  results(n) {
    const r = rnd(11), rows = [], V = ['AUTHENTIC', 'AUTHENTIC', 'AUTHENTIC', 'AUTHENTIC', 'SUSPICIOUS', 'COUNTERFEIT'];
    for (let i = 0; i < n; i++) {
      const v = V[Math.floor(r() * V.length)];
      rows.push({ id: 9000 - i, pattern_id: 100 + Math.floor(r() * 60),
        pattern_serial: 'SN-' + String(1200 + Math.floor(r() * 900)),
        pattern_label: ['GlowLite Face Cream 50g', 'Herb Hair Oil 100ml', 'Turmeric Latte 200g'][Math.floor(r() * 3)],
        verdict: v, confidence: v === 'AUTHENTIC' ? 0.68 + r() * 0.28 : v === 'SUSPICIOUS' ? 0.46 + r() * 0.18 : 0.12 + r() * 0.3,
        scores: { moire: r(), color: r(), correlation: r(), gradient: r() },
        print_size_mm: 7.5, notes: '',
        created_at: new Date(Date.now() - i * 137e5).toISOString() });
    } return { results: rows, total: 13974 };
  },
  patterns() {
    const r = rnd(5), out = [];
    for (let i = 0; i < 12; i++) out.push({ id: 160 - i, seed: Math.floor(r() * 2 ** 31),
      serial_number: 'SN-' + (1400 + i), label: 'GlowLite Face Cream 50g',
      pattern_size: 512, block_size: 16, verification_count: Math.floor(r() * 90),
      created_at: new Date(Date.now() - i * 82e5).toISOString() });
    return out;
  },
  generate: (b) => ({ id: Math.floor(Math.random() * 999), seed: Math.floor(Math.random() * 2 ** 31),
    serial_number: b.serial_number, label: b.label, filename: 'mock.png',
    pattern_size: b.pattern_size, block_size: b.block_size, created_at: new Date().toISOString() }),
  verify() {
    const roll = Math.random(), v = roll < 0.72 ? 'AUTHENTIC' : roll < 0.9 ? 'SUSPICIOUS' : 'COUNTERFEIT';
    const c = v === 'AUTHENTIC' ? 0.70 + Math.random() * 0.25 : v === 'SUSPICIOUS' ? 0.47 + Math.random() * 0.16 : 0.15 + Math.random() * 0.28;
    return new Promise((res) => setTimeout(() => res({
      id: Math.floor(Math.random() * 9e4), pattern_id: 142, pattern_serial: 'SN-1487',
      pattern_label: 'GlowLite Face Cream 50g', verdict: v, confidence: c,
      scores: { moire: 0.4 + Math.random() * 0.5, color: 0.6 + Math.random() * 0.35,
        correlation: 0.4 + Math.random() * 0.45, gradient: 0.55 + Math.random() * 0.4 },
      weights: { moire: 0.65, color: 0.1, correlation: 0.1, gradient: 0.15 },
      seed_recovered: 920789066, print_size_mm: 7.5,
      capture_quality: { mean_brightness: 128.4, laplacian_var: 142.6, bright_fraction: 0.021 },
      retake_requested: false, retake_reasons: [], created_at: new Date().toISOString(),
    }), 900 + Math.random() * 700));
  },
  product: () => ({
    name: 'GlowLite Brightening Face Cream', variant: '50 g jar', brand: 'Aurelia Naturals',
    fssai: '10019011000363', batch: 'AN-2609-B14', mfg: '2026-06-14', exp: '2028-06-13',
    mrp: '₹499', warnings: ['For external use only. Avoid contact with eyes.',
      'Discontinue if irritation occurs. Patch-test before first use.',
      'Store below 30 °C, away from direct sunlight.'],
    demo: { title: 'How to apply', steps: ['Cleanse and pat the skin dry.',
      'Take a pea-sized amount on the fingertip.', 'Dot on forehead, cheeks and chin.',
      'Blend upward in circles until absorbed. Use twice daily.'] },
    coupon: { code: 'GLOW15', text: '15% off your next Aurelia order', expires: '2026-10-31' },
    others: [{ n: 'Aurelia Herb Hair Oil', s: '100 ml' }, { n: 'Aurelia Turmeric Latte Mix', s: '200 g' },
      { n: 'Aurelia Ubtan Face Wash', s: '150 ml' }],
  }),
  recall: () => (Math.random() < 0.18 ? { active: true, authority: 'Brand-issued (Aurelia Naturals)',
    date: '2026-08-28', scope: 'Batch AN-2609-B14',
    msg: 'Voluntary recall for this batch: possible packaging seal defect. Stop use and contact support for a replacement.' } : { active: false }),
  duplicates() {
    const r = rnd(3), out = [];
    for (let i = 0; i < 6; i++) out.push({ seed: 'SN-' + (1500 + Math.floor(r() * 400)),
      scans: 40 + Math.floor(r() * 600), cities: 3 + Math.floor(r() * 18),
      first: new Date(Date.now() - (30 + r() * 90) * 864e5).toISOString().slice(0, 10),
      sev: r() > 0.55 ? 'critical' : 'warn' });
    return out.sort((a, b) => b.scans - a.scans);
  },
  batches() {
    const r = rnd(9), out = [];
    for (let i = 0; i < 7; i++) { const q = 0.72 + r() * 0.27;
      out.push({ id: 'AN-26' + String(9 - i).padStart(2, '0') + '-B' + (10 + i), sku: 'GlowLite Face Cream 50g',
        qty: 500 * (1 + Math.floor(r() * 8)), printer: 'HP Smart Tank 580', stock: r() > .5 ? 'Matte coated label' : 'Plain label',
        qc: q, status: q > 0.88 ? 'passed' : q > 0.8 ? 'review' : 'rejected',
        date: new Date(Date.now() - i * 6 * 864e5).toISOString().slice(0, 10) }); }
    return out;
  },
};

/* ── charts (inline SVG, dataviz reference palette) ──── */
TS.lineChart = function (host, { rows, series, fmtX }) {
  const W = 720, H = 220, P = { t: 12, r: 12, b: 26, l: 40 };
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const max = Math.max(...rows.flatMap((d) => series.map((s) => d[s.key]))) * 1.12;
  const X = (i) => P.l + (i / (rows.length - 1)) * iw;
  const Y = (v) => P.t + ih - (v / max) * ih;
  const ticks = [0, max / 2, max].map((v) => `<g><line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)" stroke-width="1"/>
    <text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${Math.round(v)}</text></g>`).join('');
  const paths = series.map((s) => `<path d="${rows.map((d, i) => (i ? 'L' : 'M') + X(i) + ' ' + Y(d[s.key])).join(' ')}"
      fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
  const xl = [0, Math.floor(rows.length / 2), rows.length - 1].map((i) =>
    `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" font-size="10" fill="var(--muted)">${fmtX(rows[i])}</text>`).join('');
  host.innerHTML = `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}</div>
    <div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="scan volume over time">
      ${ticks}${paths}<line x1="${P.l}" x2="${W - P.r}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--axis)"/>
      <g class="hov"></g>${xl}</svg><div class="tip"></div></div>`;
  const svg = host.querySelector('svg'), tip = host.querySelector('.tip'), hov = host.querySelector('.hov');
  svg.addEventListener('pointermove', (e) => {
    const b = svg.getBoundingClientRect(), px = ((e.clientX - b.left) / b.width) * W;
    const i = Math.max(0, Math.min(rows.length - 1, Math.round(((px - P.l) / iw) * (rows.length - 1))));
    hov.innerHTML = `<line x1="${X(i)}" x2="${X(i)}" y1="${P.t}" y2="${P.t + ih}" stroke="var(--axis)" stroke-width="1"/>` +
      series.map((s) => `<circle cx="${X(i)}" cy="${Y(rows[i][s.key])}" r="4.5" fill="${s.color}" stroke="var(--surface)" stroke-width="2"/>`).join('');
    tip.style.opacity = 1;
    tip.style.left = Math.min(b.width - 150, (X(i) / W) * b.width + 12) + 'px';
    tip.style.top = '6px';
    tip.innerHTML = `<b>${fmtX(rows[i])}</b><br>` + series.map((s) =>
      `<span style="color:${s.color}">■</span> ${s.label} <b class="tnum">${rows[i][s.key]}</b>`).join('<br>');
  });
  svg.addEventListener('pointerleave', () => { tip.style.opacity = 0; hov.innerHTML = ''; });
};

TS.hbars = function (host, rows) {
  const max = Math.max(...rows.map((r) => r.v));
  host.innerHTML = rows.map((r) => `<div class="hbar">
      <span class="row" style="gap:6px;font-size:12.5px"><b style="width:8px;height:8px;border-radius:50%;background:${r.color};display:block"></b>${r.k}</span>
      <span class="track"><span class="fill" style="width:${(r.v / max) * 100}%;background:${r.color}"></span></span>
      <span class="tnum" style="text-align:right;font-weight:650">${r.d}</span></div>`).join('');
};

/* ── shared chrome ──────────────────────────────────── */
TS.chrome = function (active) {
  const nav = [['index.html', 'Home'], ['scanner.html', 'Consumer scan'], ['internal.html', 'Internal'],
    ['brand.html', 'Brand dashboard'], ['mfg.html', 'Manufacturing']];
  const el = document.createElement('div');
  el.className = 'top';
  el.innerHTML = `<a class="brand" href="index.html"><i></i>TrueScan</a>
    <nav>${nav.map(([h, t]) => `<a href="${h}"${h === active ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
    <span class="spacer"></span><span id="modeslot"></span>`;
  document.body.prepend(el);
  TS.modeSwitch(el.querySelector('#modeslot'));
};
TS.fmtDate = (s) => new Date(s).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
TS.pct = (n) => (n * 100).toFixed(1) + '%';
