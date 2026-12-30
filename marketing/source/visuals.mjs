// Renders every still image: node visuals.mjs [posts|carousel|stories|headers|ads|og|print]
import { writeFileSync } from 'node:fs';
import QRCode from 'qrcode';
import { launch, out, show } from './browser.mjs';
import { C, FACES, abs, browserFrame, button, config, headline, iconSvg, logoSvg, page, phone, posterImg, shelf, spine, themes, urlLabel } from './parts.mjs';
import { carousel, posts } from './posts.mjs';

const browser = await launch();
const ruler = await browser.newPage();
await show(ruler, page(1920, 1920, 'navy', '<div id="m"></div>'));
/** Real height of a headline + subline at a given width. */
const measure = (p, w, hs, ss) => ruler.evaluate(([w, html]) => { const m = document.getElementById('m'); m.style.width = `${w}px`; m.innerHTML = html; return Math.ceil(m.getBoundingClientRect().height); }, [w, headline(p.head, hs) + sub(p.sub, p.theme, ss)]);

const jobs = [];
const add = (group, path, w, h, html, extra = {}) => jobs.push({ group, path, w, h, html, ...extra });
const sub = (t, theme, size) => `<p style="font-size:${size}px;line-height:1.35;font-weight:600;color:${themes[theme].sub};margin-top:${size * 0.7}px">${t}</p>`;
const link = (theme, size) => (urlLabel ? `<span style="font-weight:700;font-size:${size}px;color:${themes[theme].sub}">${urlLabel}</span>` : '');
const W5 = ['salt', 'crow', 'moss', 'paper', 'harbour'], W9 = [...W5, 'vanta', 'nine', 'night', 'whale'], W13 = [...W9, 'motel', 'kitchen', 'tinker', 'orchard'], MINI = [...W13, 'moss', 'route', 'ember', 'frame'];

/** Portrait: words on top, picture below. */
async function portrait(p, w, h, { m = 72, hs = 104, ss = 34, foot = 44, n } = {}) {
  const t = themes[p.theme], top = m + foot + 56;
  if (!p.head) return page(w, h, p.theme, abs(m, m, 600, foot, logoSvg(t.logo, foot)) + abs(m, top, w - 2 * m, h - top - m, p.visual(w - 2 * m, h - top - m, t)));
  const textH = await measure(p, w - 2 * m, hs, ss);
  const vy = Math.round(top + textH + 56), bleed = p.bleed;
  const vh = h - vy - (bleed ? 0 : m);
  return page(w, h, p.theme, abs(m, m, w - 2 * m, foot, `${logoSvg(t.logo, foot)}${n ? `<b style="font-size:${foot * 0.8}px;font-weight:800">${n} / 4</b>` : link(p.theme, foot * 0.62)}`, 'display:flex;justify-content:space-between;align-items:center') + abs(m, top, w - 2 * m, textH, headline(p.head, hs) + sub(p.sub, p.theme, ss)) + abs(m, vy, w - 2 * m, vh, p.visual(w - 2 * m, vh, t)));
}
/** Landscape: words on the left, picture on the right. */
function landscape(p, w, h, { m = 72, hs = 88, ss = 30, foot = 42 } = {}) {
  const t = themes[p.theme], lw = w * 0.4, vx = m + lw + 60, vw = w - vx - m;
  if (!p.head) return page(w, h, p.theme, abs(m, m, w - 2 * m, h - 2 * m - foot - 30, p.visual(w - 2 * m, h - 2 * m - foot - 30, t)) + abs(m, h - m - foot, 500, foot, logoSvg(t.logo, foot)));
  return page(w, h, p.theme, abs(m, m, lw, h - 2 * m, `<div>${headline(p.head, hs)}${sub(p.sub, p.theme, ss)}</div><div style="display:flex;align-items:center;gap:28px">${logoSvg(t.logo, foot)}${link(p.theme, foot * 0.6)}</div>`, 'display:flex;flex-direction:column;justify-content:space-between') + abs(vx, p.bleed ? m : m, vw, h - m - (p.bleed ? 0 : m), p.visual(vw, h - m - (p.bleed ? 0 : m), t)));
}
const bleedIds = ['03-where-were-you', '08-time-well-spent'];

