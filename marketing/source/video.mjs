// The promo video (portrait and landscape) and the logo sting. Silent by design: add licensed music in the app you post from.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, out, show } from './browser.mjs';
import { C, abs, button, headline, logoSvg, page, shelf, themes, urlLabel } from './parts.mjs';
import { posts } from './posts.mjs';

const FPS = 30;
const post = (id) => posts.find((p) => p.id.startsWith(id));
const scene = (theme, start, end, body) => `<section data-start="${start}" data-end="${end}" style="position:absolute;inset:0;background:${themes[theme].bg};color:${themes[theme].fg}">${body}</section>`;
function film(w, h) {
  const tall = h > w, m = tall ? 80 : 110, hs = tall ? 124 : 112;
  const box = tall ? { x: m, y: 860, w: w - 2 * m, h: 800 } : { x: 960, y: 130, w: 850, h: 820 };
  const words = (html) => abs(m, tall ? 330 : 300, tall ? w - 2 * m : 780, 500, `<div class="rise">${headline(html, hs)}</div>`);
  const pic = (cls, html, extra = 0) => abs(box.x, box.y, box.w, box.h + extra, html, '').replace('<div ', `<div class="${cls}" `);
  const std = (id, start, end, head, cls, bleed) => { const p = post(id); const extra = bleed ? h - box.y - box.h : 0; return scene(p.theme, start, end, pic(cls, p.visual(box.w, box.h + extra, themes[p.theme]), extra) + words(head)); };
  const keys = ['salt', 'crow', 'moss', 'paper', 'harbour', 'vanta', 'nine', 'night', 'whale'];
  return page(w, h, 'navy',
    scene('navy', 0, 3.6, pic('drop', shelf(keys, box.w, box.h, themes.navy.plank)) + words('Everything you watch and play.')) +
    std('02', 3.6, 6.4, 'Skip the stars. Pick a face.', 'pop') +
    std('03', 6.4, 9.4, '“Which episode were we on?”', 'slide', true) +
    std('04', 9.4, 12.2, 'Your history comes with you.', 'drop') +
    ending(w, h, 12.2, 16));
}
const ending = (w, h, start, end) => scene('navy', start, end, `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:56px;text-align:center"><div class="logo">${logoSvg('on-dark', h > w ? 170 : 180)}</div><div class="late">${headline('One shelf.', h > w ? 110 : 100)}</div><div class="late2">${urlLabel ? button(urlLabel, 44) : button('Create your shelf', 44)}</div></div>`);

/** Runs in the page: gives every element its timeline, so any moment can be drawn exactly. */
function choreograph() {
  const E = 'cubic-bezier(.2,.9,.25,1)';
  const go = (el, frames, delay, ms, easing = E) => el.animate(frames, { delay: delay * 1000, duration: ms, easing, fill: 'both' });
  for (const s of document.querySelectorAll('section')) {
    const a = +s.dataset.start, b = +s.dataset.end;
    s.animate([{ visibility: 'visible' }, { visibility: 'visible' }], { delay: a * 1000, duration: (b - a) * 1000 });
    s.style.visibility = 'hidden';
    s.querySelectorAll('.rise').forEach((e) => go(e, [{ opacity: 0, translate: '0 60px' }, { opacity: 1, translate: '0 0' }], a + 0.05, 500));
    s.querySelectorAll('.drop .spine').forEach((e, i) => go(e, [{ translate: '0 -1900px' }, { translate: '0 0' }], a + 0.25 + i * 0.13, 520, 'cubic-bezier(.3,0,.3,1)'));
    s.querySelectorAll('.pop > div').forEach((e, i) => go(e, [{ scale: 0 }, { scale: 1.08, offset: 0.7 }, { scale: 1 }], a + 0.3 + i * 0.11, 420));
    s.querySelectorAll('.slide').forEach((e) => go(e, [{ translate: '0 1300px' }, { translate: '0 0' }], a + 0.25, 800));
    s.querySelectorAll('.logo rect').forEach((e, i) => go(e, [{ translate: '0 -90px' }, { translate: '0 0' }], a + 0.1 + i * 0.16, 520, 'cubic-bezier(.3,0,.3,1)'));
    s.querySelectorAll('.logo path').forEach((e) => go(e, [{ opacity: 0 }, { opacity: 1 }], a + 0.75, 400));
    s.querySelectorAll('.late').forEach((e) => go(e, [{ opacity: 0, translate: '0 40px' }, { opacity: 1, translate: '0 0' }], a + 1.1, 500));
    s.querySelectorAll('.late2').forEach((e) => go(e, [{ opacity: 0, translate: '0 40px' }, { opacity: 1, translate: '0 0' }], a + 1.5, 500));
  }
  window.seek = (t) => { for (const x of document.getAnimations()) { x.pause(); x.currentTime = t; } return new Promise((r) => requestAnimationFrame(() => r())); };
}
const browser = await launch();
async function record(name, w, h, seconds, html, workers = 3) {
  const dir = mkdtempSync(join(tmpdir(), 'digshelf-')), total = seconds * FPS;
  let next = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    await show(p, html);
    await p.addStyleTag({ content: '.logo svg{overflow:visible}' });
    await p.evaluate(choreograph);
    for (let i; (i = next++) < total; ) { await p.evaluate((t) => window.seek(t), (i * 1000) / FPS + 1); await p.screenshot({ path: join(dir, `${String(i).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 95 }); }
    await p.close();
  }));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(dir, '%04d.jpg'), '-c:v', 'libx264', '-crf', '17', '-preset', 'medium', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', out(name)]);
  rmSync(dir, { recursive: true });
}
const want = process.argv[2];
const films = { portrait: ['video/promo-16s-portrait-1080x1920.mp4', 1080, 1920, 16, film(1080, 1920)], landscape: ['video/promo-16s-landscape-1920x1080.mp4', 1920, 1080, 16, film(1920, 1080)], sting: ['video/logo-sting-4s-1920x1080.mp4', 1920, 1080, 4, page(1920, 1080, 'navy', ending(1920, 1080, 0, 4.1))] };
for (const [k, f] of Object.entries(films)) if (!want || want === k) await record(...f);
await browser.close();
