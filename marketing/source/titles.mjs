// The fictional catalog used in every screenshot and image of the kit.
// Real posters belong to their studios, so marketing uses made-up titles with original art.
export const titles = [
  // key, type, title, release, minutes, genres, by, description, studio
  { key: 'salt', type: 'movie', title: 'The Salt Lantern', date: '2026-11-20', min: 118, genres: ['Drama', 'Mystery'], by: 'Ines Marlowe', about: 'The last keeper of a decommissioned lighthouse starts receiving replies to a signal nobody has sent in forty years.' },
  { key: 'nine', type: 'movie', title: 'Nine Kilometres Down', date: '2024-09-13', min: 104, genres: ['Science Fiction', 'Thriller'], by: 'Tobias Renn', about: 'A three-person drilling crew loses contact with the surface, then hears someone knocking from below.' },
  { key: 'paper', type: 'movie', title: 'Paper Satellites', date: '2025-06-06', min: 97, genres: ['Romance', 'Science Fiction'], by: 'Oona Vale', about: 'Two strangers trade letters folded into weather balloons and fall for the version of each other that lands.' },
  { key: 'motel', type: 'movie', title: 'Low Tide Motel', date: '2023-08-18', min: 109, genres: ['Crime', 'Drama'], by: 'Rafe Calder', about: 'One flooded coastal motel, eleven guests, and a suitcase that keeps washing back in.' },
  { key: 'orchard', type: 'movie', title: 'Orchard of Static', date: '2022-10-21', min: 92, genres: ['Horror'], by: 'Ines Marlowe', about: 'Every tree in the valley hums at the same frequency. The harvest crew can finally make out the words.' },
  { key: 'goodnight', type: 'movie', title: 'Goodnight, Kowalski', date: '2026-12-11', min: 101, genres: ['Comedy'], by: 'Petra Lund', about: 'An insomniac lullaby writer is hired to put an entire apartment block to sleep.' },
  { key: 'fires', type: 'movie', title: 'A Map of Small Fires', date: '2027-03-05', min: 126, genres: ['Drama'], by: 'Oona Vale', about: 'A retired smokejumper retraces every fire she ever let burn.' },
  { key: 'harbour', type: 'show', title: 'Harbour Nine', date: '2023-02-10', min: 52, genres: ['Crime', 'Drama'], by: 'Dessa Quill', seasons: [8, 8, 8], about: 'Night-shift port police investigate the containers that were never on the manifest.' },
  { key: 'crow', type: 'show', title: 'The Crow Ledger', date: '2022-04-01', min: 48, genres: ['Fantasy', 'Mystery'], by: 'Ansel Wray', seasons: [10, 10], about: 'In a city where debts are recorded by crows, one bird writes down a name twice.' },
  { key: 'kitchen', type: 'show', title: 'Kitchen Table Detectives', date: '2024-05-17', min: 31, genres: ['Comedy', 'Mystery'], by: 'Petra Lund', seasons: [6, 8], about: 'Four retired neighbours solve crimes without ever leaving the house. Mostly.' },
  { key: 'frame', type: 'show', title: 'Cold Frame', date: '2021-11-05', min: 44, genres: ['Thriller'], by: 'Tobias Renn', seasons: [8, 6], about: 'A glasshouse in the Arctic. Nine botanists. Ten names on the rota.' },
  { key: 'night', type: 'show', title: 'Night Shift Observatory', date: '2025-01-24', min: 38, genres: ['Science Fiction', 'Comedy'], by: 'Dessa Quill', seasons: [8, 8], about: 'The least promoted astronomers in the world find something, and really do not want the paperwork.' },
  { key: 'route', type: 'show', title: 'Small Gods of Route 6', date: '2026-12-04', min: 55, genres: ['Fantasy', 'Drama'], by: 'Ansel Wray', seasons: [8], about: 'A long-haul driver discovers every rest stop has a resident deity, and most of them need a lift.' },
  { key: 'moons', type: 'show', title: 'Two Moons Over Tallow', date: '2027-02-12', min: 50, genres: ['Science Fiction'], by: 'Ines Marlowe', seasons: [10], about: 'A farming town wakes up to a second moon and one extra resident.' },
  { key: 'moss', type: 'game', title: 'Mossbound', date: '2025-03-20', min: 1320, genres: ['Adventure', 'Fantasy'], studio: 'Lantern Coast Games', about: 'Wake a sleeping forest one stone giant at a time.' },
  { key: 'vanta', type: 'game', title: 'Vanta Drift', date: '2024-07-11', min: 840, genres: ['Racing', 'Science Fiction'], studio: 'Halfspin', about: 'Zero-gravity racing through a city that folds behind you.' },
  { key: 'tinker', type: 'game', title: 'Tinker & Tide', date: '2023-05-04', min: 660, genres: ['Puzzle', 'Adventure'], studio: 'Brasswren', about: 'Rebuild a clockwork harbour before the sea remembers where it used to be.' },
  { key: 'hollow', type: 'game', title: 'Hollow Circuit', date: '2022-09-29', min: 2700, genres: ['Role-Playing', 'Science Fiction'], studio: 'Halfspin', about: 'You are the last process running on a machine everyone else has left.' },
  { key: 'ember', type: 'game', title: 'Ember Cartographer', date: '2026-11-26', min: 1980, genres: ['Strategy', 'Fantasy'], studio: 'Brasswren', about: 'The map burns away as you draw it. Choose what deserves to stay.' },
  { key: 'whale', type: 'game', title: 'Pocket Leviathan', date: '2025-10-02', min: 300, genres: ['Adventure', 'Puzzle'], studio: 'Two Penny Dive', about: 'Raise a sea monster in a jam jar. It will not stay jar-sized.' },
  { key: 'sundial', type: 'game', title: 'Sundial Keep', date: '2027-04-16', min: 2400, genres: ['Strategy'], studio: 'Lantern Coast Games', about: 'A castle defence game where the enemy is the afternoon.' },
];
export const byKey = Object.fromEntries(titles.map((t) => [t.key, t]));
