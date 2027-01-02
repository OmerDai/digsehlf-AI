// The AI helper for franchises: asks Claude (Anthropic's API) to draft a
// franchise's description, tagline, watch order and extra lists (phases,
// sagas, chronological order…). Nothing is saved here: the admin reviews the
// draft and applies the parts they want (franchises.applyDraft).
//
// Needs ANTHROPIC_API_KEY on the server. Each draft is one API call, billed
// to that key's Anthropic account.
import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config.js';
import { many, one } from '../db.js';
import { HttpError, notFound } from '../lib/errors.js';
import { mapLimit } from './sources/http.js';
import * as igdb from './sources/igdb.js';
import * as tmdb from './sources/tmdb.js';

const MODEL = 'claude-opus-5-5';

export const isConfigured = () => Boolean(config.anthropicApiKey);

let client = null;
function anthropic() {
  if (!isConfigured()) {
    throw new HttpError(503, 'The AI helper is not set up on this server (ANTHROPIC_API_KEY is missing).', 'AI_NOT_CONFIGURED');
  }
  client ??= new Anthropic({ apiKey: config.anthropicApiKey, timeout: 120_000, maxRetries: 2 });
  return client;
}

// A title the model refers to. year 0 = unknown.
const TITLE = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    year: { type: 'integer' },
    type: { type: 'string', enum: ['movie', 'show', 'game'] },
  },
  required: ['title', 'year', 'type'],
  additionalProperties: false,
};

const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    description: { type: 'string' },
    tagline: { type: 'string' },
    watchOrder: { type: 'array', items: TITLE },
    lists: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          sections: {
            type: 'array',
            items: {
              type: 'object',
              properties: { name: { type: 'string' }, titles: { type: 'array', items: TITLE } },
              required: ['name', 'titles'],
              additionalProperties: false,
            },
          },
        },
        required: ['name', 'description', 'sections'],
        additionalProperties: false,
      },
    },
  },
  required: ['description', 'tagline', 'watchOrder', 'lists'],
  additionalProperties: false,
};

const SYSTEM = `You help the admin of DigShelf, a site where people track the movies, TV shows and video games they watch and play, build franchise pages.
Given a franchise, reply with:
- description: 2–4 sentences for the franchise page. Plain, inviting, no spoilers past the premise.
- tagline: one short line (under 80 characters) shown under the franchise name.
- watchOrder: the titles of the franchise in the order a newcomer should experience them. Include the main movies, TV shows and games that belong to it; leave out documentaries, shorts and minor spin-offs unless the admin asks for them.
- lists: up to 4 extra lists that help fans, e.g. phases or sagas (each phase a section), chronological story order, or "essentials". Release order and top rated already exist on the site, so don't make those. A list with no natural split has one section with an empty name. Return an empty array when nothing useful fits.
Write every title exactly as it is officially released in English, with its first release year (0 if unknown) and type. When a title appears in the catalog list you are given, copy its title and year from there.`;

const norm = (text) =>
  String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const mainTitle = (text) => norm(String(text || '').split(/[:–—-]\s/)[0]);
// Watch orders often list a show once per season ("Loki Season 2", "Daredevil (Season 1)"):
// all of them are the one show in DigShelf.
const SEASON = /\s*[(:,–—-]?\s*\b(season|series|s)\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b\)?\s*$/i;
export const showTitle = (text) => String(text || '').replace(SEASON, '').trim();
const yearOf = (date) => (date ? Number(String(date).slice(0, 4)) : null);

/** Find the catalog item a model-written title refers to (same type, closest year), or null. */
export function matchTitle(ref, catalog) {
  const wanted = norm(ref.title);
  const pick = (candidates) => {
    if (!candidates.length) return null;
    if (!ref.year) return candidates.length === 1 ? candidates[0] : null;
    const scored = candidates.map((c) => ({ c, diff: c.year ? Math.abs(c.year - ref.year) : 99 })).sort((a, b) => a.diff - b.diff);
    return scored[0].diff <= 1 ? scored[0].c : null;
  };
  const sameType = catalog.filter((c) => c.type === ref.type);
  const found =
    pick(sameType.filter((c) => c.norm === wanted)) ||
    pick(sameType.filter((c) => c.main === wanted || c.norm === mainTitle(ref.title)));
  if (found || ref.type !== 'show') return found || null;
  // A show: without the season, and (a later season came out years after the first) with
  // the year only used to choose between shows of the same name.
  const base = norm(showTitle(ref.title));
  const shows = sameType.filter((c) => c.norm === base || c.main === base);
  if (shows.length === 1) return shows[0];
  return pick(shows);
}

