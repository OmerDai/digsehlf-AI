// All post copy in one place. docs.mjs turns it into the Markdown, CSV and gallery versions.
// {link} becomes your address from config.json, or [YOUR LINK] until you set it.
export const TAGS = {
  core: '#DigShelf #WhatToWatch #NowWatching',
  games: '#DigShelf #NowPlaying #Backlog',
  film: '#DigShelf #FilmTok #MovieNight',
};
export const captions = [
  { id: '01-launch', name: 'Launch', long: `Three apps, two notes and one spreadsheet. That’s how a lot of us keep track of what we watch and play.\n\nDigShelf puts it on one shelf: movies, TV shows and video games. Track where you are, rate what you finish, and see what your friends are into.\n\nWhat’s going on your shelf first?\n\n{link}`, short: `Movies in one app. Shows in another. Games in a spreadsheet you stopped updating in March.\n\nDigShelf puts all three on one shelf. Track, rate, review, follow friends.\n\n{link}`, tags: 'core', alt: 'Colourful book spines with film, show and game titles standing on a shelf. Text: Everything you watch and play. One shelf.' },
  { id: '02-rate-with-a-face', name: 'Six faces', long: `Is it a 3.5 or a 4? You’ve been staring at the stars for a full minute.\n\nOn DigShelf you pick a face. 😡 😕 😐 😊 😍 🤩\nFeeling precise? Slide to an exact score out of 100.\n\nWhich face does the last thing you watched get?`, short: `Is it a 3.5 or a 4? Doesn’t matter. Pick a face.\n\n😡 😕 😐 😊 😍 🤩\n\n(Or slide to an exact score out of 100. We know who you are.)`, tags: 'core', alt: 'Six emoji from angry to star-struck, each with a label and score range. Text: Skip the stars. Pick a face.' },
  { id: '03-where-were-you', name: 'Which episode', long: `“Wait, which episode were we on?”\n\nEvery couple. Every Tuesday. Every show with eight-episode seasons and a two-year gap.\n\nTick off episodes on DigShelf and it shows you what’s next. New episode airs? The show moves itself back to “watching”.\n\nTag the person who always watches ahead.`, short: `“Wait, which episode were we on?”\n\nS3 E3. You were on S3 E3.\n\nDigShelf keeps your place in every show.\n\n{link}`, tags: 'core', alt: 'A phone showing a TV show page with 18 of 24 episodes watched and a button to continue at season 3, episode 3.' },
  { id: '04-import', name: 'Import', long: `Starting over is the worst part of trying something new. So don’t.\n\nDownload your data from the site you use now, or save your own spreadsheet as a CSV, and drop it into DigShelf. It reads titles, years, ratings, dates and what you still want to watch.\n\nAnything it isn’t sure about, you check first. Nothing already on your shelf gets overwritten.\n\n{link}`, short: `Yes, you can bring your history.\n\nUpload the export from the site you use now, or your own spreadsheet. DigShelf matches the titles and you check anything it’s unsure about.\n\n{link}`, tags: 'core', alt: 'A spreadsheet of titles and ratings above a shelf where the same titles stand as book spines. Text: Your history comes with you.' },
  { id: '05-watchlist', name: 'Watchlist', long: `Forty minutes of scrolling. Then it’s too late to start anything.\n\nYour DigShelf watchlist keeps films, shows and games together, and points out the one that’s quickest to finish.\n\nWhat’s been on your list the longest? Be honest.`, short: `40 minutes choosing. 20 minutes watching. Asleep.\n\nYour DigShelf watchlist points out the one that’s quickest to finish. Start there.\n\n{link}`, tags: 'film', alt: 'A fan of illustrated posters with a green label reading: Quickest to finish, 1 hour 41 minutes.' },
  { id: '06-friends', name: 'Friends', long: `An algorithm says you’ll love it. Your friend says “great knocking, not enough answering.”\n\nWe know which one we trust.\n\nFollow people on DigShelf to see what they watch, play, rate and review.\n\nWho has the best taste you know? Tag them. Who has the worst? Tag them too.`, short: `The best review you’ll read this week will be one sentence long and written by a friend.\n\nFollow people on DigShelf and see what they watch, play, rate and review.\n\n{link}`, tags: 'core', alt: 'Three short member reviews, each with an emoji rating. Text: Your friends have opinions. Good.' },
  { id: '07-franchises', name: 'Franchises', long: `Release order or story order? Do the shows count? Is the game canon?\n\nDigShelf’s franchise pages line up the films, shows and games in watch order, and track how far you’ve got.\n\nWhich franchise has the most confusing order? Wrong answers welcome.`, short: `Release order or story order?\n\nDigShelf’s franchise pages show both, films, shows and games included, and track how far you’ve got.\n\nReply with the franchise that needs a map.`, tags: 'film', alt: 'Four numbered posters, the first two ticked off as finished. Text: Watch order, sorted.' },
  { id: '08-time-well-spent', name: 'Your stats', long: `3 days and 10 hours.\n\nThat’s what one shelf adds up to: every film, every episode, every finished game. Your DigShelf profile does the sum for you.\n\nGuess your number before you look.`, short: `3 days, 10 hours. That’s what one shelf adds up to.\n\nGuess your own number before you look.\n\n{link}`, tags: 'core', alt: 'A phone showing a profile with 3 days 10 hours of watching and playing, 5 movies and 49 episodes. Text: No regrets.' },
  { id: '09-games-too', name: 'Games', long: `You finished a 45-hour RPG and told nobody. That deserves a spot on the shelf.\n\nLog games next to films and shows on DigShelf: not started, playing, completed. Rate them, review them, and see roughly how long they take to beat.\n\nWhat are you playing right now?`, short: `You finished a 45-hour RPG and told nobody.\n\nPut it on the shelf. DigShelf tracks games right next to films and shows.\n\nWhat are you playing right now?`, tags: 'games', alt: 'Six illustrated game covers in a grid. Text: Games belong on the shelf too.' },
  { id: '10-last-thing-you-finished', name: 'Reply game', long: `The rules:\n1. Name the last film, show or game you finished.\n2. Give it one face. 😡 😕 😐 😊 😍 🤩\n3. No explaining.\n\nGo.`, short: `Last thing you finished + one face.\n\n😡 😕 😐 😊 😍 🤩\n\nNo explaining. Go.`, tags: 'core', alt: 'Six large emoji from angry to star-struck. Text: The last thing you finished. Go.' },
  { id: '11-dig-and-shelve', name: 'The slogan', long: `Dig what you watch.\nShelve what you play.\n\n{link}`, short: `Dig what you watch.\nShelve what you play.\n\n{link}`, tags: 'core', alt: 'Eight book spines on a shelf that together read: Dig what you watch. Shelve what you play.' },
  { id: '12-whats-on-your-shelf', name: 'Your three', long: `One film. One show. One game.\n\nThat’s your whole shelf. What are you keeping?\n\nPost your three with #OnMyShelf and we’ll share some favourites.`, short: `One film. One show. One game. That’s your whole shelf.\n\nWhat are you keeping?\n\n#OnMyShelf`, tags: 'core', alt: 'Three dashed outlines on a shelf labelled your film, your show and your game. Text: What’s on your shelf?' },
];
export const extras = {
  carousel: { name: 'Carousel: four steps', long: `New here? Four steps and your shelf is set up.\n\n1. Bring your history (or start fresh)\n2. Mark where you are in your shows\n3. Rate what you’ve finished\n4. Follow your people\n\nSave this for later. {link}`, alt: 'Six slides explaining how to set up a DigShelf account.' },
  video: { name: 'Promo video', long: `Everything you watch and play. One shelf.\n\nMovies, TV shows and video games, tracked together. Free to join.\n\n{link}`, short: `Everything you watch and play. One shelf.\n\n{link}`, alt: '16-second animation: book spines drop onto a shelf, six rating faces pop up, a phone shows a TV show page, and the DigShelf logo appears.' },
};
// [week, day, format, asset, copy id, goal]
export const calendar = [
  [0, 'Mon', 'Setup', 'social/profile + social/headers', '', 'Put the profile picture, header and bio on every account'],
  [0, 'Thu', 'Story', 'social/stories-1080x1920/03-binge-or-weekly.png', '', 'Warm up: add a two-option poll'],
  [1, 'Tue', 'Video', 'video/promo-16s-portrait-1080x1920.mp4', 'video', 'Launch day. Pin this post'],
  [1, 'Tue', 'Story', 'social/stories-1080x1920/01-launch.png', '', 'Launch day: add a link sticker'],
  [1, 'Thu', 'Post', '01-launch', '01-launch', 'Say what it is'],
  [1, 'Sat', 'Post', '10-last-thing-you-finished', '10-last-thing-you-finished', 'Replies. Answer every one'],
  [2, 'Mon', 'Carousel', 'social/carousel-getting-started', 'carousel', 'Help new members start'],
  [2, 'Wed', 'Post', '03-where-were-you', '03-where-were-you', 'Show the TV tracking'],
  [2, 'Wed', 'Story', 'social/stories-1080x1920/04-where-were-you.png', '', 'Same day: add a link sticker'],
  [2, 'Fri', 'Post', '05-watchlist', '05-watchlist', 'Friday-night problem, Friday-night post'],
  [3, 'Mon', 'Post', '04-import', '04-import', 'Win over people who track elsewhere'],
  [3, 'Wed', 'Post', '02-rate-with-a-face', '02-rate-with-a-face', 'Show the rating'],
  [3, 'Wed', 'Story', 'social/stories-1080x1920/02-poll-rating.png', '', 'Add an emoji slider'],
  [3, 'Fri', 'Post', '09-games-too', '09-games-too', 'Reach people who play'],
  [4, 'Mon', 'Post', '07-franchises', '07-franchises', 'Start a friendly argument'],
  [4, 'Wed', 'Post', '06-friends', '06-friends', 'Show the social side'],
  [4, 'Fri', 'Post', '12-whats-on-your-shelf', '12-whats-on-your-shelf', 'Start #OnMyShelf'],
  [4, 'Sat', 'Story', 'social/stories-1080x1920/05-template-my-three.png', '', 'Template for people to fill in and repost'],
  [5, 'Tue', 'Post', '08-time-well-spent', '08-time-well-spent', 'Stats people want to share'],
  [5, 'Thu', 'Story', 'social/stories-1080x1920/06-link.png', '', 'Reminder with a link sticker'],
  [5, 'Fri', 'Post', '11-dig-and-shelve', '11-dig-and-shelve', 'Close the month on the slogan'],
];
export const slogans = {
  'Main line': ['Everything you watch and play. One shelf.'],
  'Campaign lines': ['Dig what you watch. Shelve what you play.', 'What’s on your shelf?', 'Skip the stars. Pick a face.', 'Your history comes with you.', 'Track it. Rate it. Shelve it.'],
  'Short (stickers, buttons, sign-offs)': ['Can you dig it?', 'Shelve it.', 'Dig in.', 'One shelf.', 'Dug it? Shelve it.', 'Just one more episode.', '95/100. Would cry again.', 'Backlog is a love language.'],
  'For films': ['Remember the film, not just the poster.', 'Seen it. Shelved it.', 'Your taste has a paper trail now.'],
  'For TV shows': ['Never ask “which episode?” again.', 'We’ll keep your place.', 'Pick up exactly where you fell asleep.'],
  'For games': ['Games belong on the shelf too.', 'You finished it. Tell someone.', 'Your backlog, finally in order.'],
  'For friends': ['Your friends have opinions. Good.', 'Taste is better shared.', 'Find out who has terrible taste.'],
  'Calls to action': ['Create your shelf', 'Start your shelf', 'Bring your history', 'Join free', 'See what’s on it'],
};
export const googleAds = {
  headlines: ['DigShelf', 'Track Movies, TV & Games', 'One Shelf For Everything', 'Never Lose Your Episode', 'Your Watchlist, Sorted', 'Import Your Watch History', 'Rate With A Reaction', 'Movie & TV Show Tracker', 'Video Game Backlog Tracker', 'See What Friends Watch', 'Create Your Shelf Free', 'Keep Your Place In Any Show', 'Films, Shows, Games: One App', 'Skip The Stars. Pick A Face.', 'Bring Your Own Spreadsheet'],
  descriptions: ['Track movies, TV shows and video games in one place. Rate, review and follow friends.', 'Tick off episodes, keep one watchlist and always know what’s up next. Free to join.', 'Already tracking somewhere? Import your export or spreadsheet and keep your history.', 'Pick one of six faces or an exact score out of 100. See what your friends thought.'],
  paths: ['movies-tv', 'games'],
};
export const metaAds = [
  { concept: 'A. One shelf', image: 'ads/social/a-one-shelf', who: 'Broad: film, TV and gaming interests', primary: 'Movies in one app, shows in another, games in a spreadsheet. DigShelf puts them on one shelf.', headline: 'Everything you watch and play', description: 'Free to join', cta: 'Sign up' },
  { concept: 'B. Pick a face', image: 'ads/social/b-pick-a-face', who: 'People who rate and review', primary: 'Is it a 3.5 or a 4? Doesn’t matter. Pick a face and move on with your evening.', headline: 'Skip the stars. Pick a face.', description: 'Movies, TV, games', cta: 'Sign up' },
  { concept: 'C. Which episode', image: 'ads/social/c-which-episode', who: 'TV fans, couples', primary: '“Wait, which episode were we on?” DigShelf keeps your place in every show, so nobody has to scroll back.', headline: 'Never lose your episode', description: 'Free to join', cta: 'Learn more' },
  { concept: 'D. Import', image: 'ads/social/d-import', who: 'People who already use a tracker or a spreadsheet', primary: 'Don’t start over. Upload your export or your own spreadsheet, check the matches, and your history is on the shelf.', headline: 'Your history comes with you', description: 'ZIP, CSV or JSON', cta: 'Learn more' },
];
