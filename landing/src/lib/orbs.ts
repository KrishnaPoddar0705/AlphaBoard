/**
 * Thinking orbs on a horizon: the app's own loading orb (thinking-orbs, the same package
 * the Forensics run shows while it works) drawn large and tinted, floating over a plane of
 * dotted rings. Vanilla 2D canvas from `thinking-orbs/engine`, so the site ships no React.
 *
 *   <div data-orb="searching" data-rings="#ff4a1c,#ffb23e,…" data-tint="#ff6a2c">
 *
 * data-orb    the orb state (searching, working, weaving, …), or several, comma-separated,
 *             which it cycles through with a crossfade
 * data-rings  ring colours from the centre outwards; one ring per colour
 * data-spread how many draw rings each colour gets (default 1); the footer uses it for a
 *             dense field, Forensics leaves it at 1 so each ring is one category
 * data-tint   the orb's ink
 * data-dots, data-dot-size   density over the 64px preset (default 8 and 0.4)
 * data-hold, data-fade       seconds each state holds and crossfades (default 7 and 1.6)
 * data-plane="off"           no ring plane: the orb alone, centred, over a soft glow
 * data-scale                 with the plane off, the orb's size as a share of the short side
 *
 * driveOrb(host, pos) hands the state to the page instead of the clock: pos 1.5 is halfway
 * from the second state to the third (the lifecycle stage scrubs it with the scroll).
 *
 * Decorative: the element holds no content and is aria-hidden. Without JS or canvas the
 * dark field behind it simply shows. Reduced motion paints one still frame. Each scene
 * stops drawing while it is off-screen or the tab is hidden.
 */
import { MODE_FRAMES, resolvePreset, paintFrame, type OrbState } from 'thinking-orbs/engine';

interface Rgb { r: number; g: number; b: number }
const rgb = (hex: string): Rgb => {
  const h = hex.replace('#', '').trim();
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};
const css = (c: Rgb, a: number) => `rgba(${c.r},${c.g},${c.b},${a})`;