/** Catalog titles whose names share a significant word with the franchise (or its titles), as hints. */
async function catalogHints(franchise, ownTitles) {
  const words = [...new Set(norm(`${franchise.name} ${ownTitles.map((t) => t.title).join(' ')}`).split(' '))]
    .filter((w) => w.length >= 4 && !['with', 'from', 'that', 'this', 'part', 'movie', 'season'].includes(w))
    .slice(0, 12);
  if (!words.length) return [];
  return many(
    `SELECT title, type, release_date FROM items
      WHERE lower(title) LIKE ANY($1::text[]) ORDER BY release_date NULLS LAST LIMIT 300`,
    [words.map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)],
  );
}

const line = (t) => `- ${t.title} (${yearOf(t.release_date) || 'year unknown'}, ${t.type})`;

/** One request to Claude with a JSON schema for the answer. Returns the parsed answer. */
async function askClaude(system, prompt, schema) {
  let response;
  try {
    response = await anthropic().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // If the model declines, the API retries on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
      system,
      messages: [{ role: 'user', content: prompt }],
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) throw new HttpError(502, 'Anthropic did not accept the API key. Check ANTHROPIC_API_KEY.', 'AI_FAILED');
    if (error instanceof Anthropic.RateLimitError) throw new HttpError(429, 'The AI helper is busy right now. Try again in a minute.', 'AI_BUSY');
    if (error instanceof Anthropic.APIError) throw new HttpError(502, `The AI helper failed (${error.status ?? 'no response'}). Try again later.`, 'AI_FAILED');
    throw error;
  }
  if (response.stop_reason === 'refusal') throw new HttpError(502, 'The AI helper declined this request.', 'AI_FAILED');
  if (response.stop_reason === 'max_tokens') throw new HttpError(502, 'The draft was too long. Add instructions to narrow it down.', 'AI_FAILED');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new HttpError(502, 'The AI helper sent back something unreadable. Try again.', 'AI_FAILED');
  }
  return { raw, model: response.model };
}

/** A function that links a model-written title to the catalog ({ …, itemId } or itemId null). */
async function catalogLinker() {
  const catalog = (await many('SELECT id, title, type, release_date, poster_url FROM items')).map((c) => ({
    id: c.id,
    type: c.type,
    year: yearOf(c.release_date),
    norm: norm(c.title),
    main: mainTitle(c.title),
    card: { id: c.id, title: c.title, type: c.type, releaseDate: c.release_date, posterUrl: c.poster_url },
  }));
  return (ref) => {
    const match = matchTitle(ref, catalog);
    // `item` is the title as DigShelf has it, so the editor can show it as it will be saved.
    return { title: String(ref.title).slice(0, 200), year: ref.year || null, type: ref.type, itemId: match?.id ?? null, item: match?.card ?? null };
  };
}

/**
 * Ask Claude for a draft. `instructions` is optional free text from the admin
 * ("only the Infinity Saga", "include the Disney+ shows").
 * Returns { draft, model } where every title carries itemId (null when it isn't in DigShelf).
 */
