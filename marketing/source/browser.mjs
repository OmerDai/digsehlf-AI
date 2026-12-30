// Shared: a Chromium page that renders HTML strings to files.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

export const SRC = dirname(fileURLToPath(import.meta.url));
export const KIT = dirname(SRC);
export const out = (path) => {
  const full = join(KIT, path);
  mkdirSync(dirname(full), { recursive: true });
  return full;
};
export const launch = () => chromium.launch();

const font = (pkg, file, family, weight) => {
  const data = readFileSync(join(SRC, 'node_modules/@fontsource', pkg, 'files', file)).toString('base64');
  return `@font-face{font-family:'${family}';font-weight:${weight};src:url(data:font/woff2;base64,${data}) format('woff2')}`;
};
export const FONTS = [
  ...[400, 500, 600, 700, 800, 900].map((w) => font('inter', `inter-latin-${w}-normal.woff2`, 'Inter', w)),
  font('anton', 'anton-latin-400-normal.woff2', 'Anton', 400),
  font('abril-fatface', 'abril-fatface-latin-400-normal.woff2', 'Abril Fatface', 400),
  font('righteous', 'righteous-latin-400-normal.woff2', 'Righteous', 400),
  font('space-mono', 'space-mono-latin-700-normal.woff2', 'Space Mono', 700),
].join('\n');

/** Load an HTML string into a page and wait for fonts and pictures. */
export async function show(page, html) {
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
}
