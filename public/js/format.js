// Formatting helpers and the shared rating scale.

export const TYPE_LABEL = { movie: 'Movie', show: 'TV Show', game: 'Video Game' };
export const TYPE_PLURAL = { movie: 'Movies', show: 'TV Shows', game: 'Video Games' };
export const TYPE_PATH = { movie: '/movies', show: '/shows', game: '/games' };

/** "2021-03-12" → "Mar 12, 2021" (dates have no time zone, so format in UTC). */
export function formatDate(iso, { month = 'short' } = {}) {
  if (!iso) return null;
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', year: 'numeric', month, day: 'numeric' });
}

export const year = (iso) => (iso ? iso.slice(0, 4) : null);

export const isFuture = (iso) => Boolean(iso) && iso > new Date().toISOString().slice(0, 10);

/** 128 → "2h 8m", 45 → "45m", 1800 → "30h" */
export function formatRuntime(minutes) {
  if (minutes === null || minutes === undefined) return null;
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours >= 10 || !rest) return `${hours}h`;
  return `${hours}h ${rest}m`;
}

export const episodeCode = (season, episode) => `S${season} E${episode}`;

export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

export function statusLabel(type, status) {
  if (type === 'movie') return status === 'completed' ? 'Watched' : 'Not watched';
  if (type === 'game') return { not_started: 'Not started', in_progress: 'Playing', completed: 'Completed' }[status];
  return { not_started: 'Not started', in_progress: 'Watching', completed: 'Completed' }[status];
}

export const startVerb = (type) => (type === 'game' ? 'playing' : 'watching');

// The rating scale. Clicking an emoji gives the *middle* of its range
// (🤩 = 95, 😡 = 10) — chosen by simulation so averages stay fair.
export const RATING_LEVELS = [
  { min: 0, max: 19, value: 10, emoji: '😡', label: 'Hated it' },
  { min: 20, max: 39, value: 30, emoji: '😕', label: "Didn't like it" },
  { min: 40, max: 59, value: 50, emoji: '😐', label: 'It was OK' },
  { min: 60, max: 74, value: 67, emoji: '😊', label: 'Liked it' },
  { min: 75, max: 89, value: 82, emoji: '😍', label: 'Loved it' },
  { min: 90, max: 100, value: 95, emoji: '🤩', label: 'Masterpiece' },
];

export function ratingLevel(score) {
  if (score === null || score === undefined) return null;
  return RATING_LEVELS.find((l) => score >= l.min && score <= l.max) ?? null;
}

/** Long totals: 4000 → "2d 18h", 130 → "2h 10m". */
export function formatTotalTime(minutes) {
  if (!minutes) return '0m';
  if (minutes < 60 * 24) return formatRuntime(minutes);
  const days = Math.floor(minutes / 1440);
  const hours = Math.round((minutes % 1440) / 60);
  return hours ? `${days}d ${hours}h` : `${days}d`;
}