/** Deterministic jitter, so a ring's dots sit in the same places every frame. */
const hash = (i: number, j: number) => {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * The presets are tuned for a 64px orb; drawn at 500px they read as a scatter. These mirror
 * the package's own `scaleCounts` / `scaleRadii` (not exported from the engine entry): more
 * dots, each one smaller, so the large orb keeps the small one's texture.
 */
type Opts = Record<string, number>;
const PAIRS = [['latRings', 'lonDensity'], ['rings', 'lonDensity'], ['lanes', 'segs']];
const COUNTS = ['orbitN', 'ghostN', 'nodeN', 'strandN', 'signals'];
const RADII = ['rBase', 'rDepth', 'rActive', 'rDot', 'ghostR', 'partR', 'partRDepth', 'nodeR', 'nodeRDepth'];
const ICON = ['iconD']; // the outline's dot density (shaping)
function densify(opts: Opts, count: number, radius: number): Opts {
  const out = { ...opts };
  const done = new Set<string>();
  for (const [a, b] of PAIRS) {
    if (out[a] != null && out[b] != null && !done.has(a)) {
      out[a] = Math.round(out[a] * Math.sqrt(count)); out[b] = Math.round(out[b] * Math.sqrt(count));
      done.add(a); done.add(b);
    }
  }
  for (const k of COUNTS) if (out[k] && !done.has(k)) out[k] = Math.round(out[k] * count);
  for (const k of ICON) if (out[k] != null) out[k] = Math.max(0.02, out[k] * count);
  for (const k of RADII) if (out[k] != null) out[k] *= radius;
  // Ribbon, ring and wave size their dots through this multiplier, not the radius keys.
  out.rSizeMul = (out.rSizeMul ?? 1) * radius;
  return out;
}


/** States the page drives (see driveOrb); absent hosts cycle on the clock. */
const driven = new WeakMap<HTMLElement, number>();
export function driveOrb(host: HTMLElement, pos: number | null): void {
  if (pos == null) driven.delete(host); else driven.set(host, pos);
}

interface Scene { draw: (t: number) => void; resize: () => void }

/** One orb state, resolved and densified for a large canvas. */
interface Look { mode: string; speed: number; opts: Opts; frame: (typeof MODE_FRAMES)[keyof typeof MODE_FRAMES] }

/** Default seconds each state holds, and how long two states crossfade. */
const HOLD = 7;
const FADE = 1.6;

/** Per-state density on top of data-dots: the web's links grow with the square of its nodes. */
const STATE_DOTS: Partial<Record<OrbState, number>> = { connecting: 0.45, solving: 1.1 };

function scene(host: HTMLElement): Scene | null {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  host.appendChild(canvas);

  // data-orb may name several states: the orb moves through them in turn.
  const states = (host.dataset.orb || 'searching').split(',').map((x) => x.trim() as OrbState);
  const tint = rgb(host.dataset.tint || '#ff6a2c');
  const spread = Math.max(1, Number(host.dataset.spread || 1));
  const colours = (host.dataset.rings || '#ff4a1c,#ffb23e,#f1eee0,#7fa6d9')
    .split(',').flatMap((c) => Array.from({ length: spread }, () => rgb(c)));
  const baseDots = Number(host.dataset.dots || 8);
  const baseSize = Number(host.dataset.dotSize || 0.4);
  const hold = Number(host.dataset.hold || HOLD);
  const fadeFor = Number(host.dataset.fade || FADE);
  const plane = host.dataset.plane !== 'off';
  const scale = Number(host.dataset.scale || 0.56);

  let looks: Look[] = [];
  const build = (small: boolean) => {
    // Phones get half the dots: the canvas is smaller and the GPU weaker.
    const k = small ? 0.5 : 1;
    looks = states.map((st) => {
      const { mode, speed, opts } = resolvePreset(st, 64);
      const d = baseDots * k * (STATE_DOTS[st] ?? 1);
      // Fewer, smaller dots would vanish: radius shrinks only with the square root of density.
      const r = baseSize * Math.sqrt(8 / Math.max(2, baseDots * k));
      return { mode, speed, opts: densify(opts as Opts, d, r), frame: MODE_FRAMES[mode] };
    });
  };

  let w = 0, h = 0, dpr = 1;
  const resize = () => {
    // Up to 3x on retina screens, so every dot stays a crisp disc.
    dpr = Math.min(3, window.devicePixelRatio || 1);
    w = host.clientWidth; h = host.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    build(w < 760);
  };

  // Ring dots are bucketed by alpha and filled as one path per bucket: thousands of
  // dots for a few dozen fills, which is what lets the rings run this dense.
  const BUCKETS = 12;
  const paths: Path2D[] = [];
  const ringPass = (cx: number, cy: number, reach: number, inner: number, flat: number, t: number, half: 'far' | 'near') => {
    const n = colours.length;
    // Dots per pixel of ring length; a field of many rings (the footer) spreads them thinner.
    const density = (w < 760 ? 1.1 : 2.4) * Math.min(1, 16 / n);
    for (let i = n - 1; i >= 0; i--) {
      for (let b = 0; b < BUCKETS; b++) paths[b] = new Path2D();
      const f = i / Math.max(1, n - 1);
      const rx = inner + (reach - inner) * Math.pow(f, 1.15);
      const ry = rx * flat;
      const dots = Math.round(90 + rx * density);
      const turn = t * (0.05 + 0.04 * (1 - f)) * (i % 2 ? -1 : 1);
      const fade = 1 - f * 0.5;
      for (let k = 0; k < dots; k++) {
        const a = (k / dots) * Math.PI * 2 + turn + hash(i, k) * 0.012;
        const sin = Math.sin(a);
        if ((half === 'far') !== (sin < 0)) continue;
        const x = cx + Math.cos(a) * rx;
        if (x < -4 || x > w + 4) continue;
        const y = cy + sin * ry + (hash(k, i) - 0.5) * 0.8;
        if (y > h + 4) continue;
        const near = (sin + 1) / 2; // 0 at the back, 1 at the front
        const alpha = (0.22 + near * 0.72) * fade * (0.8 + hash(k, i * 3) * 0.2);
        const r = 0.45 + near * 1.05 * (1 - f * 0.35);
        const p = paths[Math.min(BUCKETS - 1, Math.floor(alpha * BUCKETS))];
        p.moveTo(x + r, y);
        p.arc(x, y, r, 0, Math.PI * 2);
      }
      const c = colours[i];
      for (let b = 0; b < BUCKETS; b++) {
        ctx.fillStyle = css(c, (b + 0.5) / BUCKETS);
        ctx.fill(paths[b]);
      }
    }
  };

  /** Which state holds now and how far into the crossfade to the next: the page's, or the clock's. */
  const phase = (t: number) => {
    const pos = driven.get(host);
    if (pos != null) {
      const p = Math.max(0, Math.min(looks.length - 1, pos));
      const cur = Math.min(looks.length - 1, Math.floor(p));
      return { cur, mix: p - cur };
    }
    const cycle = hold + fadeFor;
    const at = t / cycle;
    const into = (at - Math.floor(at)) * cycle;
    return { cur: Math.floor(at) % looks.length, mix: looks.length > 1 && into > hold ? (into - hold) / fadeFor : 0 };
  };

  const paintOrb = (size: number, t: number) => {
    const { cur, mix } = phase(t);
    const ease = mix * mix * (3 - 2 * mix);
    const paintLook = (l: Look, alpha: number) => {
      if (alpha <= 0.001) return;
      ctx.globalAlpha = alpha;
      paintFrame(ctx, l.frame(size, t * l.speed * 0.55, l.opts as never), true, tint);
      ctx.globalAlpha = 1;
    };
    paintLook(looks[cur], 1 - ease);
    if (ease > 0) paintLook(looks[(cur + 1) % looks.length], ease);
  };

  /** No plane: the orb centred over a soft glow of its own tint. */
  const solo = (t: number) => {
    const cx = w / 2, cy = h / 2;
    const size = Math.min(w, h) * scale;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.95);
    glow.addColorStop(0, css(tint, 0.16));
    glow.addColorStop(0.5, css(tint, 0.05));
    glow.addColorStop(1, css(tint, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.translate(cx - size / 2, cy - size / 2);
    paintOrb(size, t);
    ctx.restore();
  };

  const draw = (t: number) => {
    if (!w || !h) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!plane) { solo(t); return; }

    // The plane: centre on the horizon, rings flattened by the viewing angle.
    const cx = w / 2;
    const cy = h * 0.74;
    const reach = Math.max(w * 0.62, 560);
    const flat = 0.2;
    const inner = Math.min(w, 900) * 0.035;

    // The hot core: a soft light on the plane under the orb.
    const core = colours[0];
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, reach * 0.42);
    glow.addColorStop(0, css(core, 0.34));
    glow.addColorStop(0.45, css(core, 0.1));
    glow.addColorStop(1, css(core, 0));
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(1, flat * 1.6); ctx.translate(-cx, -cy);
    ctx.fillStyle = glow;
    ctx.fillRect(cx - reach, cy - reach, reach * 2, reach * 2);
    ctx.restore();

    // Far halves of the rings, then the orb, then the near halves in front of it.
    ringPass(cx, cy, reach, inner, flat, t, 'far');

    const size = Math.min(h * 0.78, w * 0.62, 560);
    ctx.save();
    ctx.translate(cx - size / 2, cy - size * 0.93);
    paintOrb(size, t);
    ctx.restore();

    ringPass(cx, cy, reach, inner, flat, t, 'near');
  };

  resize();
  return { draw, resize };
}

