// Building blocks shared by every image: spines, phones, posters, page frame.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FONTS, KIT, SRC } from './browser.mjs';
import { COLORS, icon, logo } from './logos.mjs';
import { byKey } from './titles.mjs';

export const config = JSON.parse(readFileSync(join(SRC, 'config.json'), 'utf8'));
export const urlLabel = config.siteUrl.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
const data = (path, type) => `data:image/${type};base64,${readFileSync(path).toString('base64')}`;
const cache = {};
const poster = (key) => (cache[key] ??= data(join(SRC, 'posters', `${key}.jpg`), 'jpeg'));
const shot = (name) => (cache[name] ??= data(join(KIT, 'screenshots', `${name}.jpg`), 'jpeg'));

export const C = { bg: '#060c1a', navy: '#0d1a33', ink: '#04140a', text: '#eaf0fa', muted: '#9ba9c2', green: '#44f565', teal: '#2dd4bf', violet: '#a78bfa' };
const HUE = { movie: ['#44f565', '#2fd552', '#8bfb9f'], show: ['#2dd4bf', '#1fb3a2', '#83eadd'], game: ['#a78bfa', '#8b6cf0', '#cbbafe'] };
// On the bright backgrounds, spines switch to colours that still stand out.
const ON_COLOR = { movie: ['#060c1a', '#44f565'], show: ['#e6fffb', '#071019'], game: ['#5b3fc0', '#ffffff'] };
export const themes = {
  navy: { bg: C.bg, fg: C.text, accent: C.green, sub: C.muted, plank: '#22345a', logo: 'on-dark' },
  green: { bg: C.green, fg: C.ink, accent: '#0b6b2a', sub: '#0a4a1f', plank: '#0b6b2a', logo: 'black' },
  teal: { bg: C.teal, fg: '#04211d', accent: '#075e54', sub: '#07493f', plank: '#0b7a6d', logo: 'black' },
  violet: { bg: C.violet, fg: '#150a38', accent: '#4c25b8', sub: '#33207a', plank: '#5b3fc0', logo: 'black' },
};

export const logoSvg = (theme, h, layout = 'horizontal') => logo[layout](COLORS[theme]).replace('<svg ', `<svg style="height:${h}px;display:block" `);
export const iconSvg = (size, r = 15) => icon(r).replace('<svg ', `<svg style="width:${size}px;height:${size}px;display:block" `);
export const abs = (x, y, w, h, body, css = '') => `<div style="position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;${css}">${body}</div>`;