// ── Posts ──
for (const p0 of posts) {
  const p = { ...p0, bleed: bleedIds.includes(p0.id) };
  add('posts', `social/posts/portrait-1080x1350/${p.id}.png`, 1080, 1350, await portrait(p, 1080, 1350));
  add('posts', `social/posts/square-1080x1080/${p.id}.png`, 1080, 1080, await portrait(p, 1080, 1080, { m: 60, hs: 84, ss: 30, foot: 40 }));
  add('posts', `social/posts/landscape-1600x900/${p.id}.png`, 1600, 900, landscape(p, 1600, 900));
}
// ── Carousel ──
for (const [i, s] of carousel.entries()) add('carousel', `social/carousel-getting-started/slide-${i + 1}.png`, 1080, 1350, await portrait({ ...s, bleed: Boolean(s.phone), visual: s.visual ?? ((w, h) => abs((w - 620) / 2, 0, 620, h, phone(s.phone, 620, h))) }, 1080, 1350, { n: s.n }));

// ── Stories ── (top 250 px and bottom 340 px stay clear of the apps' own buttons)
const story = (id, theme, head, text, visual, { hs = 116 } = {}) => { const t = themes[theme]; add('stories', `social/stories-1080x1920/${id}.png`, 1080, 1920, page(1080, 1920, theme, abs(80, 260, 920, 50, logoSvg(t.logo, 50)) + abs(80, 370, 920, 500, headline(head, hs) + (text ? sub(text, theme, 38) : '')) + visual(t))); };
story('01-launch', 'navy', 'Everything you watch and play. <em>One shelf.</em>', '', (t) => abs(80, 860, 920, 700, shelf(W9, 920, 700, t.plank)));
story('02-poll-rating', 'violet', 'Rate the last thing you finished', '', (t) => abs(80, 830, 920, 360, `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:20px;font-size:200px;line-height:1.15;text-align:center">${FACES.map((f) => `<span>${f[0]}</span>`).join('')}</div>`));
story('03-binge-or-weekly', 'navy', 'Binge it, or one a week?', '', (t) => abs(80, 760, 430, 620, [0, 1, 2, 3, 4, 5].map((i) => spine({ label: `Episode ${i + 1}`, type: 'show', tone: i % 3, w: 62, h: [560, 500, 590, 530, 570, 480][i], x: 12 + i * 68, bottom: 20 })).join('') + `<div style="position:absolute;inset:auto 0 0;height:20px;border-radius:20px;background:${t.plank}"></div>`) + abs(570, 760, 430, 620, spine({ label: 'Episode 1', type: 'game', w: 62, h: 560, x: 184, bottom: 20 }) + `<div style="position:absolute;inset:auto 0 0;height:20px;border-radius:20px;background:${t.plank}"></div>`));
story('04-where-were-you', 'teal', '“Which episode were we on?”', 'DigShelf keeps your place.', () => abs(230, 860, 620, 1060, phone('show-progress', 620, 1060)));
story('05-template-my-three', 'navy', 'My three this month', 'Screenshot, fill in, tag a friend.', (t) => abs(80, 800, 920, 760, [['Film', 'movie', 720], ['Show', 'show', 600], ['Game', 'game', 670]].map(([l, type, h], i) => spine({ label: '', type, w: 210, h, x: 70 + i * 265, lean: i === 2 ? 5 : 0, dashed: true, bottom: 24, fs: 10 }) + `<b style="position:absolute;left:${70 + i * 265 + (i === 2 ? 10 : 0)}px;width:210px;bottom:50px;text-align:center;font-size:42px;font-weight:800;color:${[C.green, C.teal, C.violet][i]};${i === 2 ? 'transform:rotate(5deg)' : ''}">${l}</b>`).join('') + `<div style="position:absolute;left:0;right:0;bottom:0;height:24px;border-radius:24px;background:${t.plank}"></div>`));
story('06-link', 'green', 'Your shelf is empty. Fix that.', 'Free to join.', (t) => abs(80, 900, 920, 420, shelf(W5, 920, 420, t.plank)) + abs(80, 1370, 920, 90, `<b style="font-size:${urlLabel ? 48 : 80}px;font-weight:900">${urlLabel || '↓'}</b>`, 'display:grid;place-items:center'));

