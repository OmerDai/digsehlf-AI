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

const year = (claim) => {
  const time = claim.qualifiers?.P585?.[0]?.datavalue?.value?.time; // P585 = point in time, e.g. "+2016-02-28T00:00:00Z"
  const match = /^[+-]?(\d{4})/.exec(time || '');
  return match ? Number(match[1]) : null;
};
const forWork = (claim) => claim.qualifiers?.P1686?.[0]?.datavalue?.value?.id ?? null; // P1686 = for work

/** English labels for many Wikidata ids, 50 per request (the API's limit). */
async function labelsFor(ids) {
  const labels = new Map();
  const unique = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    const data = await wikidata({ action: 'wbgetentities', ids: chunk.join('|'), props: 'labels', languages: 'en' });
    for (const id of chunk) {
      const label = data.entities?.[id]?.labels?.en?.value;
      if (label) labels.set(id, label);
    }
  }
  return labels;
}

const MAX_AWARDS = 150; // per list; a few people have hundreds of nominations

/**
 * Facts about a person from their Wikidata id (e.g. "Q38111"):
 * { nationality: "United States, Canada" | null, awardsWon, awardNominations,
 *   awardList: { won: [{ name, year, work }], nominated: [...] } } — newest first.
 */
export async function fetchPersonFacts(qid) {
  if (!/^Q\d+$/.test(qid || '')) return null;
  const data = await wikidata({ action: 'wbgetentities', ids: qid, props: 'claims' });
  const claims = data.entities?.[qid]?.claims;
  if (!claims) return null;

  const countryIds = [...new Set(statements(claims, 'P27').best.map(valueId).filter(Boolean))].slice(0, 5); // P27 = country of citizenship
  const won = statements(claims, 'P166').all; // P166 = award received
  const nominated = statements(claims, 'P1411').all; // P1411 = nominated for
  const awardClaims = [...won.slice(0, MAX_AWARDS), ...nominated.slice(0, MAX_AWARDS)];

  // One batch of label lookups for countries, awards and the works they were for.
  const labels = await labelsFor([...countryIds, ...awardClaims.map(valueId), ...awardClaims.map(forWork)]);
  const entry = (claim) => ({
    name: labels.get(valueId(claim)) || null,
    year: year(claim),
    work: labels.get(forWork(claim)) || null,
  });
  const list = (claimsOfKind) =>
    claimsOfKind
      .slice(0, MAX_AWARDS)
      .map(entry)
      .filter((a) => a.name)
      .sort((a, b) => (b.year ?? 0) - (a.year ?? 0));

  return {
    nationality: countryIds.map((id) => labels.get(id)).filter(Boolean).join(', ') || null,
    awardsWon: won.length,
    awardNominations: nominated.length,
    awardList: { won: list(won), nominated: list(nominated) },
  };
}