/** One book spine with a vertical title. */
export function spine({ label, type = 'movie', tone = 0, w, h, x = 0, lean = 0, dashed = false, fs, bottom = 0, onColor = false }) {
  const [fill, ink] = onColor ? ON_COLOR[type] : [HUE[type][tone], '#071019'], size = fs ?? Math.min(w * 0.46, (h * 0.74) / Math.max(4, label.length * 0.6));
  return `<div class="spine" style="position:absolute;left:${x}px;bottom:${bottom}px;width:${w}px;height:${h}px;border-radius:${Math.min(w * 0.16, h * 0.06)}px;transform-origin:100% 100%;transform:rotate(${lean}deg);${dashed ? `border:${Math.max(2, w * 0.035)}px dashed ${fill};` : `background:${fill};`}display:flex;align-items:center;justify-content:center;color:${dashed ? fill : ink}">
    ${dashed ? '' : `<i style="position:absolute;left:0;right:0;top:${h * 0.045}px;height:${Math.max(2, h * 0.007)}px;background:${ink};opacity:.75"></i><i style="position:absolute;left:0;right:0;bottom:${h * 0.045}px;height:${Math.max(2, h * 0.007)}px;background:${ink};opacity:.75"></i>`}
    <span style="writing-mode:vertical-rl;transform:rotate(180deg);font-weight:800;font-size:${size}px;letter-spacing:-.02em;white-space:nowrap;line-height:1">${label}</span></div>`;
}
/** A full shelf of title spines, filling w × h. Returns HTML positioned inside its own box. */
export function shelf(keys, w, h, plank, { gap = 0.012, last = true, plankH = 0.03, onColor = plank === '#0b6b2a', labels = true } = {}) {
  const hs = [0.94, 0.8, 1, 0.86, 0.72, 0.97, 0.82, 0.9, 0.76, 0.95, 0.84, 1, 0.78];
  const ws = [1, 0.82, 1.15, 0.9, 1.05, 0.8, 1.1, 0.88, 1, 0.92, 1.12, 0.84, 1];
  const ph = Math.max(4, h * plankH), H = h - ph, g = w * gap;
  const total = keys.reduce((s, _, i) => s + ws[i % 13], 0);
  const room = last ? w * 0.055 + H * 0.1 : 0;
  const unit = (w * 0.96 - room - g * (keys.length - 1)) / total;
  let x = w * 0.02;
  const body = keys.map((k, i) => {
    const t = byKey[k], sw = unit * ws[i % 13], isLast = last && i === keys.length - 1;
    const s = spine({ label: labels ? t.title : '', type: t.type, tone: [0, 2, 1][(i * 2) % 3], w: sw, h: H * (isLast ? 0.84 : hs[i % 13]), x: isLast ? x + H * 0.84 * 0.0 : x, lean: isLast ? 7 : 0, bottom: ph, onColor });
    x += sw + g;
    return s;
  }).join('');
  return `${body}<div style="position:absolute;left:0;right:0;bottom:0;height:${ph}px;border-radius:${ph}px;background:${plank}"></div>`;
}
export const posterImg = (key, w, css = '') => `<img src="${poster(key)}" style="display:block;width:${w}px;height:${w * 1.5}px;object-fit:cover;border-radius:${w * 0.05}px;box-shadow:0 ${w * 0.06}px ${w * 0.16}px rgba(0,0,0,.42);${css}">`;
/** A phone showing a real mobile screenshot. Shorter heights crop the bottom of the phone off. */
export const phone = (name, w, h = w * 2.12) => { const b = w * 0.035; return `<div style="width:${w}px;height:${h}px;overflow:hidden"><div style="width:${w}px;height:${w * 2.12}px;background:#0a0f1c;border:${w * 0.006}px solid #46557a;border-radius:${w * 0.13}px;padding:${b}px"><img src="${shot(`mobile/${name}`)}" style="display:block;width:100%;height:100%;object-fit:cover;object-position:top;border-radius:${w * 0.1}px"></div></div>`; };
export const browserFrame = (name, w, h) => `<div style="width:${w}px;height:${h}px;overflow:hidden;border-radius:${w * 0.014}px ${w * 0.014}px 0 0;border:2px solid #2b3c63;background:#0d1a33"><div style="height:${w * 0.028}px;display:flex;align-items:center;gap:${w * 0.007}px;padding-left:${w * 0.014}px">${[C.green, C.teal, C.violet].map((c) => `<i style="width:${w * 0.009}px;height:${w * 0.009}px;border-radius:50%;background:${c}"></i>`).join('')}</div><img src="${shot(`desktop/${name}`)}" style="display:block;width:100%"></div>`;

export const page = (w, h, theme, body) => `<!doctype html><style>${FONTS}
*{box-sizing:border-box;margin:0}body{width:${w}px;height:${h}px;position:relative;overflow:hidden;background:${themes[theme].bg};color:${themes[theme].fg};font-family:Inter,'Noto Color Emoji';-webkit-font-smoothing:antialiased}
h1{font-weight:900;letter-spacing:-.045em;line-height:.98;text-wrap:balance}p{text-wrap:pretty}em{font-style:normal;color:${themes[theme].accent}}</style>${body}`;
export const headline = (t, size) => `<h1 style="font-size:${size}px">${t}</h1>`;
export const button = (label, size, theme = 'navy') => `<span style="display:inline-block;background:${theme === 'navy' ? C.green : themes[theme].fg};color:${theme === 'navy' ? C.ink : themes[theme].bg};font-weight:800;font-size:${size}px;letter-spacing:-.01em;padding:${size * 0.62}px ${size * 1.15}px;border-radius:99px;white-space:nowrap">${label}</span>`;
export const FACES = [['😡', 'Hated it', '0–19'], ['😕', "Didn't like it", '20–39'], ['😐', 'It was OK', '40–59'], ['😊', 'Liked it', '60–74'], ['😍', 'Loved it', '75–89'], ['🤩', 'Masterpiece', '90–100']];
