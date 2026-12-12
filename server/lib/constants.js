// Values shared by several parts of the server.

export const ITEM_TYPES = ['movie', 'show', 'game'];
export const STATUSES = ['not_started', 'in_progress', 'completed'];

// Crew roles an admin can pick from. Importers map the sources' job names onto these.
export const CREW_ROLES = [
  'Director',
  'Creator',
  'Writer',
  'Producer',
  'Executive Producer',
  'Composer',
  'Cinematographer',
  'Editor',
  'Game Director',
  'Lead Designer',
  'Lead Writer',
];

// The crew role shown on poster cards for each type.
export const KEY_ROLE = { movie: 'Director', show: 'Creator', game: 'Game Director' };
