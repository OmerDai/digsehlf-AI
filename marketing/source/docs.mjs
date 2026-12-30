// Writes the copy files, calendar, emails, gallery (index.html) and brand guidelines PDF.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KIT, launch, out, show } from './browser.mjs';
import { TAGS, calendar, captions, extras, googleAds, metaAds, slogans } from './copy.mjs';
import { COLORS } from './logos.mjs';
import { C, FACES, abs, config, headline, iconSvg, logoSvg, page, phone, posterImg, shelf, themes } from './parts.mjs';

const LINK = config.siteUrl || '[YOUR LINK]';
const fill = (s) => s.replaceAll('{link}', LINK);
const write = (path, text) => writeFileSync(out(path), text.trimStart());
const asset = (a) => (/^\d\d-/.test(a) ? `social/posts/portrait-1080x1350/${a}.png` : a);

// ── Hard limits: stop the build rather than ship copy a platform will reject ──
const problems = [];
const limit = (label, s, n) => [...s].length > n && problems.push(`${label}: ${[...s].length} > ${n}`);
captions.forEach((c) => limit(`X post ${c.id}`, fill(c.short), 280));
captions.forEach((c) => limit(`Bluesky post ${c.id}`, fill(c.short), 300));
googleAds.headlines.forEach((h) => limit(`Google headline "${h}"`, h, 30));
googleAds.descriptions.forEach((h) => limit(`Google description "${h}"`, h, 90));
googleAds.paths.forEach((h) => limit(`Google path "${h}"`, h, 15));
metaAds.forEach((a) => (limit(`Meta primary ${a.concept}`, a.primary, 125), limit(`Meta headline ${a.concept}`, a.headline, 40), limit(`Meta description ${a.concept}`, a.description, 30)));
const bios = { 'X / Threads / TikTok (short)': 'Everything you watch and play. One shelf. 🎬📺🎮', Instagram: 'Movies, TV shows & games on one shelf\n🎬 Track · Rate · Review\n👇 Create your shelf', 'X (long)': 'Track the movies, TV shows and video games you’ve watched and played, all on one shelf. Rate with a face. Follow friends. Never lose your episode.', 'LinkedIn / Facebook': 'DigShelf is one place to track the movies, TV shows and video games you’ve watched and played. Keep your place in every show, rate with a reaction, write reviews, follow friends and keep one watchlist for everything.' };
limit('TikTok bio', bios['X / Threads / TikTok (short)'], 80); limit('Instagram bio', bios.Instagram, 150); limit('X bio', bios['X (long)'], 160);
const ph = { tagline: 'Your movies, TV shows and games on one shelf', description: 'DigShelf tracks the movies, TV shows and video games you’ve watched and played. Keep your place in every show, rate with one of six faces, follow friends, and import your history from another site or your own spreadsheet.' };
limit('Product Hunt tagline', ph.tagline, 60); limit('Product Hunt description', ph.description, 260);
const seo = { title: 'DigShelf: track movies, TV shows and video games', description: 'One shelf for everything you watch and play. Track episodes, rate with a reaction, review, follow friends and import your history. Free to join.' };
limit('Page title', seo.title, 60); limit('Meta description', seo.description, 155);
if (problems.length) throw new Error(`Copy over the limit:\n${problems.join('\n')}`);

