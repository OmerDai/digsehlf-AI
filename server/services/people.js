// Keeping people's details complete.
//
// Imports fetch each person's TMDB details (bio, birthday, birthplace). The
// Wikidata facts (nationality, award counts) are fetched the first time
// someone opens the person's page, in the background, so imports stay fast.
// Facts are re-checked every 30 days.
import { one, run } from '../db.js';
import * as tmdb from './sources/tmdb.js';
import * as wikidata from './sources/wikidata.js';

const inFlight = new Set();

/** Does this person still need details from the sources? */
export function needsEnrichment(person) {
  if (person.source !== 'tmdb') return false;
  if (!person.details_fetched_at) return tmdb.isConfigured();
  if (!person.wikidata_id) return false;
  return !person.wikidata_fetched_at || person.wikidata_fetched_at < new Date(Date.now() - 30 * 24 * 3600 * 1000);
}

/** Start filling in a person's details in the background (once at a time). */
export function enrichInBackground(personId) {
  if (inFlight.has(personId)) return;
  inFlight.add(personId);
  enrichPerson(personId)
    .catch((error) => console.error(`Could not enrich person #${personId}: ${error.message}`))
    .finally(() => inFlight.delete(personId));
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
      `UPDATE people SET country = coalesce($2, country), awards_won = $3, award_nominations = $4, wikidata_fetched_at = now()
        WHERE id = $1`,
      [personId, facts?.nationality ?? null, facts?.awardsWon ?? null, facts?.awardNominations ?? null],
    );
  }
}
