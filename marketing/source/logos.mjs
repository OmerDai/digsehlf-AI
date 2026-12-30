// The logo set: SVG masters (text converted to outlines) plus PNG and ICO exports.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import opentype from 'opentype.js';
import { launch, out, SRC } from './browser.mjs';

const load = (w) => { const b = readFileSync(join(SRC, `node_modules/@fontsource/inter/files/inter-latin-${w}-normal.woff`)); return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const bold = load(800), medium = load(500);
export const COLORS = {
  'on-dark': { bars: ['#44f565', '#2dd4bf', '#a78bfa'], dig: '#eaf0fa', shelf: '#44f565', tag: '#9ba9c2' },
  'on-light': { bars: ['#12b53a', '#0d9488', '#7c5cf0'], dig: '#060c1a', shelf: '#0a7d2c', tag: '#4a5670' },
  white: { bars: ['#fff', '#fff', '#fff'], dig: '#fff', shelf: '#fff', tag: '#fff' },
  black: { bars: ['#000', '#000', '#000'], dig: '#000', shelf: '#000', tag: '#000' },
};
/** The three spines, 22 units tall and about 24 wide, bottom-left at (0, 22). Same proportions as the site header. */
export const markShapes = ([a, b, c]) =>
  `<rect x="0" y="0" width="5" height="22" rx="2" fill="${a}"/><rect x="8" y="5" width="5" height="17" rx="2" fill="${b}"/><rect x="16" y="2" width="5" height="20" rx="2" fill="${c}" transform="rotate(10 18.5 22)"/>`;
export const MARK_W = 24.6;
function text(font, value, x, y, size, spacing, fill) {
  let d = '';
  for (const [i, g] of font.stringToGlyphs(value).entries()) {
    d += g.getPath(x, y, size).toPathData(2);
    const next = font.stringToGlyphs(value)[i + 1];
    x += ((g.advanceWidth + (next ? font.getKerningValue(g, next) : 0)) / font.unitsPerEm) * size + spacing * size;
  }
  return { svg: `<path fill="${fill}" d="${d}"/>`, end: x - spacing * size };
}
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${+w.toFixed(2)} ${+h.toFixed(2)}" role="img" aria-label="DigShelf"><title>DigShelf</title>${body}</svg>`;
const word = (x, y, size, c) => { const d = text(bold, 'Dig', x, y, size, -0.03, c.dig); const s = text(bold, 'Shelf', d.end - 0.03 * size, y, size, -0.03, c.shelf); return { svg: d.svg + s.svg, end: s.end }; };
export const logo = {
  mark: (c) => svg(MARK_W, 22.4, markShapes(c.bars)),
  horizontal: (c) => { const w = word(33, 19, 23, c); return svg(w.end + 0.5, 25, `<g transform="translate(0 .4)">${markShapes(c.bars)}</g>${w.svg}`); },
  stacked: (c) => { const probe = word(0, 0, 17, c); const W = probe.end + 1; return svg(W, 45, `<g transform="translate(${(W - MARK_W * 1.1) / 2} 0) scale(1.1)">${markShapes(c.bars)}</g>${word(0.5, 40.5, 17, c).svg}`); },
  tagline: (c) => { const w = word(33, 15, 19, c); const t = text(medium, 'Everything you watch and play.', 33.4, 24.6, 6.2, 0, c.tag); return svg(Math.max(w.end, t.end) + 0.5, 27, `<g transform="translate(0 1.5) scale(1.08)">${markShapes(c.bars)}</g>${w.svg}${t.svg}`); },
};
/** App icon. pad: share of the canvas left around the mark. */
export const icon = (radius, pad = 0.24) => { const s = (64 * (1 - 2 * pad)) / MARK_W; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>DigShelf</title><rect width="64" height="64" rx="${radius}" fill="#0b1428"/><g transform="translate(${(64 - MARK_W * s) / 2} ${(64 - 22.2 * s) / 2}) scale(${s})">${markShapes(COLORS['on-dark'].bars)}</g></svg>`; };

export async function buildLogos() {
  const browser = await launch();
  const png = async (source, width, height, path) => {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.setContent(`<style>body{margin:0}svg{display:block;width:${width}px;height:${height}px}</style>${source}`);
    await page.screenshot({ path: out(path), omitBackground: true });
    await page.close();
  };
  for (const [layout, draw] of Object.entries(logo)) for (const [theme, c] of Object.entries(COLORS)) {
    const source = draw(c), [, , w, h] = source.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
    writeFileSync(out(`logos/svg/digshelf-${layout}-${theme}.svg`), source);
    const width = { mark: 1024, horizontal: 2000, stacked: 1200, tagline: 2000 }[layout];
    await png(source, width, Math.round((width * h) / w), `logos/png/digshelf-${layout}-${theme}.png`);
  }
  writeFileSync(out('logos/icons/app-icon-rounded.svg'), icon(15));
  writeFileSync(out('logos/icons/app-icon-square.svg'), icon(0));
  await png(icon(15), 1024, 1024, 'logos/icons/app-icon-rounded-1024.png');
  await png(icon(0), 1024, 1024, 'logos/icons/app-icon-square-1024.png');
  for (const n of [192, 512]) await png(icon(15), n, n, `logos/icons/icon-${n}.png`);
  await png(icon(0, 0.3), 512, 512, 'logos/icons/icon-maskable-512.png');
  await png(icon(0), 180, 180, 'logos/icons/apple-touch-icon-180.png');
  for (const n of [16, 32, 48]) await png(icon(14, 0.17), n, n, `logos/icons/favicon-${n}.png`);
  execFileSync('convert', [16, 32, 48].map((n) => out(`logos/icons/favicon-${n}.png`)).concat(out('logos/icons/favicon.ico')));
  await browser.close();
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await buildLogos();
