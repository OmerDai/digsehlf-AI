// Wikidata: the free knowledge base behind Wikipedia. Used for facts TMDB
// doesn't have: a person's nationality ("country of citizenship" — not just
// where they were born) and how many awards they won or were nominated for.
// Docs: https://www.wikidata.org/w/api.php — no key needed.
import { fetchJson } from './http.js';

const API = 'https://www.wikidata.org/w/api.php';
// Wikimedia asks automated clients to identify themselves.
const HEADERS = { 'User-Agent': 'DigShelf/1.0 (personal media tracker)', Accept: 'application/json' };

async function wikidata(params) {
  const url = new URL(API);
  for (const [key, value] of Object.entries({ format: 'json', ...params })) url.searchParams.set(key, value);
  return fetchJson(url, { headers: HEADERS }, 'Wikidata');
}

/** Statements of one property, skipping ones Wikidata marks as wrong ("deprecated"). */
function statements(claims, property) {
  const all = (claims?.[property] || []).filter((c) => c.rank !== 'deprecated');
  const preferred = all.filter((c) => c.rank === 'preferred');
  return { all, best: preferred.length ? preferred : all };
}

const valueId = (claim) => claim.mainsnak?.datavalue?.value?.id ?? null;

/**
 * Facts about a person from their Wikidata id (e.g. "Q38111").
 * Returns { nationality: "United States, Canada" | null, awardsWon, awardNominations }.
 */
export async function fetchPersonFacts(qid) {
  if (!/^Q\d+$/.test(qid || '')) return null;
  const data = await wikidata({ action: 'wbgetentities', ids: qid, props: 'claims' });
  const claims = data.entities?.[qid]?.claims;
  if (!claims) return null;

  const countryIds = [...new Set(statements(claims, 'P27').best.map(valueId).filter(Boolean))]; // P27 = country of citizenship
  let nationality = null;
  if (countryIds.length) {
    const labels = await wikidata({ action: 'wbgetentities', ids: countryIds.slice(0, 5).join('|'), props: 'labels', languages: 'en' });
    nationality = countryIds.map((id) => labels.entities?.[id]?.labels?.en?.value).filter(Boolean).join(', ') || null;
  }
  return {
    nationality,
    awardsWon: statements(claims, 'P166').all.length, // P166 = award received
    awardNominations: statements(claims, 'P1411').all.length, // P1411 = nominated for
  };
}