// ── Copy ──
write('copy/slogans.md', `# Slogans\n\nUse the main line first, everywhere. The others are for campaigns, once people know the name.\n\n${Object.entries(slogans).map(([k, v]) => `## ${k}\n\n${v.map((s) => `- ${s}`).join('\n')}`).join('\n\n')}\n`);
write('social/posts.md', `# Posts, ready to paste\n\nEvery post comes in three sizes: \`portrait-1080x1350\` (Instagram, Facebook, Threads), \`square-1080x1080\` (anywhere) and \`landscape-1600x900\` (X, LinkedIn, Bluesky).\nThe short version fits X’s 280-character limit. Always paste the image description into the alt-text field.\n\n${captions.map((c) => `## ${c.id}: ${c.name}\n\n![${c.alt}](posts/square-1080x1080/${c.id}.png)\n\n**Instagram, Facebook, Threads**\n\n\`\`\`\n${fill(c.long)}\n\n${TAGS[c.tags]}\n\`\`\`\n\n**X, Bluesky**\n\n\`\`\`\n${fill(c.short)}\n\`\`\`\n\n**Alt text:** ${c.alt}`).join('\n\n')}\n\n${Object.values(extras).map((c) => `## ${c.name}\n\n\`\`\`\n${fill(c.long)}\n\`\`\`\n\n**Alt text:** ${c.alt}`).join('\n\n')}\n\n## Stories\n\nThe top and bottom are left empty for the app’s own buttons.\n\n| File | Add in the app |\n|---|---|\n| 01-launch | Link sticker under the shelf |\n| 02-poll-rating | Emoji slider under the faces |\n| 03-binge-or-weekly | Poll: “All at once” / “One a week” |\n| 04-where-were-you | Link sticker on the left edge |\n| 05-template-my-three | Nothing. Post it blank, then share the filled-in ones |\n| 06-link | Link sticker under the arrow |\n`);
const csv = (rows) => '\ufeff' + rows.map((r) => r.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(',')).join('\r\n') + '\r\n';
const all = Object.fromEntries([...captions.map((c) => [c.id, c]), ...Object.entries(extras)]);
for (const row of calendar) if (row[1] !== 'Mon' || row[0]) if (!existsSync(join(KIT, asset(row[3])))) throw new Error(`Calendar points to a missing file: ${asset(row[3])}`);
writeFileSync(out('social/content-calendar.csv'), csv([['Week', 'Day', 'Format', 'File', 'Goal', 'Caption (Instagram, Facebook, Threads)', 'Caption (X, Bluesky)', 'Alt text'], ...calendar.map(([w, d, f, a, id, goal]) => [w, d, f, asset(a), goal, id ? fill(all[id].long) + (all[id].tags ? `\n\n${TAGS[all[id].tags]}` : '') : '', id ? fill(all[id].short ?? '') : '', id ? all[id].alt : ''])]));
write('ads/ad-copy.md', `# Ad copy\n\nEverything here fits the platforms’ character limits (checked when the kit is built).\n\n## Meta (Instagram and Facebook)\n\n${metaAds.map((a) => `### ${a.concept}\n\n- **Images:** \`${a.image}-1080x1080.png\`, \`${a.image}-1200x628.png\`\n- **Audience:** ${a.who}\n- **Primary text:** ${a.primary}\n- **Headline:** ${a.headline}\n- **Description:** ${a.description}\n- **Button:** ${a.cta}`).join('\n\n')}\n\nFor Reels and Stories placements, use \`video/promo-16s-portrait-1080x1920.mp4\` with the text from concept A.\n\n## Google responsive search ad\n\n**Headlines (max 30 characters)**\n\n${googleAds.headlines.map((h, i) => `${i + 1}. ${h}`).join('\n')}\n\n**Descriptions (max 90 characters)**\n\n${googleAds.descriptions.map((h, i) => `${i + 1}. ${h}`).join('\n')}\n\n**Display paths:** /${googleAds.paths.join('/')}\n\n**Keyword ideas:** movie tracker, tv show tracker, episode tracker, watchlist app, video game backlog tracker, track movies and tv shows, what episode am i on, movie diary, game tracker\n\n**Exclude:** free movies, watch online, streaming, torrent, download, cheats, walkthrough. DigShelf doesn’t stream anything, and these clicks would be wasted.\n\n## Display banners\n\nEight sizes are in \`ads/display/\`. Upload them all to a Google Display campaign and link them to the sign-up page.\n\n## How to test\n\n1. Run concepts A to D together with the same small budget and the same audience.\n2. Compare **cost per sign-up**, not clicks. A visitor who doesn’t create a shelf hasn’t worked out.\n3. Stop the weakest two, then try a new headline on the winner.\n`);
write('copy/bios.md', `# Profile bios\n\n${Object.entries(bios).map(([k, v]) => `## ${k}\n\n\`\`\`\n${v}\n\`\`\``).join('\n\n')}\n\nPut your link in the profile’s link field, not in the bio text.\n`);
write('copy/messaging.md', `
# Messaging guide

## In one sentence

DigShelf is one place to track the movies, TV shows and video games you've watched and played.

## In a paragraph

Most trackers do one thing: films, or shows, or games. DigShelf puts all three on one shelf. Tick off episodes and it keeps your place. Rate with one of six faces, or an exact score out of 100. Write reviews, follow friends, and keep one watchlist for everything. If you already track somewhere else, bring your history with you.

## Who it's for

| Person | What bugs them | What to show them first |
|---|---|---|
| **The multi-tasker** watches three shows, plays one game, sees a film at the weekend | It's spread over several apps and a notes file | One shelf for all three |
| **The couple on the sofa** | "Which episode were we on?" | Episode tracking and "Continue S3 E3" |
| **The switcher** has years of ratings somewhere else | Starting over | Import from an export or a spreadsheet |
| **The backlog owner** buys games faster than they finish them | Never knows what to play next | Game statuses and time to beat |
| **The critic** has opinions | Nobody to tell | Reviews, followers and the feed |

## Three messages, with the proof behind each

1. **It's all in one place.** Movies, TV shows and games share one profile, one watchlist and one search. Franchise pages mix all three.
2. **It keeps your place.** Episodes are tracked one by one. When a new episode airs, a finished show goes back to "watching".
3. **You don't start over.** Import a ZIP, CSV or JSON export from another site, or your own spreadsheet. Up to 5,000 titles per import. Your existing ratings always win.

## How DigShelf sounds

Like a friend with good taste and a short attention span: dry, warm, specific.

| Do | Don't |
|---|---|
| "S3 E3. You were on S3 E3." | "Effortlessly manage your viewing journey" |
| Name the real situation: the sofa, the scrolling, the spreadsheet | List features with no situation |
| Tease the habit | Tease people's taste |
| One joke per post | Three jokes per post |

**Words we use:** shelf, track, rate, face, finish, your place. **Words we skip:** content, consume, journey, ultimate, seamless, revolutionary.

**The name:** always *DigShelf*, one word, capital D and S. Never shorten it to "Shelf": several other tracking apps already use that name.

## What you can't claim (yet)

- Member numbers, reviews or press quotes. There aren't any in this kit because they'd have to be real.
- "The best", "the first" or "the only".
- An iPhone or Android app. DigShelf is a website that works on phones.
- Streaming. DigShelf tracks what you watch, it doesn't play it.
- Private profiles. Profiles are public, except the watchlist. If someone asks, say so.
`);
write('copy/replies.md', `
# Replies to common comments

Change the wording so it doesn't sound pasted.

| They say | You say |
|---|---|
| Is it free? | Yes, it's free to join. |
| Is there an app? | It's a website that works on your phone, nothing to install. |
| How is this different from what I use? | Films, shows and games live on the same shelf, with one watchlist and one profile. And you can import what you already have. |
| Can I import from [another site]? | If it lets you download your data as a ZIP, CSV or JSON, yes. Upload it as you got it and check the matches. |
| Is my profile private? | Profiles are public, except your watchlist, which only you can see. |
| A film/show/game is missing | Tell us which one from "Contact the team" at the bottom of the site and we'll look into it. |
| Can I watch things on it? | No, it's for tracking. You watch wherever you normally do. |
| What film is in the picture? I can't find it! | We made it up! All the titles in our posts are invented, posters included. |
| Where does the data come from? | Movies and TV from TMDB, games from IGDB, awards and nationality from Wikidata. |
| This is broken | Sorry about that. What were you doing, and on which device? *(Then move to a private message.)* |
| Something rude | Nothing. Or, if it's actually funny, 😐 40-59. |
`);
write('copy/launch-posts.md', `
# Launch posts

Fill in the [brackets]. These are written in your voice, so change anything that isn't true for you.

## Product Hunt

**Tagline (max 60):** ${ph.tagline}

**Description (max 260):** ${ph.description}

**Gallery, in this order:** \`website/hero-1920x1080.png\`, \`screenshots/desktop/show-page.jpg\`, \`screenshots/desktop/profile.jpg\`, \`screenshots/desktop/franchise.jpg\`, \`screenshots/desktop/import.jpg\`, \`video/promo-16s-landscape-1920x1080.mp4\`

**First comment:**

\`\`\`
Hi Product Hunt 👋

I built DigShelf because [your real reason, in one sentence].

It tracks movies, TV shows and video games on one shelf. Three things I'd love you to try:

- Rate something with a face instead of stars
- Tick off a few episodes and see it keep your place
- Import your history from another site, or from a spreadsheet

It's a website, free to join, and works on your phone. The titles in the screenshots are made up; the site has real ones.

What would make you move your list here? I'm around all day.
\`\`\`

## Hacker News (Show HN)

**Title:** Show HN: DigShelf – Track movies, TV shows and video games in one place

\`\`\`
I made a tracker for movies, TV shows and games: ${LINK}

It's Node, Express and Postgres, with plain HTML, CSS and JavaScript modules on the front: no framework and no build step.

Two parts that were more interesting than I expected:

- A show's status is never stored. It's worked out from the episodes you've watched, counting only aired ones, so a finished show becomes "in progress" again when a new episode airs.
- The history import isn't tied to any one site. The browser reads your export (ZIP, CSV or JSON), works out what the columns mean, including the rating scale, and sends only the list of titles.

Data comes from TMDB, IGDB and Wikidata. Feedback welcome, especially on imports that go wrong.
\`\`\`

## Reddit

Read each community's self-promotion rules first, and ask the moderators if you're unsure. Post where you already take part.

**Title:** I made a site that tracks movies, shows and games together. Looking for honest feedback

\`\`\`
I kept my films in one app, shows in another and games in a spreadsheet, so I made one place for all three. [Only keep this if it's true for you.]

You can tick off episodes, rate with one of six faces or a score out of 100, follow people, and import what you already have from an export or a CSV.

It's free to join: ${LINK}

What's missing before you'd actually use it?
\`\`\`

## To friends (send one at a time)

\`\`\`
Hey! I've been building a site for keeping track of movies, shows and games. Could you try it for five minutes and tell me the first thing that annoys you? ${LINK}
\`\`\`

## To a creator or newsletter

\`\`\`
Hi [name],

I liked your piece on [specific thing]. I run DigShelf, a site where people track the movies, shows and games they've finished on one shelf.

Would you like to put your own shelf together and share it? I can help you import your list if you have one. No obligation, and please say whatever you honestly think.

${LINK}
[your name]
\`\`\`
`);
write('video/scripts.md', `
# Video scripts

## Ready to post

| File | Use it for |
|---|---|
| \`promo-16s-portrait-1080x1920.mp4\` | Reels, TikTok, Shorts, Stories |
| \`promo-16s-landscape-1920x1080.mp4\` | YouTube, X, the website, Product Hunt |
| \`logo-sting-4s-1920x1080.mp4\` | Start or end of any video you record |

They have no sound. Add music inside the app you post from, so it's licensed for that app.

## Three to film yourself

Phone footage is fine. Keep each under 20 seconds and add captions.

**1. "Which episode?" (two people, one sofa)**

| Time | Picture | Words |
|---|---|---|
| 0-3s | Two people, remote in hand | "Which episode were we on?" "Four?" "No, we saw four." |
| 3-8s | Skipping through episodes, both unsure | "Seen it. Seen it. ...Have we seen this?" |
| 8-13s | Phone: show page, tap "Continue S3 E3" | "Three. We were on three." |
| 13-16s | Logo sting | On screen: DigShelf keeps your place. |

**2. "Rate it in one second" (screen recording)**

| Time | Picture | Words |
|---|---|---|
| 0-3s | End credits on a TV | "Rating every film I watched this month. No explaining." |
| 3-14s | Tap a face for each film, quickly | Just the sound of taps |
| 14-17s | One 😡, hold the shot | "...I'll explain that one." |

**3. "My spreadsheet retires" (screen recording)**

| Time | Picture | Words |
|---|---|---|
| 0-4s | Scroll through a long spreadsheet | "I've tracked every film since [year] in this." |
| 4-10s | Drop the file into Import history | "Today it retires." |
| 10-16s | The profile fills up, show the total time | "[your number]. Oh no." |
`);
write('press/press-release.md', `
# Press release

> Fill in every [bracket] before sending. The quote must be your own words.

**FOR IMMEDIATE RELEASE** · [City], [date]

## DigShelf puts movies, TV shows and video games on one shelf

*New website tracks what people watch and play, and lets them bring their history from other services*

[CITY], [DATE]. DigShelf, a website for tracking movies, TV shows and video games in one place, is now open to everyone. Members mark what they've finished, keep their place in the shows they're watching, rate and review titles, and follow friends to see what they recommend.

Ratings start with a face. Members choose one of six reactions, from "Hated it" to "Masterpiece", or set an exact score from 0 to 100.

Newcomers don't have to start from zero. DigShelf reads the export files other services provide, as well as ordinary spreadsheets, and matches the titles to its catalog. Members review any uncertain matches before anything is added.

Franchise pages gather related films, shows and games in watch order and show how much of the set a member has finished.

"[Your quote: why you built it, in one or two sentences you'd actually say out loud,]" said [name], [role] of DigShelf.

DigShelf is free to join at ${LINK}.

**About DigShelf**
DigShelf is a website for tracking the movies, TV shows and video games you've watched and played. It works on computers and phones. Movie and TV data comes from TMDB, game data from IGDB, and awards from Wikidata.

**Press contact:** [name] · [email]
**Logos and screenshots:** see the \`logos\` and \`screenshots\` folders. Titles shown in the screenshots are fictional.

###
`);
write('press/fact-sheet.md', `
# Fact sheet

| | |
|---|---|
| **Name** | DigShelf |
| **What it is** | A website for tracking movies, TV shows and video games |
| **Address** | ${LINK} |
| **Launched** | [date] |
| **Made by** | [name(s)], [place] |
| **Price** | Free to join |
| **Works on** | Any modern browser, computer or phone |
| **Data from** | TMDB (movies, TV), IGDB (games), Wikidata (awards, nationality) |
| **Contact** | [email] |

## What it does

- **Track:** movies (watched), shows (episode by episode), games (not started, playing, completed)
- **Rate:** six faces or 0 to 100. Episodes get their own score from 1 to 10
- **Review and follow:** public profiles, reviews, and a feed of people you follow
- **Watchlist:** one list for all three types, private to you, with the quickest one to finish picked out
- **Franchises:** films, shows and games together in watch order, release order or by rating
- **Import:** ZIP, CSV or JSON from other sites, or your own spreadsheet, up to 5,000 titles at a time
- **Profile stats:** total time watched and played, titles finished, up to 5 favorites per type

## Descriptions to copy

**10 words:** One shelf for the movies, shows and games you finish.

**25 words:** DigShelf tracks the movies, TV shows and video games you've watched and played. Keep your place, rate with a face, follow friends, import your history.

## Pictures

Logos: \`logos/\`. Screenshots: \`screenshots/\` (desktop 2880×1800, phone 780×1688). All titles, posters and members shown are fictional.
`);
write('website/seo-and-landing-copy.md', `
# Website copy and search

## Tags for \`public/index.html\`

The site has no link-preview tags yet, so a shared link shows up without a picture. Copy \`website/og-image-1200x630.png\` to \`public/og-image.png\` and add this inside \`<head>\`:

\`\`\`html
<title>${seo.title}</title>
<meta name="description" content="${seo.description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="DigShelf">
<meta property="og:title" content="Everything you watch and play. One shelf.">
<meta property="og:description" content="${seo.description}">
<meta property="og:url" content="${LINK}">
<meta property="og:image" content="${LINK.replace(/\/$/, '')}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Colourful book spines with film, show and game titles on a shelf.">
<meta name="twitter:card" content="summary_large_image">
\`\`\`

The picture address must be the full one, starting with \`https://\`.

## Landing page

**Headline:** Everything you watch and play. One shelf.

**Under it:** Track movies, TV shows and video games in one place. Free to join.

**Button:** Create your shelf

**Section 1: We'll keep your place**
Tick off episodes as you go. DigShelf shows what's up next, and a finished show comes back when a new episode airs.

**Section 2: Skip the stars. Pick a face.**
Six reactions, from "Hated it" to "Masterpiece". Or slide to an exact score out of 100.

**Section 3: Your friends have opinions. Good.**
Follow people and see what they watch, play, rate and review.

**Section 4: Your history comes with you**
Upload an export from another site, or your own spreadsheet. You check anything we're not sure about.

**Closing line:** What's on your shelf? **Button:** Create your shelf

## Questions and answers

**Is DigShelf free?** Yes, it's free to join.

**Is there an app to install?** No. DigShelf is a website and works in your phone's browser.

**Can I bring my ratings from another site?** Yes, if it lets you download your data as a ZIP, CSV or JSON file. A spreadsheet with a Title column works too.

**Who can see my profile?** Profiles are public. Your watchlist is only visible to you.

**Can I watch movies on DigShelf?** No. DigShelf keeps track of what you watch and play.
`);
write('plan/launch-plan.md', `
# Launch plan

## Before you promote anything

I checked the site's code while making this kit. These are missing, and they matter once strangers arrive:

- [ ] **Privacy policy and terms.** The site has neither. It collects email addresses, and ad platforms expect a privacy policy.
- [ ] **Data licences.** TMDB's free API doesn't cover commercial use; that needs a written agreement. IGDB also asks commercial projects to arrange a partnership. If you plan to earn money from DigShelf, settle both first. ([TMDB terms](https://www.themoviedb.org/api-terms-of-use), [TMDB FAQ](https://developer.themoviedb.org/docs/faq), [IGDB docs](https://api-docs.igdb.com/))
- [ ] **TMDB's logo in the footer.** Their terms ask for the logo. The footer only has the text.
- [ ] **"Forgot password".** There's no way to reset one, so someone who forgets is locked out.
- [ ] **Link preview.** Add the tags in \`website/seo-and-landing-copy.md\`, or shared links show no picture.
- [ ] **A full catalog.** An empty shelf loses visitors. Import popular movies, shows and games first.
- [ ] **A server that stays awake.** The blueprint uses Render's free plan, which sleeps when idle, so the first visitor waits. Upgrade for launch week.
- [ ] **The name.** I found no other product called DigShelf in a quick web search. That isn't a trademark check; do one before you print or pay for ads.
- [ ] **Your address in the images.** See the README: set it once, rebuild, and it appears on posters, flyers (with a QR code), posts and videos.

## The five weeks

| Week | Goal | Do |
|---|---|---|
| **0. Get ready** | 10 to 20 friends with real shelves | Finish the list above. Set up accounts. Message friends one at a time and fix what annoys them |
| **1. Launch** | First strangers | Post the video. Product Hunt or Show HN on a weekday morning (US time), and stay online to answer |
| **2. Teach** | New members do something | Carousel, episode tracking. Send the welcome email |
| **3. Switchers** | People bring their history | Import post, Reddit, first small ad test |
| **4 and 5. Community** | People post for you | #OnMyShelf, share members' shelves, creators |

Day-by-day posts, captions included: \`social/content-calendar.csv\` (opens in Excel or Google Sheets).

## Where to spend your time

1. **Friends and communities you're already in.** Slow, and it works.
2. **Short video** (TikTok, Reels, Shorts). Film the sofa script first.
3. **Threads, X, Bluesky.** Reply to people asking "what should I watch?" with a real answer. Only mention DigShelf if it helps.
4. **Ads last.** Wait until people who join come back by themselves, or you're paying for visitors who leave.

## What to measure

Write these down every Monday:

| Number | Why |
|---|---|
| New members | Is anyone coming? |
| Share who track 5 or more titles in their first week | Do they get it? **The one that matters most** |
| Share who come back in week two | Do they stay? |
| Imports finished | Are switchers switching? |
| Follows per member | Is it social yet? |

If the second number is low, fix the first five minutes on the site before doing more marketing.

## A small ad test

- Four concepts, same audience, same budget, 7 days.
- Send clicks to the sign-up page.
- Decide on cost per sign-up. Stop two, keep two.
- Decide the total you can lose before you start.
`);
write('video/storyboard.md', `
# Promo storyboard (16 seconds)

| Time | Picture | Text on screen |
|---|---|---|
| 0.0-3.6 | Spines drop onto a shelf one by one; the last one leans | Everything you watch and play. |
| 3.6-6.4 | Six faces pop up | Skip the stars. Pick a face. |
| 6.4-9.4 | A phone slides up: "Continue S3 E3" | "Which episode were we on?" |
| 9.4-12.2 | A spreadsheet, then its titles land on a shelf | Your history comes with you. |
| 12.2-16.0 | The three spines of the logo drop in | One shelf. Create your shelf |
`);

// ── Emails ── (tables + inline styles, no images, so they work in every mail app)
const mailLogo = `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="vertical-align:bottom;padding-right:10px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${[[22, '#44f565'], [17, '#2dd4bf'], [20, '#a78bfa']].map(([h, c]) => `<td style="vertical-align:bottom;padding-right:3px"><div style="width:5px;height:${h}px;background:${c};border-radius:2px;font-size:0;line-height:0">&nbsp;</div></td>`).join('')}</tr></table></td><td style="font:800 21px/24px Inter,Arial,sans-serif;color:#eaf0fa;letter-spacing:-.5px">Dig<span style="color:#44f565">Shelf</span></td></tr></table>`;
const p = (t) => `<p style="margin:0 0 18px;font:400 16px/25px Inter,Arial,sans-serif;color:#c9d3e6">${t}</p>`;
const step = (c, a, b) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px"><tr><td width="6" style="background:${c};border-radius:3px;font-size:0">&nbsp;</td><td style="padding:2px 0 2px 16px;font:400 15px/22px Inter,Arial,sans-serif;color:#9ba9c2"><b style="color:#eaf0fa;font-size:16px">${a}</b><br>${b}</td></tr></table>`;
const href = config.siteUrl ? config.siteUrl.replace(/\/$/, '') : 'https://YOUR-SITE';
const mail = ({ file, subject, preview, h1, body, button, path }) => write(`email/${file}.html`, `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>${subject}</title></head>
<!-- Subject: ${subject} | Preview: ${preview} -->
<body style="margin:0;padding:0;background:#060c1a"><div style="display:none;max-height:0;overflow:hidden">${preview}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#060c1a"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:0 0 34px">${mailLogo}</td></tr>
<tr><td><h1 style="margin:0 0 20px;font:900 36px/38px Inter,Arial,sans-serif;letter-spacing:-1.4px;color:#eaf0fa">${h1}</h1>${body}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 34px"><tr><td bgcolor="#44f565" style="border-radius:99px"><a href="${href}${path}" style="display:inline-block;padding:14px 26px;font:800 16px/20px Inter,Arial,sans-serif;color:#04140a;text-decoration:none">${button}</a></td></tr></table></td></tr>
<tr><td style="border-top:1px solid #22345a;padding:20px 0;font:400 12px/19px Inter,Arial,sans-serif;color:#8492ad">You're getting this because you signed up for DigShelf.<br>[Your postal address] &middot; <a href="{{unsubscribe_link}}" style="color:#8492ad">Unsubscribe</a></td></tr></table></td></tr></table></body></html>
`);
const mails = [
  { file: '01-welcome', when: 'Right after sign-up', subject: 'Your shelf is empty. Let’s fix that.', preview: 'Three quick things to put on it.', h1: 'Your shelf is empty. <span style="color:#44f565">Let’s fix that.</span>', body: p('Welcome to DigShelf. Three things worth doing first:') + step('#44f565', 'Add the last thing you finished', 'Film, show or game. Search for it and give it a face.') + step('#2dd4bf', 'Mark where you are in a show', 'Tick off the episodes you’ve seen and we’ll keep your place.') + step('#a78bfa', 'Bring your history', 'Got a list somewhere else? Upload the export or a spreadsheet.'), button: 'Open your shelf', path: '/' },
  { file: '02-launch', when: 'Launch day, to people who asked to hear from you', subject: 'DigShelf is open', preview: 'Movies, shows and games. One shelf.', h1: 'Everything you watch and play. <span style="color:#44f565">One shelf.</span>', body: p('DigShelf is open, and it’s free to join.') + p('Keep your place in every show, rate what you finish with one of six faces, and see what your friends think. If you already track somewhere else, bring your history with you.') + p('Try it, then reply and tell me the first thing that annoyed you. I read every answer.') + p('[Your name]'), button: 'Create your shelf', path: '/register' },
  { file: '03-bring-your-history', when: 'Day 3, to members who haven’t imported', subject: 'You don’t have to start over', preview: 'Your old ratings can come with you.', h1: 'You don’t have to <span style="color:#44f565">start over.</span>', body: step('#44f565', '1. Download your data', 'Look in the other site’s settings under Data, Privacy or Export. A spreadsheet saved as CSV works too.') + step('#2dd4bf', '2. Drop it into DigShelf', 'ZIP, CSV or JSON, exactly as you got it.') + step('#a78bfa', '3. Check the matches', 'We’ll ask about anything we’re unsure of. Nothing already on your shelf changes.'), button: 'Import my history', path: '/import' },
  { file: '04-come-back', when: 'After 30 quiet days', subject: 'Which episode were you on?', preview: 'We remember, even if you don’t.', h1: 'Which episode <span style="color:#44f565">were you on?</span>', body: p('We kept your place. Everything on your shelf is just as you left it.') + p('Finished something since? Give it a face. It takes one tap.'), button: 'Pick up where you left off', path: '/' },
];
mails.forEach(mail);
write('email/README.md', `# Emails\n\nPaste the HTML into your email tool (Mailchimp, Brevo, Resend and so on). DigShelf itself doesn't send email.\n\n| File | When to send | Subject | Preview text |\n|---|---|---|---|\n${mails.map((m) => `| \`${m.file}.html\` | ${m.when} | ${m.subject} | ${m.preview} |`).join('\n')}\n\nBefore sending:\n\n- Replace \`https://YOUR-SITE\` (or set your address and rebuild, see the main README), \`[Your postal address]\` and \`[Your name]\`.\n- Swap \`{{unsubscribe_link}}\` for your tool's own unsubscribe tag.\n- Only send marketing email to people who agreed to it. Signing up for an account isn't the same as agreeing to a newsletter in many countries, so add a tick box to the sign-up form.\n`);

// ── Brand guidelines (PDF) ──
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return ((x + 0.05) / (y + 0.05)).toFixed(1); };
const PW = 1600, PH = 900;
const slide = (theme, title, body, n) => page(PW, PH, theme, abs(90, 70, 1420, 90, `<h1 style="font-size:56px">${title}</h1>`) + abs(90, 190, 1420, 610, body) + abs(90, 836, 1420, 30, `<span style="font-size:17px;font-weight:600;color:${themes[theme].sub}">DigShelf brand guidelines</span><span style="font-size:17px;font-weight:600;color:${themes[theme].sub}">${n}</span>`, 'display:flex;justify-content:space-between'));
const txt = (t, size = 25, color = C.muted) => `<p style="font-size:${size}px;line-height:1.45;font-weight:500;color:${color};margin-bottom:${size * 0.7}px">${t}</p>`;
const tile = (x, y, w, h, bg, body, label) => abs(x, y, w, h, body, `background:${bg};border-radius:18px;display:grid;place-items:center;overflow:hidden`) + (label ? abs(x, y + h + 12, w, 60, `<span style="font-size:18px;font-weight:600;color:${C.muted};line-height:1.35;display:block">${label}</span>`) : '');
const sw = (x, name, hex, use, ink) => abs(x, 0, 266, 330, `<b style="font-size:29px;font-weight:800">${name}</b><span style="font-size:20px;font-weight:600;margin-top:8px">${hex.toUpperCase()}</span><span style="font-size:18px;font-weight:500;margin-top:auto;line-height:1.35">${use}</span>`, `background:${hex};color:${ink};border-radius:18px;padding:26px;display:flex;flex-direction:column;border:2px solid #22345a`);
const pages = [
  page(PW, PH, 'navy', abs(90, 80, 700, 80, logoSvg('on-dark', 60)) + abs(90, 560, 700, 260, headline('Brand guidelines', 104)) + abs(800, 160, 710, 640, shelf(['salt', 'crow', 'moss', 'paper', 'harbour', 'vanta', 'nine', 'whale'], 710, 640, '#22345a'))),
  slide('navy', 'The idea', abs(0, 10, 640, 560, txt('Everything you finish becomes a spine on your shelf. The logo is three of them: a film, a show and a game. The last one leans because someone just took it down.', 32, C.text) + txt('So when a layout needs something, reach for a shelf of spines before anything else. It’s ours, it works at any size, and it explains the product without a word.')) + abs(760, 20, 600, 520, logoSvg('on-dark', 480, 'mark'), 'display:grid;place-items:center'), 2),
  slide('navy', 'Logo versions', tile(0, 0, 680, 250, '#0d1a33', logoSvg('on-dark', 84), 'Horizontal. The default.') + tile(740, 0, 320, 250, '#0d1a33', logoSvg('on-dark', 150, 'stacked'), 'Stacked. For narrow spaces.') + tile(1100, 0, 320, 250, '#0d1a33', iconSvg(150), 'App icon. For profile pictures.') + tile(0, 330, 440, 200, '#ffffff', logoSvg('on-light', 64), 'On white: use the on-light version. Its colours are darker.') + tile(490, 330, 440, 200, C.green, logoSvg('black', 64), 'On brand colours: black only.') + tile(980, 330, 440, 200, '#4a5670', logoSvg('white', 64), 'On photos or mid-tones: white only.'), 3),
  slide('navy', 'Space and size', tile(0, 0, 820, 380, '#0d1a33', `<div style="border:2px dashed ${C.teal};padding:97px;position:relative">${logoSvg('on-dark', 110)}<span style="position:absolute;left:16px;top:28px;font-size:18px;font-weight:700;color:${C.teal}">1 spine height</span></div>`) + abs(900, 0, 520, 560, txt('Leave space the height of the tallest spine on every side.', 28, C.text) + txt('Smallest size: 90 px wide on screen, 25 mm in print. Below that, use the mark or app icon alone.') + txt('Colour order is fixed: green, teal, violet. They stand for movies, TV shows and games.')), 4),
  slide('navy', 'Please don’t', [['Recolour it', logoSvg('on-dark', 60).replaceAll('#44f565', '#ff8a3d')], ['Stretch it', `<div style="transform:scale(1.3,.7)">${logoSvg('on-dark', 60)}</div>`], ['Straighten the third spine', logoSvg('on-dark', 60).replace(/rotate\(10 [^)]*\)/, 'rotate(0)')], ['Tilt it', `<div style="transform:rotate(-14deg)">${logoSvg('on-dark', 60)}</div>`], ['Put colour on colour', `<div style="background:${C.violet};padding:60px 90px">${logoSvg('on-dark', 60)}</div>`], ['Shorten the name', `<b style="font-size:54px;font-weight:800;letter-spacing:-.03em;color:${C.green}">Shelf</b>`]].map(([l, b], i) => tile((i % 3) * 490, Math.floor(i / 3) * 300, 440, 220, '#0d1a33', b, l)).join(''), 5),
  slide('navy', 'Colour', sw(0, 'Night', '#060c1a', 'Backgrounds', C.text) + sw(288, 'Green', '#44f565', 'Movies. Buttons. One accent per layout', C.ink) + sw(576, 'Teal', '#2dd4bf', 'TV shows', C.ink) + sw(864, 'Violet', '#a78bfa', 'Video games', C.ink) + sw(1152, 'Paper', '#eaf0fa', 'Text on Night', C.ink) + abs(0, 370, 1420, 240, txt(`Dark layouts use Night with Paper text and one green phrase. Bright layouts fill the whole background with green, teal or violet and use near-black text.`, 26, C.text) + txt(`Contrast: green on Night ${contrast('#44f565', C.bg)}:1, Paper on Night ${contrast('#eaf0fa', C.bg)}:1, black on green ${contrast('#04140a', '#44f565')}:1, black on violet ${contrast('#04140a', '#a78bfa')}:1. Bright green on white is only ${contrast('#44f565', '#ffffff')}:1, so on white use the darker green ${COLORS['on-light'].shelf.toUpperCase()} (${contrast(COLORS['on-light'].shelf, '#ffffff')}:1).`, 22)), 6),
  slide('navy', 'Type', abs(0, 0, 760, 560, `<h1 style="font-size:210px">Inter</h1><div style="margin-top:36px">${headline('Headlines: Black 900, tight.', 46)}</div><p style="font-size:26px;font-weight:600;color:${C.muted};margin-top:22px">Supporting lines: SemiBold 600.</p><p style="font-size:22px;font-weight:400;color:${C.muted};margin-top:14px">Longer text: Regular 400.</p>`) + abs(840, 20, 580, 540, txt('One family for everything. It’s free, open-source, and already the font of the site.', 28, C.text) + txt('Headlines: letter-spacing -4.5%, line height 98%. Two to nine words. Sentence case, with a full stop.') + txt('No all-caps, no outlines, no shadows on text.') + txt('Get it at rsms.me/inter')), 7),
  slide('navy', 'Pictures', abs(0, 0, 700, 480, ['moss', 'salt', 'kitchen'].map((k, i) => abs(i * 235, 0, 215, 330, posterImg(k, 215))).join('')) + abs(0, 370, 690, 230, txt('Real posters belong to the studios. For ads and posts, use the invented titles in this kit, or get permission.', 26, C.text)) + abs(790, 0, 290, 610, phone('show-progress', 290, 610)) + abs(1130, 0, 290, 560, txt('Show the real site, on a phone when you can.', 24, C.text) + txt('Crop to the part you’re talking about.', 22) + txt('Never fake a screen, a rating or a member count.', 22)), 8),
  slide('violet', 'Voice', abs(0, 0, 640, 580, `<p style="font-size:34px;line-height:1.35;font-weight:700">A friend with good taste and a short attention span: dry, warm, specific.</p><p style="font-size:24px;line-height:1.5;font-weight:600;color:#33207a;margin-top:28px">Start with a situation people know: the sofa, the scrolling, the spreadsheet. Then say what DigShelf does about it. Then stop.</p>`) + abs(740, 0, 680, 580, [['Yes', '“S3 E3. You were on S3 E3.”'], ['No', '“Effortlessly manage your viewing journey.”'], ['Yes', '“40 minutes choosing. 20 minutes watching. Asleep.”'], ['No', '“The ultimate all-in-one entertainment hub!”']].map(([y, q]) => `<div style="background:#cbbafe;border-radius:16px;padding:22px 28px;margin-bottom:18px;display:flex;gap:24px;align-items:center"><b style="font-size:24px;font-weight:900;width:44px">${y}</b><span style="font-size:25px;font-weight:600">${q}</span></div>`).join('')), 9),
];
const browser = await launch();
{ const p = await browser.newPage({ viewport: { width: PW, height: PH } });
  await show(p, `<style>html{background:#060c1a}@page{size:${PW}px ${PH}px;margin:0}body{margin:0!important;width:auto!important;height:auto!important;overflow:visible!important}.pg{position:relative;width:${PW}px;height:${PH}px;overflow:hidden;break-after:page}.pg:last-child{break-after:auto}</style>` + pages.map((html, i) => { const [, css, body] = html.match(/<style>([\s\S]*?)<\/style>([\s\S]*)$/); const theme = i === 8 ? 'violet' : 'navy'; return `${i ? '' : `<style>${css}</style>`}<div class="pg" style="background:${themes[theme].bg};color:${themes[theme].fg}">${body}</div>`; }).join(''));
  writeFileSync(out('brand/brand-guidelines.pdf'), await p.pdf({ width: `${PW}px`, height: `${PH}px`, printBackground: true, preferCSSPageSize: true }));
  await p.close(); }
