# DigShelf marketing kit

**Open `index.html` in a browser first.** It shows everything in one page, with copy buttons for the captions.
Then read [`plan/launch-plan.md`](plan/launch-plan.md): it starts with a short list of things to fix on the site before you promote it.

| Folder | What's inside |
|---|---|
| `brand/` | Brand guidelines (PDF) and colour values |
| `logos/` | Logo in 4 layouts × 4 colour versions (SVG, PNG), app icons, favicons |
| `social/` | 12 posts in 3 sizes, a 6-slide carousel, 6 stories, profile picture, 4 headers, captions, 5-week calendar |
| `video/` | 16-second promo (portrait, landscape), logo sting, scripts to film yourself |
| `ads/` | 8 banner sizes, 4 social ad concepts in 2 sizes, ad texts |
| `copy/` | Slogans, messaging guide, bios, comment replies, launch posts for Product Hunt, Hacker News and Reddit |
| `email/` | 4 ready-made emails (HTML) |
| `press/` | Press release and fact sheet |
| `print/` | 2 posters (A3), a flyer (A5), a sticker sheet (A4), as PDFs with 3 mm bleed |
| `website/` | Link-preview image, hero image, search tags, landing page text |
| `screenshots/` | Real screenshots of the site, computer and phone |
| `plan/` | Launch plan, checklist, what to measure |
| `source/` | The code that makes all of this |

## Before you use it

1. **Add your address.** It isn't in the images yet, because it wasn't in the code. See below.
2. **Fill in the [brackets]** in the press release, launch posts and emails: names, dates, quotes.
3. **Don't print yet.** Posters and flyers need the address on them first. Ask the printer to convert to CMYK, and check a proof: the bright green will look duller on paper.

All film, show and game titles in the images are invented, and so are the members and their reviews. That avoids using studios' posters without permission. Don't present those reviews as real ones.

## Add your address and rebuild

Needs Node 20+, [Playwright](https://playwright.dev) with Chromium, ffmpeg, ImageMagick and the Noto Color Emoji font.

1. Put the address in `source/config.json`: `{ "siteUrl": "https://your-site.com" }`
2. Run:

```bash
cd marketing/source && npm install && node build.mjs
```

It appears on the posts, posters, flyer and video, with a QR code on printed pieces, and in every caption and email.
The build stops if a text is too long for its platform or a link is broken.

To change words or post ideas, edit `source/copy.mjs` (captions, slogans, ads) or `source/posts.mjs` (words in the images).

**New screenshots** (only when the site's design changes): run the site on an empty database whose name contains `digshelf_demo`, fill it with `source/seed-demo.mjs`, then run `source/screenshots.mjs`. Never use your real database.

## Fonts and credits

Inter, Anton, Abril Fatface, Righteous and Space Mono (all SIL Open Font License). Emoji: Noto Color Emoji by Google (SIL Open Font License).