export async function draftFranchise(franchiseId, instructions = '') {
  const franchise = await one(
    `SELECT f.*, p.name AS parent_name FROM franchises f LEFT JOIN franchises p ON p.id = f.parent_id WHERE f.id = $1`,
    [franchiseId],
  );
  if (!franchise) throw notFound('Franchise not found.');
  const own = await many(
    `SELECT i.title, i.type, i.release_date FROM franchise_items fi JOIN items i ON i.id = fi.item_id
      WHERE fi.franchise_id = $1 ORDER BY fi.position`,
    [franchiseId],
  );
  const hints = await catalogHints(franchise, own);

  const prompt = [
    `Franchise: ${franchise.name}`,
    franchise.parent_name ? `It sits inside: ${franchise.parent_name}` : null,
    franchise.description ? `Current description: ${franchise.description}` : null,
    own.length ? `Titles already in its watch order:\n${own.map(line).join('\n')}` : 'It has no titles yet.',
    hints.length ? `Possibly related titles in the DigShelf catalog:\n${hints.map(line).join('\n')}` : null,
    instructions ? `The admin's instructions: ${instructions}` : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const { raw, model } = await askClaude(SYSTEM, prompt, DRAFT_SCHEMA);

  const link = await catalogLinker();
  const draft = {
    description: String(raw.description || '').slice(0, 2000),
    tagline: String(raw.tagline || '').slice(0, 160),
    watchOrder: (raw.watchOrder || []).slice(0, 300).map(link),
    lists: (raw.lists || []).slice(0, 6).map((l) => ({
      name: String(l.name || 'List').slice(0, 80),
      description: String(l.description || '').slice(0, 500),
      sections: (l.sections || []).slice(0, 30).map((s) => ({ name: String(s.name || '').slice(0, 80), titles: (s.titles || []).slice(0, 200).map(link) })),
    })),
  };
  await findMissingOnSources([...draft.watchOrder, ...draft.lists.flatMap((l) => l.sections.flatMap((sec) => sec.titles))]);
  return { draft, model };
}

// ── Fixing one hand-picked list ("Phases and Sagas") ──────────────────────
const LIST_SCHEMA = {
  type: 'object',
  properties: {
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, titles: { type: 'array', items: TITLE } },
        required: ['name', 'titles'],
        additionalProperties: false,
      },
    },
    note: { type: 'string' },
  },
  required: ['sections', 'note'],
  additionalProperties: false,
};

const LIST_SYSTEM = `You help the admin of DigShelf, a site where people track the movies, TV shows and video games they watch and play, fix one list on a franchise page.
A list is a run of sections (like "Phase One") with titles in order; a section name may be empty when the list has no split.
You get the list as it is now and the admin's request. Reply with the whole list as it should be after the change:
- sections: every section, in order, each with all its titles in order. Keep what is already right; fix what is wrong; add what is missing. Titles may be movies, TV shows or games.
- note: one or two plain sentences telling the admin what you changed.
Unless the admin asks otherwise, list a TV show once (not once per season), where its first season belongs.
Write every title exactly as it is officially released in English, with its first release year (0 if unknown) and type. When a title appears in the lists you are given, copy its title and year from there.`;

/**
 * Ask Claude to change one hand-picked list: add missing titles, split it into sections…
 * Returns { sections: [{ name, titles: [{ title, year, type, itemId, source }] }], note }.
 * Nothing is saved: the admin sees the result in the list editor first.
 */
