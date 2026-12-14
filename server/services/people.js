// Keeping people's details complete.
//
// Imports fetch each person's TMDB details (bio, birthday, birthplace). The
// Wikidata facts (nationality, awards) are fetched in the background so
// imports stay fast: for the cast and crew as soon as someone opens a title,
// and for anyone whose page is opened. Facts are re-checked every 30 days.
import { many, one, run } from '../db.js';
import * as tmdb from './sources/tmdb.js';
import * as wikidata from './sources/wikidata.js';

const inFlight = new Map(); // person id → promise
const queue = [];
let running = 0;
const MAX_PARALLEL = 3;

/** Does this person still need details from the sources? */
export function needsEnrichment(person) {
  if (person.source !== 'tmdb') return false;
  if (!person.details_fetched_at) return tmdb.isConfigured();
  if (!person.wikidata_id) return false;
  return !person.wikidata_fetched_at || person.wikidata_fetched_at < new Date(Date.now() - 30 * 24 * 3600 * 1000);
}

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const { personId, resolve } = queue.shift();
    running += 1;
    enrichPerson(personId)
      .catch((error) => console.error(`Could not enrich person #${personId}: ${error.message}`))
      .finally(() => {
        running -= 1;
        inFlight.delete(personId);
        resolve();
        pump();
      });
  }
}

/**
 * Start filling in a person's details in the background (once at a time per
 * person, a few people in parallel). Returns a promise that settles when done.
 * `urgent` puts the person at the front of the line (someone is looking at their page).
 */
export function enrichInBackground(personId, { urgent = false } = {}) {
  if (inFlight.has(personId)) {
    if (urgent) {
      const index = queue.findIndex((job) => job.personId === personId);
      if (index > 0) queue.unshift(...queue.splice(index, 1));
    }
    return inFlight.get(personId);
  }
  const promise = new Promise((resolve) => (urgent ? queue.unshift : queue.push).call(queue, { personId, resolve }));
  inFlight.set(personId, promise);
  pump();
  return promise;
}

/** Warm up the details of a title's main cast and crew, so their pages open complete. */
export async function enrichCreditsOf(itemId, limit = 16) {
  const people = await many(
    `SELECT p.* FROM credits c JOIN people p ON p.id = c.person_id
      WHERE c.item_id = $1 ORDER BY c.kind, c.sort_order, c.id LIMIT $2`,
    [itemId, limit],
  );
  for (const person of people) if (needsEnrichment(person)) enrichInBackground(person.id);
}

export async function enrichPerson(personId) {
  let person = await one('SELECT * FROM people WHERE id = $1', [personId]);
  if (!person || person.source !== 'tmdb') return;

  if (!person.details_fetched_at && tmdb.isConfigured()) {
    const d = await tmdb.fetchPersonDetails(person.source_id);
    person = await one(
      `UPDATE people SET birthday = coalesce($2, birthday), deathday = $3, place_of_birth = $4, biography = $5,
              known_for = $6, wikidata_id = $7, photo_url = coalesce($8, photo_url), details_fetched_at = now()
        WHERE id = $1 RETURNING *`,
      [personId, d.birthday, d.deathday, d.placeOfBirth, d.biography, d.knownFor, d.wikidataId, d.photoUrl],
    );
  }

  if (person.wikidata_id) {
    const facts = await wikidata.fetchPersonFacts(person.wikidata_id);
    await run(
      `UPDATE people SET country = coalesce($2, country), awards_won = $3, award_nominations = $4, award_list = $5,
              wikidata_fetched_at = now()
        WHERE id = $1`,
      [personId, facts?.nationality ?? null, facts?.awardsWon ?? null, facts?.awardNominations ?? null, facts ? JSON.stringify(facts.awardList) : null],
    );
  }
}