await browser.close();
writeFileSync(out('brand/colors.json'), JSON.stringify({ night: C.bg, navy: C.navy, green: C.green, teal: C.teal, violet: C.violet, paper: C.text, muted: C.muted, onWhite: { green: COLORS['on-light'].shelf, teal: '#0d9488', violet: '#7c5cf0' } }, null, 2) + '\n');

// ── Gallery ──
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const copyBox = (label, text) => `<div class="copy"><div><b>${label}</b><button type="button">Copy</button></div><pre>${esc(text)}</pre></div>`;
const figs = (list, cls = '') => `<div class="grid ${cls}">${list.map(([src, label]) => `<a href="${src}" class="fig">${src.endsWith('.mp4') ? `<video src="${src}" controls muted preload="metadata"></video>` : `<img src="${src}" alt="${esc(label)}" loading="lazy">`}<span>${label}</span></a>`).join('')}</div>`;
const sec = (id, title, intro, body) => `<section id="${id}"><h2>${title}</h2><p class="intro">${intro}</p>${body}</section>`;
const logos = (theme) => ['horizontal', 'stacked', 'mark', 'tagline'].map((l) => `<a href="logos/svg/digshelf-${l}-${theme}.svg" class="logo ${theme}"><img src="logos/svg/digshelf-${l}-${theme}.svg" alt="${l} logo, ${theme}"></a>`).join('');
const sections = [
  ['posts', 'Posts', 'Twelve posts, each in three sizes with captions. Click a picture to open it.', captions.map((c) => `<article class="post"><div><a href="social/posts/portrait-1080x1350/${c.id}.png"><img src="social/posts/portrait-1080x1350/${c.id}.png" alt="${esc(c.alt)}" loading="lazy"></a><p class="sizes">Sizes: <a href="social/posts/portrait-1080x1350/${c.id}.png">portrait</a> <a href="social/posts/square-1080x1080/${c.id}.png">square</a> <a href="social/posts/landscape-1600x900/${c.id}.png">landscape</a></p></div><div><h3>${c.name}</h3>${copyBox('Instagram, Facebook, Threads', `${fill(c.long)}\n\n${TAGS[c.tags]}`)}${copyBox('X, Bluesky', fill(c.short))}${copyBox('Alt text', c.alt)}</div></article>`).join('')],
  ['video', 'Video', 'Silent, so you can add licensed music in the app you post from.', figs([['video/promo-16s-landscape-1920x1080.mp4', 'Promo, landscape'], ['video/logo-sting-4s-1920x1080.mp4', 'Logo sting'], ['video/promo-16s-portrait-1080x1920.mp4', 'Promo, portrait']], 'videos') + copyBox('Caption', fill(extras.video.long))],
  ['stories', 'Stories and carousel', 'Top and bottom are kept clear for the app’s own buttons.', figs(['01-launch', '02-poll-rating', '03-binge-or-weekly', '04-where-were-you', '05-template-my-three', '06-link'].map((s) => [`social/stories-1080x1920/${s}.png`, s]), 'six') + figs([1, 2, 3, 4, 5, 6].map((i) => [`social/carousel-getting-started/slide-${i}.png`, `Carousel ${i}`]), 'six') + copyBox('Carousel caption', fill(extras.carousel.long))],
  ['slogans', 'Slogans', 'The main line goes first, everywhere.', Object.entries(slogans).map(([k, v]) => `<h3>${k}</h3><ul class="slogans">${v.map((s) => `<li>${s}</li>`).join('')}</ul>`).join('')],
  ['logos', 'Logos', 'Click for the SVG. PNG copies and app icons are in the logos folder.', `<div class="logos">${['on-dark', 'on-light', 'white', 'black'].map(logos).join('')}</div>`],
  ['headers', 'Profile and headers', '', figs([['social/headers/x-header-1500x500.png', 'X header'], ['social/headers/facebook-cover-1640x624.png', 'Facebook cover'], ['social/headers/linkedin-cover-1128x191.png', 'LinkedIn cover'], ['social/headers/youtube-banner-2560x1440.png', 'YouTube banner'], ['website/og-image-1200x630.png', 'Link preview'], ['website/hero-1920x1080.png', 'Website hero']])],
  ['ads', 'Ads', 'Four social concepts and eight banner sizes. Texts are in ads/ad-copy.md.', figs(metaAds.map((a) => [`${a.image}-1080x1080.png`, a.concept]), 'four') + `<div class="banners">${['970x250-billboard', '728x90-leaderboard', '300x600-half-page', '336x280-large-rectangle', '300x250-medium-rectangle', '160x600-skyscraper', '320x100-large-mobile', '320x50-mobile'].map((b) => `<a href="ads/display/${b}.png"><img src="ads/display/${b}.png" alt="${b} banner" loading="lazy"></a>`).join('')}</div>`],
  ['print', 'Print', 'PDFs with 3 mm bleed. Set your site address first, so it’s on them.', figs(['poster-a3', 'poster-a3-faces', 'flyer-a5-front', 'flyer-a5-back', 'sticker-sheet-a4'].map((x) => [`print/${x}-preview.png`, x]), 'five')],
  ['screens', 'Screenshots', 'The real site, with invented titles.', figs(['home', 'show-page', 'profile', 'franchise', 'watchlist', 'movies'].map((s) => [`screenshots/desktop/${s}.jpg`, s])) + figs(['home', 'show-progress', 'rating', 'episodes', 'feed', 'profile-stats'].map((s) => [`screenshots/mobile/${s}.jpg`, s]), 'six')],
];
const docsList = [['plan/launch-plan.md', 'Launch plan and checklist'], ['social/content-calendar.csv', 'Content calendar'], ['brand/brand-guidelines.pdf', 'Brand guidelines'], ['copy/messaging.md', 'Messaging guide'], ['copy/launch-posts.md', 'Launch posts'], ['copy/bios.md', 'Bios'], ['copy/replies.md', 'Comment replies'], ['ads/ad-copy.md', 'Ad copy'], ['email/README.md', 'Emails'], ['press/press-release.md', 'Press release'], ['press/fact-sheet.md', 'Fact sheet'], ['website/seo-and-landing-copy.md', 'Website copy'], ['video/scripts.md', 'Video scripts']];
for (const [f] of docsList) if (!existsSync(join(KIT, f))) throw new Error(`Missing ${f}`);
write('index.html', `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DigShelf marketing kit</title><link rel="icon" href="logos/icons/favicon-32.png">
<style>*{box-sizing:border-box}html{scroll-behavior:smooth;color-scheme:dark}body{margin:0;background:#060c1a;color:#eaf0fa;font:16px/1.5 Inter,system-ui,sans-serif}a{color:inherit}main,header{width:min(1240px,100% - 40px);margin:auto}header{padding:56px 0 24px}header img{height:44px}h1{font-size:clamp(38px,6vw,72px);font-weight:900;letter-spacing:-.045em;line-height:1;margin:44px 0 16px}h1 em{font-style:normal;color:#44f565}h2{font-size:38px;font-weight:900;letter-spacing:-.035em;margin:0 0 6px}h3{font-size:20px;margin:26px 0 10px}.intro{color:#9ba9c2;margin:0 0 26px}section{padding:56px 0;scroll-margin-top:50px}nav{position:sticky;top:0;z-index:5;background:#060c1a;border-bottom:1px solid #22345a}nav div{width:min(1240px,100% - 40px);margin:auto;display:flex;gap:22px;overflow:auto;padding:14px 0}nav a{text-decoration:none;font-weight:600;color:#9ba9c2;white-space:nowrap}nav a:hover{color:#44f565}.docs{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:4px 28px;padding:0;list-style:none}.docs a{display:block;padding:8px 0 8px 14px;border-left:5px solid #44f565;text-decoration:none;font-weight:600;margin:4px 0}.docs li:nth-child(3n+2) a{border-color:#2dd4bf}.docs li:nth-child(3n) a{border-color:#a78bfa}.docs a:hover{color:#44f565}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,370px),1fr));gap:24px;align-items:start;margin-bottom:30px}.grid.six{grid-template-columns:repeat(auto-fill,minmax(170px,1fr))}.grid.five,.grid.four{grid-template-columns:repeat(auto-fill,minmax(210px,1fr))}.fig{text-decoration:none;color:#9ba9c2;font-size:14px}.fig img,.fig video,.post img{width:100%;display:block;border-radius:10px;margin-bottom:8px}.videos .fig:nth-child(3){max-width:260px}.post{display:grid;grid-template-columns:minmax(0,340px) minmax(0,1fr);gap:36px;margin-bottom:56px}.post h3{font-size:26px;margin:0 0 14px;letter-spacing:-.02em}.sizes{color:#9ba9c2;font-size:14px;margin:4px 0}.copy{background:#0d1a33;border-radius:12px;padding:14px 18px;margin-bottom:12px}.copy div{display:flex;justify-content:space-between;align-items:center;font-size:14px;color:#9ba9c2}.copy pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:8px 0 0}button{font:700 13px Inter,system-ui,sans-serif;background:#44f565;color:#04140a;border:0;border-radius:99px;padding:7px 16px;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid #a78bfa;outline-offset:3px}.slogans{list-style:none;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:6px 34px;font-size:21px;font-weight:700;letter-spacing:-.02em}.logos{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:14px}.logo{height:150px;display:grid;place-items:center;border-radius:12px;background:#0d1a33}.logo img{max-width:190px;max-height:84px;height:84px}.logo.on-light{background:#fff}.logo.black{background:#44f565}.logo.white{background:#4a5670}.banners{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start}.banners img{max-width:100%;display:block}@media(max-width:720px){.post{grid-template-columns:1fr}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}</style></head>
<body><header><img src="logos/svg/digshelf-horizontal-on-dark.svg" alt="DigShelf"><h1>Marketing kit. <em>One shelf.</em></h1><p class="intro">Start with the launch plan, then post from the calendar.</p><ul class="docs">${docsList.map(([f, l]) => `<li><a href="${f}">${l}</a></li>`).join('')}</ul></header>
<nav aria-label="Sections"><div>${sections.map(([id, t]) => `<a href="#${id}">${t}</a>`).join('')}</div></nav><main>${sections.map((s) => sec(...s)).join('')}</main>
<script>document.addEventListener('click',async(e)=>{const b=e.target.closest('.copy button');if(!b)return;const pre=b.closest('.copy').querySelector('pre');try{await navigator.clipboard.writeText(pre.textContent);b.textContent='Copied'}catch{getSelection().selectAllChildren(pre);b.textContent='Press Ctrl+C'}setTimeout(()=>b.textContent='Copy',1600)})</script></body></html>
`);
for (const m of readFileSync(join(KIT, 'index.html'), 'utf8').matchAll(/(?:src|href)="([^"#][^"]*)"/g)) if (!existsSync(join(KIT, m[1]))) throw new Error(`Gallery link is broken: ${m[1]}`);
console.log('Copy, emails, guidelines and gallery written. All limits and links OK.');