export async function draftList(listId, instructions = '') {
  const list = await one(
    `SELECT l.*, f.name AS franchise_name FROM franchise_lists l JOIN franchises f ON f.id = l.franchise_id WHERE l.id = $1`,
    [listId],
  );
  if (!list) throw notFound('List not found.');
  const entries = await many(
    `SELECT li.section, i.title, i.type, i.release_date FROM franchise_list_items li JOIN items i ON i.id = li.item_id
      WHERE li.list_id = $1 ORDER BY li.position`,
    [listId],
  );
  const own = await many(
    `SELECT i.title, i.type, i.release_date FROM franchise_items fi JOIN items i ON i.id = fi.item_id
      WHERE fi.franchise_id = $1 ORDER BY fi.position`,
    [list.franchise_id],
  );
  let current = '';
  let lastSection = null;
  for (const e of entries) {
    if (e.section !== lastSection) current += `\n[Section: ${e.section || '(no name)'}]\n`;
    lastSection = e.section;
    current += `${line(e)}\n`;
  }
  const prompt = [
    `Franchise: ${list.franchise_name}`,
    `List: ${list.name}${list.description ? ` (${list.description})` : ''}`,
    entries.length ? `The list now:${current}` : 'The list is empty now.',
    own.length ? `The franchise's watch order (for reference):\n${own.map(line).join('\n')}` : null,
    `The admin's request: ${instructions || (entries.length ? 'Check the list: add the titles that are missing and fix anything in the wrong place.' : `Fill this list so it matches its name.`)}`,
    'Change only this list. Do not describe the franchise.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const { raw } = await askClaude(LIST_SYSTEM, prompt, LIST_SCHEMA);
  const link = await catalogLinker();
  const sections = (raw.sections || []).slice(0, 40).map((sec) => ({ name: String(sec.name || '').slice(0, 80), titles: (sec.titles || []).slice(0, 200).map(link) }));
  await findMissingOnSources(sections.flatMap((sec) => sec.titles));
  return { sections, note: String(raw.note || '').slice(0, 500) };
}

// ── Updating a franchise with new titles ─────────────────────────────────
const UPDATE_SCHEMA = {
  type: 'object',
  properties: {
    additions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          year: { type: 'integer' },
          type: { type: 'string', enum: ['movie', 'show', 'game'] },
          watchOrderAfter: { type: 'integer' },
          lists: {
            type: 'array',
            items: {
              type: 'object',
              properties: { list: { type: 'integer' }, section: { type: 'string' }, after: { type: 'integer' } },
              required: ['list', 'section', 'after'],
              additionalProperties: false,
            },
          },
        },
        required: ['title', 'year', 'type', 'watchOrderAfter', 'lists'],
        additionalProperties: false,
      },
    },
    note: { type: 'string' },
  },
  required: ['additions', 'note'],
  additionalProperties: false,
};

const UPDATE_SYSTEM = `You help the admin of DigShelf, a site where people track the movies, TV shows and video games they watch and play, keep a franchise page up to date.
You get the franchise's watch order and its hand-picked lists, each title numbered. Find the titles that belong to the franchise but are missing: usually ones released since the page was made, plus any released or officially announced with a date that the page leaves out. Do not repeat titles that are already there, and do not rewrite anything.
For each missing title give:
- title: exactly as officially released in English; year: first release year (0 if unknown); type.
- watchOrderAfter: the number of the watch-order title it comes right after (0 = at the very start).
- lists: for each hand-picked list it belongs in: list (the list's number), section (an existing section name, or a new one such as the next phase), and after (the number of the title in that list it comes right after; 0 = first in its section).
List a TV show once, not once per season. If nothing is missing, return no additions.
note: one or two plain sentences telling the admin what you found.`;

/**
 * Ask Claude which titles a franchise is missing and where each one goes.
 * Returns { additions: [{ title, year, type, itemId, item, source,
 *   watchOrderAfter: itemId | 0 (start) | null (not in the watch order: it's there already),
 *   lists: [{ listId, section, after: itemId | 0 }] }], note }.
 */
