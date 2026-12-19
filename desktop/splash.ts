import { BACKGROUND } from './policy.ts';

const script = String.raw`
const RH = 15, S = 10, WARP = 450, FLY = 380, SHARP = 750, CONTRAST = 900, HOLD = 1050, BRAKE = 250, EXIT = 450;
const dark = matchMedia('(prefers-color-scheme: dark)').matches;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const grey = dark ? [163, 161, 153] : [107, 106, 98], accent = dark ? [249, 122, 61] : [194, 65, 12];
const [dustEl, logoEl] = document.querySelectorAll('pre');
const word = document.querySelector('p'), stage = document.querySelector('main');
dustEl.textContent = '0'.repeat(100);
const range = document.createRange();
range.selectNodeContents(dustEl);
const CW = range.getBoundingClientRect().width / 100;
const C = Math.ceil(innerWidth / CW), R = Math.ceil(innerHeight / RH);
const ox = innerWidth / 2 - 32 * S, oy = innerHeight / 2 - 20 - 33 * S;
const cx = innerWidth / 2, cy = oy + 33 * S, far = Math.hypot(innerWidth, innerHeight) / 2 + 40;
word.style.top = oy + 52 * S + 'px';
const ctx = document.createElement('canvas').getContext('2d');
const bubble = new Path2D('M22 16h20a10 10 0 0 1 10 10v8a10 10 0 0 1-10 10H26l-10 6 2-8.5A10 10 0 0 1 12 34v-8a10 10 0 0 1 10-10z');
const glyph = (a) => '-\\|/'[Math.round((((a % Math.PI) + Math.PI) % Math.PI) / (Math.PI / 4)) % 4];
const cells = [];
for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
  const px = (x + 0.5) * CW, py = (y + 0.5) * RH, u = (px - ox) / S, v = (py - oy) / S;
  if (!ctx.isPointInPath(bubble, u, v) || [24, 32, 40].some((d) => (u - d) ** 2 + (v - 30) ** 2 < 12)) continue;
  const a = Math.atan2(py - cy, px - cx);
  cells.push({ i: y * C + x, rank: Math.random(), a, g: glyph(a), rt: Math.hypot(px - cx, py - cy), r0: far + Math.random() * 200, d: 150 + Math.random() * 300 });
}
const stars = Array.from({ length: Math.round((C * R) / 55) }, () => {
  const a = Math.random() * Math.PI * 2;
  return { a, g: glyph(a), r: Math.random() * far, v: 0.6 + Math.random() * 0.8 };
});
const clamp = (v) => Math.min(1, Math.max(0, v));
const dust = new Array(C * R), logo = new Array(C * R);
const put = (px, py, g) => {
  const x = Math.floor(px / CW), y = Math.floor(py / RH);
  if (x >= 0 && x < C && y >= 0 && y < R) dust[y * C + x] = g;
};
const text = (layer) => {
  let out = '';
  for (let y = 0; y < R; y++) out += layer.slice(y * C, y * C + C).join('') + '\n';
  return out;
};

let last = 0, leftAt, ready, exited;
const held = new Promise((resolve) => (ready = resolve));
function draw(t, dt) {
  const te = leftAt === undefined ? 0 : t - leftAt;
  const speed = leftAt === undefined ? clamp(t / WARP) ** 2 : 1 - clamp(te / BRAKE);
  dust.fill(' ');
  logo.fill(' ');
  if (!reduce) for (const s of stars) {
    s.r += s.v * (0.05 + 3 * speed) * dt;
    if (s.r > far) s.r = Math.random() * 80;
    const length = Math.min(s.r, 4 + 200 * speed * s.v);
    for (let d = 0; d < length; d += CW) put(cx + Math.cos(s.a) * (s.r - d), cy + Math.sin(s.a) * (s.r - d), length < CW * 2 ? '.' : s.g);
  }
  const sharp = reduce ? 1 : clamp((t - SHARP) / (CONTRAST - SHARP));
  for (const c of cells) {
    const e = reduce ? 1 : 1 - (1 - clamp((t - c.d) / FLY)) ** 4;
    if (e < 1) {
      const r = c.r0 + (c.rt - c.r0) * e, length = (1 - e) * 160;
      for (let d = 0; d < length; d += CW) put(cx + Math.cos(c.a) * (r + d), cy + Math.sin(c.a) * (r + d), c.g);
    } else logo[c.i] = sharp > c.rank ? '@' : sharp > c.rank / 2 ? '#' : '+';
  }
  const lit = reduce ? 1 : clamp((t - CONTRAST) / (HOLD - CONTRAST));
  dustEl.textContent = text(dust);
  const shape = text(logo);
  if (logoEl.textContent !== shape) logoEl.textContent = shape;
  logoEl.style.color = 'rgb(' + grey.map((g, k) => Math.round(g + (accent[k] - g) * lit)) + ')';
  word.style.opacity = lit;
  if (leftAt === undefined) return;
  stage.style.scale = 1 + 0.08 * clamp(te / EXIT) ** 2;
  dustEl.style.opacity = 1 - clamp((te - 150) / 200);
  document.body.style.opacity = 1 - clamp((te - 200) / (EXIT - 200));
}

const start = performance.now();
const tick = (now) => {
  const t = now - start, dt = Math.min(50, t - last);
  last = t;
  draw(t, dt);
  if (t >= HOLD) ready();
  if (leftAt !== undefined && t - leftAt >= EXIT) return exited();
  requestAnimationFrame(tick);
};
if (reduce) draw(0, 0);
else requestAnimationFrame(tick);
window.leave = async () => {
  if (reduce) return;
  await held;
  await new Promise((resolve) => {
    leftAt = last;
    exited = resolve;
  });
};
`;

export const splashPage = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><title>WebChat</title>
<style>
:root { color-scheme: light dark; --bg: ${BACKGROUND.light}; --dust: #a3a29a; --text: #26251e; }
@media (prefers-color-scheme: dark) { :root { --bg: ${BACKGROUND.dark}; --dust: #6b6a62; --text: #edecec; } }
html, body { margin: 0; height: 100%; overflow: hidden; background: var(--bg); }
body::before { content: ''; position: fixed; inset: 0 0 auto; height: 40px; z-index: 1; -webkit-app-region: drag; }
main { position: fixed; inset: 0; }
pre { position: absolute; inset: 0; margin: 0; font: 12px/15px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre; color: var(--dust); }
pre + pre { font-weight: 700; }
p { position: absolute; inset: auto 0; margin: 0; text-align: center; font: 22px ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing: 0.5em; padding-left: 0.5em; color: var(--text); opacity: 0; }
</style>
<main aria-hidden="true"><pre></pre><pre></pre><p>webchat</p></main>
<script>${script}</script>`)}`;