/**
 * The orb at the app's own scale, on light cards: `<span data-orb-mini="solving" data-size="20">`.
 * Sizes 20 and 64 are the package's tuned presets; anything between borrows the 20 preset.
 */
function mini(host: HTMLElement, still: boolean) {
  const size = Number(host.dataset.size || 20);
  const state = (host.dataset.orbMini || 'solving') as OrbState;
  const { mode, speed, opts } = resolvePreset(state, size >= 64 ? 64 : 20);
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = canvas.height = Math.round(size * dpr);
  canvas.style.width = canvas.style.height = `${size}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  host.appendChild(canvas);
  const draw = (t: number) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    paintFrame(ctx, MODE_FRAMES[mode](size, t * speed, opts), false);
  };
  draw(0.6);
  if (still) return;
  let raf = 0, on = false;
  const loop = () => { draw(performance.now() / 1000); if (on) raf = requestAnimationFrame(loop); };
  // Draws only while it is shown: a hidden row's orb has no layout box.
  new IntersectionObserver(([e]) => {
    on = e.isIntersecting && host.offsetParent !== null;
    cancelAnimationFrame(raf);
    if (on) raf = requestAnimationFrame(loop);
  }).observe(host);
  new MutationObserver(() => {
    const shown = host.offsetParent !== null;
    if (shown && !on) { on = true; raf = requestAnimationFrame(loop); }
    if (!shown) { on = false; cancelAnimationFrame(raf); }
  }).observe(host.closest('li') ?? host, { attributes: true, attributeFilter: ['class'] });
}

/** Replays a Forensics run card each time it comes into view (see ForensicsFrag.astro). */
function replay(card: HTMLElement) {
  const rows = [...card.querySelectorAll<HTMLElement>('[data-check]')];
  const title = card.querySelector<HTMLElement>('[data-run-title]');
  const done = title?.textContent ?? '';
  const running = done.replace('Forensics complete for', 'Running forensics on');
  let timers: number[] = [];
  const reset = () => {
    timers.forEach(clearTimeout); timers = [];
    rows.forEach((r) => { r.classList.remove('is-running'); r.classList.add('is-pending'); });
    if (title) title.textContent = running;
  };
  const play = () => {
    reset();
    rows.forEach((r, i) => {
      timers.push(window.setTimeout(() => { r.classList.remove('is-pending'); r.classList.add('is-running'); }, 500 + i * 1100));
      timers.push(window.setTimeout(() => r.classList.remove('is-running'), 1400 + i * 1100));
    });
    timers.push(window.setTimeout(() => { if (title) title.textContent = done; }, 600 + rows.length * 1100));
  };
  let seen = false;
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting && !seen) { seen = true; play(); }
    if (!e.isIntersecting && seen) { seen = false; timers.forEach(clearTimeout); rows.forEach((r) => r.classList.remove('is-pending', 'is-running')); if (title) title.textContent = done; }
  }, { threshold: 0.4 }).observe(card);
}

export function mountOrbs(root: ParentNode = document): void {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.querySelectorAll<HTMLElement>('[data-orb-mini]').forEach((el) => mini(el, still));
  if (!still) root.querySelectorAll<HTMLElement>('[data-forensics-run]').forEach(replay);
  root.querySelectorAll<HTMLElement>('[data-orb]').forEach((host) => {
    const s = scene(host);
    if (!s) return;
    host.classList.add('is-lit');
    let raf = 0, running = false, visible = false;
    const tick = () => { s.draw(performance.now() / 1000); if (running) raf = requestAnimationFrame(tick); };
    const start = () => { if (running || still) return; running = true; raf = requestAnimationFrame(tick); };
    const stop = () => { running = false; cancelAnimationFrame(raf); };
    const sync = () => (visible && document.visibilityState !== 'hidden' ? start() : stop());
    s.draw(still ? 0.6 : performance.now() / 1000);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); }, { rootMargin: '120px' }).observe(host);
    document.addEventListener('visibilitychange', sync);
    new ResizeObserver(() => { s.resize(); s.draw(still ? 0.6 : performance.now() / 1000); }).observe(host);
  });
}