// ── Profile picture and headers ──
add('headers', 'social/profile/profile-picture-1080.png', 1080, 1080, page(1080, 1080, 'navy', iconSvg(1080, 0)));
const banner = (id, w, h, { hs, x, y, tw, sx, sw, sh, keys, sb = 0, lh }) => add('headers', `social/headers/${id}.png`, w, h, page(w, h, 'navy', abs(x, y, tw, h, (lh ? `<div style="margin-bottom:${lh * 0.6}px">${logoSvg('on-dark', lh)}</div>` : '') + headline('Everything you watch and play. <em>One shelf.</em>', hs)) + abs(sx, h - sh - sb, sw, sh, shelf(keys, sw, sh, themes.navy.plank))));
banner('x-header-1500x500', 1500, 500, { hs: 62, x: 90, y: 70, tw: 560, lh: 0, sx: 690, sw: 740, sh: 390, sb: 46, keys: W9 });
banner('facebook-cover-1640x624', 1640, 624, { hs: 74, x: 130, y: 130, tw: 600, lh: 0, sx: 780, sw: 730, sh: 460, sb: 60, keys: W9 });
banner('linkedin-cover-1128x191', 1128, 191, { hs: 32, x: 260, y: 48, tw: 320, lh: 0, sx: 610, sw: 480, sh: 160, sb: 12, keys: W9 });
add('headers', 'social/headers/youtube-banner-2560x1440.png', 2560, 1440, page(2560, 1440, 'navy', abs(0, 0, 2560, 1440, shelf(W13, 2560, 1180, themes.navy.plank, { last: false }), 'opacity:.16;top:130px;height:1180px') + abs(507, 508, 1546, 423, `<div style="display:flex;flex-direction:column;align-items:center;gap:44px;text-align:center">${logoSvg('on-dark', 130)}${headline('Everything you watch and play. <em>One shelf.</em>', 62)}</div>`, `display:grid;place-items:center;background:${C.bg};border-radius:40px`)));

// ── Link preview ──
add('og', 'website/og-image-1200x630.png', 1200, 630, landscape({ ...posts[0], sub: 'Track movies, TV shows and video games in one place.' }, 1200, 630, { m: 60, hs: 66, ss: 25, foot: 40 }));
add('og', 'website/hero-1920x1080.png', 1920, 1080, page(1920, 1080, 'navy', abs(100, 190, 680, 800, headline('Everything you watch and play. <em>One shelf.</em>', 96) + sub('Track progress, rate with a reaction, follow friends and keep one watchlist.', 'navy', 32) + `<div style="margin-top:44px">${button('Create your shelf', 30)}</div>`) + abs(960, 130, 1150, 752, browserFrame('home', 1150, 752)) + abs(830, 400, 340, 680, phone('show-progress', 340, 680), 'filter:drop-shadow(0 20px 40px #000)')));

