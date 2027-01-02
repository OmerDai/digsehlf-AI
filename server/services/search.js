// Site-wide search: titles first, then people, users and franchises.
import { many } from '../db.js';
import { listCards } from './catalog.js';
import { publicFranchiseIds } from './franchises.js';

const escapeLike = (q) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function search(query, userId, { limit = 8, allFranchises = false } = {}) {
  const q = String(query ?? '').trim().slice(0, 100);
  if (q.length < 1) return { query: q, items: [], people: [], users: [], franchises: [] };
  const like = escapeLike(q);
  // Exact match first, then "starts with", then "a word starts with", then anywhere.
  const rank = (col) => `(CASE WHEN lower(${col}) = lower($LIT) THEN 0
                               WHEN lower(${col}) LIKE lower($LIKE) || '%' THEN 1
                               WHEN lower(${col}) LIKE '% ' || lower($LIKE) || '%' THEN 2 ELSE 3 END)`;
  const [items, people, users, franchises] = await Promise.all([
    listCards({
      userId,
      where: `i.title ILIKE '%' || $2 || '%'`,
      params: [like, q],
      orderBy: `${rank('i.title').replaceAll('$LIT', '$3').replaceAll('$LIKE', '$2')}, i.release_date DESC NULLS LAST`,
      limit: limit * 3,
    }),
    many(
      `SELECT p.id, p.name, p.photo_url, p.known_for,
              (SELECT count(*) FROM credits c WHERE c.person_id = p.id)::int AS credits
         FROM people p WHERE p.name ILIKE '%' || $1 || '%'
        ORDER BY ${rank('p.name').replaceAll('$LIT', '$2').replaceAll('$LIKE', '$1')}, credits DESC, p.name LIMIT $3`,
      [like, q, limit],
    ),
    many(
      `SELECT id, username, role FROM users WHERE username ILIKE '%' || $1 || '%' AND suspended_at IS NULL
        ORDER BY ${rank('username').replaceAll('$LIT', '$2').replaceAll('$LIKE', '$1')}, username LIMIT $3`,
      [like, q, limit],
    ),
    // Franchises with too few titles to show yet are left out, except for admins.
    (allFranchises ? Promise.resolve(null) : publicFranchiseIds()).then((ids) =>
      many(
        `SELECT id, name FROM franchises WHERE name ILIKE '%' || $1 || '%' AND ($4::int[] IS NULL OR id = ANY($4::int[]))
          ORDER BY ${rank('name').replaceAll('$LIT', '$2').replaceAll('$LIKE', '$1')}, name LIMIT $3`,
        [like, q, limit, ids],
      ),
    ),
  ]);
  return {
    query: q,
    items,
    people: people.map((p) => ({ id: p.id, name: p.name, photoUrl: p.photo_url, knownFor: p.known_for, credits: p.credits })),
    users,
    franchises,
  };
}
