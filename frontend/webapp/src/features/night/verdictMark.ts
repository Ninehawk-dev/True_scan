/**
 * One verdict mark, attached to <body> rather than to a screen, so it survives the
 * navigation from the wait to the result. Nothing is unmounted in between, so the
 * sweep keeps its phase and the two screens read as one motion.
 *
 * The wait is the first phase of the verdict, not a separate picture: the printed
 * pattern under a sweep, and nothing else. The ring only exists once there is a
 * verdict to state — it draws as the pattern clears.
 *
 * Plain DOM on purpose: this is presentation with no data, and a React element
 * cannot outlive the route that rendered it.
 */

/** Resolve = the pass that clears the pattern, then the ring and the mark. */
export const RESOLVE_MS = 760;
export const COLLAPSE_MS = 620;

type Tone = 'ok' | 'bad';

const DOTS: Array<[number, number]> = [
  [18, 18], [28, 23], [38, 16], [49, 24], [57, 17], [20, 33], [33, 36], [45, 33], [56, 37],
  [24, 47], [36, 50], [48, 45], [58, 50], [19, 57], [31, 60], [44, 58], [54, 61],
];

const SVG = 'http://www.w3.org/2000/svg';
/** The alert glyph is drawn on a 24 grid; the mark is drawn on 80. */
const TRIANGLE_SCALE = 80 / 24;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

/** With Reduce Motion on, the mark is never built: screens that rely on it must say their line themselves. */
export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface Parts {
  root: HTMLDivElement;
  body: HTMLDivElement;
  mark: SVGSVGElement;
  line: HTMLDivElement;
  word: HTMLParagraphElement;
  sub: HTMLParagraphElement;
}

let parts: Parts | null = null;

function build(): Parts {
  const root = el('div', 'night-mark');
  root.setAttribute('aria-hidden', 'true');
  root.dataset.phase = 'hidden';
  root.dataset.tone = 'ok';

  const veil = el('div', 'night-mark-veil');
  const line = el('div', 'night-mark-line');
  const body = el('div', 'night-mark-body');

  const mark = document.createElementNS(SVG, 'svg');
  mark.setAttribute('viewBox', '0 0 80 80');
  mark.setAttribute('class', 'night-mark-glyph');

  // The printed pattern: all there is until a verdict arrives.
  const dots = svgEl('g', { class: 'dots' });
  DOTS.forEach(([x, y]) => {
    const dot = svgEl('rect', { class: 'dot', x: String(x), y: String(y), width: '5', height: '5' });
    dot.style.setProperty('--d', `${((y - 16) / 46) * 1.3}s`);
    dots.appendChild(dot);
  });
  mark.appendChild(dots);

  // Genuine: the ring closes behind the last pass, then the tick strikes.
  mark.appendChild(
    svgEl('circle', {
      class: 'ring', cx: '40', cy: '40', r: '34', fill: 'none',
      'stroke-width': '2.6', transform: 'rotate(-90 40 40)', 'stroke-dasharray': '214',
    }),
  );
  mark.appendChild(
    svgEl('path', {
      class: 'tick', d: 'M28 41.5 36.5 50 53 31', fill: 'none',
      'stroke-width': '4.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': '34',
    }),
  );

  // Could not verify: the badge the app already uses, drawn at the same centre.
  const alert = svgEl('g', { class: 'alert', transform: `scale(${TRIANGLE_SCALE})` });
  alert.appendChild(
    svgEl('path', {
      class: 'tri', pathLength: '100', fill: 'none', 'stroke-width': '2.2',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3',
    }),
  );
  alert.appendChild(svgEl('path', { class: 'bang', d: 'M12 9v4', fill: 'none', 'stroke-width': '2.2', 'stroke-linecap': 'round' }));
  alert.appendChild(svgEl('path', { class: 'bang', d: 'M12 17h.01', fill: 'none', 'stroke-width': '2.2', 'stroke-linecap': 'round' }));
  mark.appendChild(alert);

  const word = el('p', 'night-mark-word');
  const sub = el('p', 'night-mark-sub');
  body.append(mark, word, sub);
  root.append(veil, line, body);
  document.body.appendChild(root);
  return { root, body, mark, line, word, sub };
}

function ensure(): Parts {
  parts ??= build();
  return parts;
}

/** Where the sweep line is right now, as a fraction of the viewport. */
function linePosition(line: HTMLElement): number {
  try {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(line).transform);
    const height = window.innerHeight || 1;
    return Math.min(Math.max(matrix.m42 / height, 0), 1);
  } catch {
    return 0.5;
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Show the pattern and start sweeping it. Safe to call repeatedly. */
export function scan(word: string, sub = ''): void {
  if (reducedMotion()) return;
  const p = ensure();
  p.word.textContent = word;
  p.sub.textContent = sub;
  p.root.dataset.tone = 'ok';
  p.root.dataset.phase = 'scan';
}

/** Change the line of copy without disturbing the motion. */
export function say(word: string, sub = ''): void {
  if (!parts || parts.root.dataset.phase !== 'scan') return;
  parts.word.textContent = word;
  parts.sub.textContent = sub;
}

export function isScanning(): boolean {
  return parts?.root.dataset.phase === 'scan';
}

/**
 * Carry on from wherever the sweep is: one last pass clears the pattern, the ring
 * closes behind it and the mark strikes. Starts cold when nothing was scanning, so a
 * result opened directly still lands.
 */
export async function resolve(tone: Tone, word: string, sub = ''): Promise<void> {
  if (reducedMotion()) return;
  const p = ensure();
  if (p.root.dataset.phase !== 'scan') {
    p.root.dataset.phase = 'scan';
    await new Promise(requestAnimationFrame);
  }
  // The line continues from where it is rather than snapping back to the top.
  p.line.style.setProperty('--from', `${linePosition(p.line) * 100}%`);
  p.root.dataset.tone = tone;
  p.root.dataset.phase = 'resolve';
  p.word.textContent = word;
  p.sub.textContent = sub;
  await wait(RESOLVE_MS);
}

/** Fly the mark into the badge on the screen behind, then get out of the way. */
export async function collapseTo(target: Element | null): Promise<void> {
  if (!parts || parts.root.dataset.phase === 'hidden') return;
  const p = parts;
  if (target) {
    const glyph = p.mark.getBoundingClientRect();
    const to = target.getBoundingClientRect();
    const box = p.body.getBoundingClientRect();
    if (glyph.width && to.width) {
      // The body scales about its own centre, and the glyph sits above that centre,
      // so the offset has to account for where the scale leaves the glyph.
      const scale = to.width / glyph.width;
      const centre = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      const c = centre(box);
      const g = centre(glyph);
      const t = centre(to);
      p.body.style.setProperty('--dx', `${t.x - c.x - scale * (g.x - c.x)}px`);
      p.body.style.setProperty('--dy', `${t.y - c.y - scale * (g.y - c.y)}px`);
      p.body.style.setProperty('--s', String(scale));
    }
  }
  p.root.dataset.phase = 'collapse';
  await wait(COLLAPSE_MS);
  hide();
}

/** Take the mark off screen at once: an error, or leaving the flow. */
export function hide(): void {
  if (!parts) return;
  parts.root.dataset.phase = 'hidden';
  parts.body.style.removeProperty('--dx');
  parts.body.style.removeProperty('--dy');
  parts.body.style.removeProperty('--s');
  parts.line.style.removeProperty('--from');
}