// ── Ads ──
const ad = (id, w, h, body, theme = 'navy') => add('ads', `ads/${id}.png`, w, h, page(w, h, theme, body));
const stack = (x, y, w, h, body, gap = 0) => abs(x, y, w, h, body, `display:flex;flex-direction:column;align-items:flex-start;gap:${gap}px`);
const H = 'Everything you watch and play. <em>One shelf.</em>';
ad('display/728x90-leaderboard', 728, 90, abs(16, 0, 130, 90, logoSvg('on-dark', 26), 'display:grid;align-items:center') + abs(166, 0, 340, 90, headline(H, 21), 'display:grid;align-items:center') + abs(556, 0, 156, 90, button('Create your shelf', 14), 'display:grid;place-items:center'));
ad('display/970x250-billboard', 970, 250, stack(36, 34, 390, 182, logoSvg('on-dark', 28) + headline(H, 34) + button('Create your shelf', 17), 18) + abs(450, 20, 490, 212, shelf(W9, 490, 212, themes.navy.plank)));
ad('display/300x250-medium-rectangle', 300, 250, stack(18, 16, 264, 100, logoSvg('on-dark', 20) + headline(H, 25), 10) + abs(18, 118, 264, 72, shelf(MINI, 264, 72, themes.navy.plank, { labels: false })) + abs(18, 200, 264, 36, button('Create your shelf', 14)));
ad('display/336x280-large-rectangle', 336, 280, stack(20, 18, 296, 110, logoSvg('on-dark', 22) + headline(H, 28), 12) + abs(20, 134, 296, 82, shelf(MINI, 296, 82, themes.navy.plank, { labels: false })) + abs(20, 228, 296, 40, button('Create your shelf', 15)));
ad('display/300x600-half-page', 300, 600, stack(24, 26, 252, 240, logoSvg('on-dark', 24) + headline(H, 38), 20) + abs(24, 268, 252, 240, shelf(['salt', 'crow', 'moss', 'harbour', 'whale'], 252, 240, themes.navy.plank)) + abs(24, 530, 252, 50, button('Create your shelf', 17)));
ad('display/160x600-skyscraper', 160, 600, stack(14, 20, 132, 260, logoSvg('on-dark', 19) + headline(H, 24), 18) + abs(14, 236, 132, 290, shelf(['salt', 'harbour', 'moss'], 132, 290, themes.navy.plank)) + abs(8, 546, 144, 40, button('Join free', 14), 'text-align:center'));
ad('display/320x50-mobile', 320, 50, abs(10, 0, 100, 50, logoSvg('on-dark', 18), 'display:grid;align-items:center') + abs(108, 0, 112, 50, '<b style="font-size:11px;line-height:1.2;font-weight:800">Films, shows, games. One shelf.</b>', 'display:grid;align-items:center') + abs(226, 0, 88, 50, button('Join free', 12), 'display:grid;place-items:center'));
ad('display/320x100-large-mobile', 320, 100, stack(14, 13, 190, 80, logoSvg('on-dark', 20) + headline(H, 19), 9) + abs(214, 0, 96, 100, button('Join free', 13), 'display:grid;place-items:center'));
const concepts = { 'a-one-shelf': posts[0], 'b-pick-a-face': posts[1], 'c-which-episode': { ...posts[2], bleed: true }, 'd-import': posts[3] };
for (const [id, p] of Object.entries(concepts)) {
  add('ads', `ads/social/${id}-1200x628.png`, 1200, 628, landscape(p, 1200, 628, { m: 54, hs: 64, ss: 24, foot: 34 }));
  add('ads', `ads/social/${id}-1080x1080.png`, 1080, 1080, await portrait(p, 1080, 1080, { m: 60, hs: 84, ss: 30, foot: 40 }));
}

