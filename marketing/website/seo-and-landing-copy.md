# Website copy and search

## Tags for `public/index.html`

The site has no link-preview tags yet, so a shared link shows up without a picture. Copy `website/og-image-1200x630.png` to `public/og-image.png` and add this inside `<head>`:

```html
<title>DigShelf: track movies, TV shows and video games</title>
<meta name="description" content="One shelf for everything you watch and play. Track episodes, rate with a reaction, review, follow friends and import your history. Free to join.">
<meta property="og:type" content="website">
<meta property="og:site_name" content="DigShelf">
<meta property="og:title" content="Everything you watch and play. One shelf.">
<meta property="og:description" content="One shelf for everything you watch and play. Track episodes, rate with a reaction, review, follow friends and import your history. Free to join.">
<meta property="og:url" content="[YOUR LINK]">
<meta property="og:image" content="[YOUR LINK]/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Colourful book spines with film, show and game titles on a shelf.">
<meta name="twitter:card" content="summary_large_image">
```

The picture address must be the full one, starting with `https://`.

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
