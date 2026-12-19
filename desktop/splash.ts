import { BACKGROUND } from './policy.ts';

const script = String.raw`
const RH = 15, S = 10, FLY = 1300, GATHER = 1900, SHARP = 350, CONTRAST = 250, FADE = 300;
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
word.style.top = oy + 52 * S + 'px';
const ctx = document.createElement('canvas').getContext('2d');
const bubble = new Path2D('M22 16h20a10 10 0 0 1 10 10v8a10 10 0 0 1-10 10H26l-10 6 2-8.5A10 10 0 0 1 12 34v-8a10 10 0 0 1 10-10z');
const mask = new Uint8Array(C * R), rank = new Float32Array(C * R), count = new Uint8Array(C * R), parts = [];
for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
  const u = ((x + 0.5) * CW - ox) / S, v = ((y + 0.5) * RH - oy) / S;
  if (!ctx.isPointInPath(bubble, u, v) || [24, 32, 40].some((d) => (u - d) ** 2 + (v - 30) ** 2 < 12)) continue;
  const i = y * C + x;
  mask[i] = 1;
  rank[i] = Math.random();
  for (let k = 0; k < 3; k++) parts.push({ i, x, y, sx: Math.random() * C * 1.3 - C * 0.15, sy: Math.random() * R * 1.3 - R * 0.15, d: Math.random() * (GATHER - FLY) });
}
const clamp = (v) => Math.min(1, Math.max(0, v));

function draw(t) {
  count.fill(0);
  for (const p of parts) {
    const e = 1 - (1 - clamp((t - p.d) / FLY)) ** 3;
    const x = Math.round(p.sx + (p.x - p.sx) * e), y = Math.round(p.sy + (p.y - p.sy) * e);
    if (x >= 0 && x < C && y >= 0 && y < R) count[y * C + x]++;
  }
  const sharp = clamp((t - GATHER) / SHARP);
  let dust = '', logo = '';
  for (let y = 0; y < R; y++) {
    for (let x = 0; x < C; x++) {
      const i = y * C + x, lv = mask[i] ? (sharp - rank[i] * 0.7) / 0.3 : 0;
      logo += lv > 0 ? (lv < 1 ? '#' : '@') : ' ';
      dust += lv > 0 ? ' ' : ' .:+#'[Math.min(4, count[i])];
    }
    dust += '\n';
    logo += '\n';
  }
  const c = clamp((t - GATHER - SHARP) / CONTRAST);
  dustEl.textContent = dust;
  if (logoEl.textContent !== logo) logoEl.textContent = logo;
  logoEl.style.color = 'rgb(' + grey.map((g, k) => Math.round(g + (accent[k] - g) * c)) + ')';
  word.style.opacity = c;
}

const end = GATHER + SHARP + CONTRAST, start = performance.now();
const done = new Promise((resolve) => {
  const tick = (now) => {
    const t = reduce ? end : Math.min(end, now - start);
    draw(t);
    if (t < end) requestAnimationFrame(tick);
    else resolve();
  };
  requestAnimationFrame(tick);
});
window.leave = async () => {
  await done;
  if (reduce) return;
  stage.animate([{ opacity: 1, scale: 1 }, { opacity: 0, scale: 1.06 }], { duration: FADE, easing: 'ease-in', fill: 'forwards' });
  await document.body.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE, delay: FADE / 2, fill: 'forwards' }).finished;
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
