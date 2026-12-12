// Shared helper for talking to outside data services.
import { HttpError } from '../../lib/errors.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchJson(url, options = {}, serviceName = 'The data source') {
  let response;
  // If the service says "too many requests" (429), wait and try again a few times.
  for (let attempt = 0; ; attempt++) {
    try {
      response = await fetch(url, { ...options, signal: AbortSignal.timeout(15_000) });
    } catch (error) {
      throw new HttpError(502, `${serviceName} could not be reached. Please try again in a moment.`, 'SOURCE_UNREACHABLE');
    }
    if (response.status !== 429 || attempt >= 4) break;
    const retryAfter = Number(response.headers.get('retry-after'));
    await sleep(retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt);
  }
  if (response.status === 404) throw new HttpError(404, `${serviceName} has no such title.`, 'SOURCE_NOT_FOUND');
  if (response.status === 401 || response.status === 403) {
    throw new HttpError(502, `${serviceName} rejected DigShelf's API key. Check the server settings.`, 'SOURCE_AUTH');
  }
  if (response.status === 429) throw new HttpError(503, `${serviceName} is busy right now. Please try again shortly.`, 'SOURCE_BUSY');
  if (!response.ok) throw new HttpError(502, `${serviceName} returned an error (${response.status}).`, 'SOURCE_ERROR');
  return response.json();
}

/** Run `worker` over `list` with at most `limit` running at once. */
export async function mapLimit(list, limit, worker) {
  const results = new Array(list.length);
  let next = 0;
  async function lane() {
    while (next < list.length) {
      const index = next++;
      results[index] = await worker(list[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, lane));
  return results;
}

/** "Los Angeles, California, USA" → "USA" */
export function countryFromPlace(place) {
  if (!place) return null;
  const last = place.split(',').at(-1).trim();
  return last || null;
}

export const unixToDate = (seconds) => (seconds ? new Date(seconds * 1000).toISOString().slice(0, 10) : null);