// ── Print ── (sizes in CSS px at 96 dpi; PDFs keep the text as vectors. 3 mm bleed on every side, no crop marks)
const mm = (n) => (n * 96) / 25.4, B = mm(3);
const qr = config.siteUrl ? await QRCode.toString(config.siteUrl, { type: 'svg', margin: 2, color: { dark: '#04140a', light: '#ffffff' } }) : '';
const qrBox = (s) => (qr ? `<div style="width:${s}px;height:${s}px;border-radius:${s * 0.06}px;overflow:hidden">${qr}</div>` : '');
const print = (id, wmm, hmm, theme, draw) => { const w = mm(wmm + 6), h = mm(hmm + 6); add('print', `print/${id}.pdf`, Math.ceil(w), Math.ceil(h), page(w, h, theme, draw(w, h, themes[theme])), { pdf: [wmm + 6, hmm + 6] }); };
print('poster-a3', 297, 420, 'navy', (w, h, t) => abs(B + 70, B + 80, w, 70, logoSvg('on-dark', 62)) + abs(B + 70, B + 200, w - 2 * B - 140, 480, headline(H, 150)) + abs(B + 70, 850, w - 2 * B - 140, 480, shelf(W9, w - 2 * B - 140, 480, t.plank)) + abs(B + 70, 1375, w - 2 * B - 140, 150, `<p style="font-size:36px;font-weight:600;line-height:1.35;color:${C.muted};max-width:${qr ? 700 : 900}px">Track movies, TV shows and video games in one place.<br><b style="color:${C.text}">${urlLabel}</b></p>${qrBox(150)}`, 'display:flex;justify-content:space-between'));
print('poster-a3-faces', 297, 420, 'violet', (w, h, t) => abs(B + 70, B + 80, w, 70, logoSvg('black', 62)) + abs(B + 70, B + 200, w - 2 * B - 140, 480, headline('Skip the stars. Pick a face.', 150)) + abs(B + 70, 560, w - 2 * B - 140, 760, posts[1].visual(w - 2 * B - 140, 760, t)) + abs(B + 70, 1375, w - 2 * B - 140, 150, `<p style="font-size:36px;font-weight:600;line-height:1.35;color:${t.sub};max-width:${qr ? 700 : 900}px">Rate every film, show and game you finish.<br><b style="color:${t.fg}">${urlLabel}</b></p>${qrBox(150)}`, 'display:flex;justify-content:space-between'));
print('flyer-a5-front', 148, 210, 'green', (w, h, t) => abs(B + 36, B + 36, w, 34, logoSvg('black', 32)) + abs(B + 36, B + 98, w - 2 * B - 72, 250, headline('What’s on your shelf?', 78)) + abs(B + 36, 300, w - 2 * B - 72, h - 300 - B - 40, shelf(['salt', 'crow', 'moss', 'paper', 'harbour', 'whale'], w - 2 * B - 72, h - 300 - B - 40, t.plank)));
print('flyer-a5-back', 148, 210, 'navy', (w, h, t) => abs(B + 36, B + 40, w - 2 * B - 72, h, headline('Track&nbsp;it. Rate&nbsp;it. <em>Shelve&nbsp;it.</em>', 58) + [['Every episode', 'Tick them off. Your place is kept.'], ['Six faces', 'Rate with a reaction or a score out of 100.'], ['One watchlist', 'Films, shows and games together.'], ['Your friends', 'Follow them. Read their reviews.'], ['Your history', 'Import it from another site or a spreadsheet.']].map(([a, b], i) => `<div style="margin-top:${i ? 17 : 34}px;padding-left:20px;border-left:7px solid ${[C.green, C.teal, C.violet][i % 3]};border-radius:3px"><b style="font-size:21px;font-weight:800">${a}</b><p style="font-size:16.5px;font-weight:500;color:${C.muted};line-height:1.35;margin-top:2px">${b}</p></div>`).join('')) + abs(B + 36, h - B - 36 - 110, w - 2 * B - 72, 110, `<div>${logoSvg('on-dark', 30)}<p style="font-size:17px;font-weight:700;margin-top:10px">${urlLabel || 'Free to join.'}</p></div>${qrBox(110)}`, 'display:flex;justify-content:space-between;align-items:flex-end'));
print('sticker-sheet-a4', 210, 297, 'navy', (w) => { const S = [], cx = [0, 1, 2].map((i) => B + 50 + i * 232), put = (x, y, sw, sh, bg, body, r = 40) => S.push(abs(x, y, sw, sh, body, `background:${bg};border-radius:${r}px;display:grid;place-items:center;outline:6px solid #fff;overflow:hidden`)); const pill = (t, s, c = C.ink) => `<b style="font-size:${s}px;font-weight:900;letter-spacing:-.04em;line-height:1;text-align:center;color:${c}">${t}</b>`;
  put(cx[0], 70, 200, 200, '#0b1428', iconSvg(200, 0)); put(cx[1], 70, 200, 200, C.green, pill('Can you<br>dig it?', 44), 100); put(cx[2], 70, 200, 200, C.violet, `<span style="font-size:120px">🤩</span>`, 100);
  put(cx[0], 310, 432, 110, C.teal, pill('Just one more episode.', 36), 55); put(cx[2], 310, 200, 110, '#fff', logoSvg('on-light', 36), 24);
  put(cx[0], 460, 200, 200, C.violet, pill('95/100.<br>Would<br>cry again.', 36)); put(cx[1], 460, 432, 200, '#0b1428', abs(0, 0, 400, 165, shelf(['salt', 'crow', 'moss', 'paper', 'harbour', 'whale', 'nine'], 400, 165, '#22345a'), 'position:relative'));
  put(cx[0], 700, 200, 200, C.teal, `<span style="font-size:120px">😐</span>`, 100); put(cx[1], 700, 200, 200, C.green, pill('Shelve<br>it.', 58)); put(cx[2], 700, 200, 200, C.violet, pill('Backlog<br>is a love<br>language.', 34), 100);
  put(cx[0], 940, 664, 110, C.green, pill('Dig what you watch. Shelve what you play.', 31), 55); return S.join(''); });

const only = process.argv[2];
const list = jobs.filter((j) => !only || only === 'all' || j.group === only || j.path.includes(only));
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let j; (j = list.shift()); ) {
    const p = await browser.newPage({ viewport: { width: j.w, height: j.h } });
    await show(p, j.html);
    if (j.pdf) { writeFileSync(out(j.path), await p.pdf({ width: `${j.pdf[0]}mm`, height: `${j.pdf[1]}mm`, printBackground: true, pageRanges: '1' })); await p.screenshot({ path: out(j.path.replace('.pdf', '-preview.png')) }); }
    else await p.screenshot({ path: out(j.path) });
    await p.close();
  }
}));
await browser.close();