export async function draftUpdate(franchiseId, instructions = '') {
  const franchise = await one('SELECT * FROM franchises WHERE id = $1', [franchiseId]);
  if (!franchise) throw notFound('Franchise not found.');
  const order = await many(
    `SELECT i.id, i.title, i.type, i.release_date FROM franchise_items fi JOIN items i ON i.id = fi.item_id
      WHERE fi.franchise_id = $1 ORDER BY fi.position`,
    [franchiseId],
  );
  const lists = await many(`SELECT id, name, description FROM franchise_lists WHERE franchise_id = $1 AND kind = 'manual' ORDER BY position, id`, [franchiseId]);
  const entries = await many(
    `SELECT li.list_id, li.section, i.id, i.title, i.type, i.release_date FROM franchise_list_items li
       JOIN franchise_lists l ON l.id = li.list_id JOIN items i ON i.id = li.item_id
      WHERE l.franchise_id = $1 ORDER BY li.list_id, li.position`,
    [franchiseId],
  );
  const listText = lists.map((l, n) => {
    const own = entries.filter((e) => e.list_id === l.id);
    let out = `List ${n + 1}: ${l.name}${l.description ? ` (${l.description})` : ''}`;
    let last = null;
    own.forEach((e, i) => {
      if (e.section !== last) out += `\n  [Section: ${e.section || '(no name)'}]`;
      last = e.section;
      out += `\n  ${i + 1}. ${e.title} (${yearOf(e.release_date) || 'year unknown'}, ${e.type})`;
    });
    return own.length ? out : `${out}\n  (empty)`;
  });
  const prompt = [
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    `Franchise: ${franchise.name}`,
    order.length ? `Watch order:\n${order.map((t, i) => `${i + 1}. ${t.title} (${yearOf(t.release_date) || 'year unknown'}, ${t.type})`).join('\n')}` : 'The watch order is empty.',
    lists.length ? `Hand-picked lists:\n${listText.join('\n\n')}` : 'It has no hand-picked lists.',
    instructions ? `The admin's instructions: ${instructions}` : null,
  ]
    .filter(Boolean)
    .join('\n\n');

  const { raw } = await askClaude(UPDATE_SYSTEM, prompt, UPDATE_SCHEMA);
  const link = await catalogLinker();
  const inOrder = new Set(order.map((t) => t.id));
  const seen = new Set();
  const additions = [];
  for (const a of (raw.additions || []).slice(0, 100)) {
    const t = link(a);
    const key = t.itemId ? `id:${t.itemId}` : `${t.type}:${norm(t.type === 'show' ? showTitle(t.title) : t.title)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const at = Number(a.watchOrderAfter);
    const watchOrderAfter = t.itemId && inOrder.has(t.itemId) ? null : at > 0 && order[at - 1] ? order[at - 1].id : 0;
    const placements = [];
    for (const p of Array.isArray(a.lists) ? a.lists : []) {
      const list = lists[Number(p.list) - 1];
      if (!list || placements.some((x) => x.listId === list.id)) continue;
      const own = entries.filter((e) => e.list_id === list.id);
      if (t.itemId && own.some((e) => e.id === t.itemId)) continue; // already in it
      const after = Number(p.after) > 0 && own[p.after - 1] ? own[p.after - 1].id : 0;
      placements.push({ listId: list.id, list: list.name, section: String(p.section || '').slice(0, 80), after });
    }
    if (watchOrderAfter === null && !placements.length) continue; // nothing new
    additions.push({ ...t, watchOrderAfter, lists: placements });
  }
  await findMissingOnSources(additions);
  return { additions, note: String(raw.note || '').slice(0, 500) };
}

/**
 * Titles that aren't in DigShelf yet: look each one up on TMDB (movies, shows) or IGDB
 * (games). A clear match (same name, year within one) gets `source`, and is imported
 * when the admin applies the draft. The rest stay "not found".
 */
async function findMissingOnSources(refs) {
  const missing = new Map(); // one lookup per title, even if it appears in several lists
  for (const ref of refs) {
    if (ref.itemId) continue;
    const key = `${ref.type}|${norm(ref.type === 'show' ? showTitle(ref.title) : ref.title)}|${ref.type === 'show' ? '' : ref.year ?? ''}`;
    if (!missing.has(key)) missing.set(key, []);
    missing.get(key).push(ref);
  }
  const lookups = [...missing.values()].slice(0, 120);
  await mapLimit(lookups, 4, async (group) => {
    const source = await findOnSource(group[0]).catch(() => null);
    for (const ref of group) ref.source = source;
  });
}

export async function findOnSource(ref) {
  const title = ref.type === 'show' ? showTitle(ref.title) : ref.title;
  let results = [];
  if (ref.type === 'game') results = igdb.isConfigured() ? await igdb.search(title) : [];
  else if (tmdb.isConfigured()) results = await tmdb.search(ref.type, title);
  const wanted = norm(title);
  const gap = (r) => (ref.year && r.year ? Math.abs(Number(r.year) - ref.year) : 0);
  const same = results.filter((r) => norm(r.title) === wanted).sort((a, b) => gap(a) - gap(b));
  // For a show, the year may be a later season's; take the closest show of that name.
  const best = ref.type === 'show' ? same[0] : same.find((r) => gap(r) <= 1 && (ref.year || same.length === 1));
  return best ? { type: ref.type, sourceId: String(best.sourceId), title: best.title, year: best.year ? Number(best.year) : null } : null;
}
