// /person/:id — photo, bio, birth, nationality, awards, and their titles.
// Bio, nationality and awards may still be on their way (fetched in the
// background); the page then asks again a few times until they arrive.
// Hovering (or focusing) an award counter lists the awards; clicking opens them all.
import { api } from '../api.js';
import { posterCard } from '../components/card.js';
import { h, icon, replace } from '../dom.js';
import { formatDate, year } from '../format.js';
import { setTitle } from '../router.js';
import { openModal, personPhoto } from '../ui.js';

function ageBetween(birthday, end) {
  const born = new Date(`${birthday}T00:00:00Z`);
  const to = end ? new Date(`${end}T00:00:00Z`) : new Date();
  let years = to.getUTCFullYear() - born.getUTCFullYear();
  if (to.getUTCMonth() < born.getUTCMonth() || (to.getUTCMonth() === born.getUTCMonth() && to.getUTCDate() < born.getUTCDate())) years--;
  return years;
}

function heroContent(person, works) {
  const fact = (label, value) => (value ? h('div', { class: 'fact' }, h('span', { class: 'muted' }, label), h('b', {}, value)) : null);
  const born = person.birthday
    ? `${formatDate(person.birthday, { month: 'long' })}${person.deathday ? '' : ` (age ${ageBetween(person.birthday)})`}`
    : null;
  const counters =
    person.awardsWon !== null || person.awardNominations !== null
      ? h(
          'div',
          { class: 'award-counters' },
          awardCounter(person, 'won', '🏆', person.awardsWon, ['award won', 'awards won']),
          awardCounter(person, 'nominated', '🎖️', person.awardNominations, ['nomination', 'nominations']),
        )
      : null;
  return [
    personPhoto(person.photoUrl, person.name, { className: 'person-hero-photo' }),
    h(
      'div',
      { class: 'person-hero-text' },
      h('p', { class: 'eyebrow' }, person.knownFor || 'Person'),
      h('h1', {}, person.name),
      h(
        'div',
        { class: 'facts' },
        fact('Born', born),
        fact('Died', person.deathday ? `${formatDate(person.deathday, { month: 'long' })}${person.birthday ? ` (age ${ageBetween(person.birthday, person.deathday)})` : ''}` : null),
        fact('Birthplace', person.placeOfBirth),
        fact('Nationality', person.nationality),
        fact('On DigShelf', `${works.length} ${works.length === 1 ? 'title' : 'titles'}`),
      ),
      counters,
      person.biography ? bio(person.biography) : null,
      person.wikidataId && (person.nationality || counters)
        ? h('p', { class: 'source-credit muted' }, 'Nationality and awards from ', h('a', { href: `https://www.wikidata.org/wiki/${person.wikidataId}`, target: '_blank', rel: 'noopener' }, 'Wikidata', icon('external')))
        : null,
    ),
  ];
}

const POPOVER_SIZE = 8;

function awardLine(a) {
  return h(
    'li',
    { class: 'award-line' },
    h('span', { class: 'award-year' }, a.year ? String(a.year) : '—'),
    h('span', { class: 'award-name' }, a.name, a.work ? h('span', { class: 'award-work' }, ` · ${a.work}`) : null),
  );
}

/** A counter like "🏆 3 awards won" that lists the awards on hover/focus and opens them all on click. */
function awardCounter(person, kind, emoji, count, [one, many]) {
  const list = person.awardList?.[kind] || [];
  const label = count === 1 ? one : many;
  const inner = [h('span', { class: 'award-icon', 'aria-hidden': 'true' }, emoji), h('b', {}, String(count ?? 0)), h('span', {}, label)];
  if (!list.length) return h('div', { class: 'award-counter' }, inner);

  const title = `${person.name}: ${kind === 'won' ? 'awards won' : 'nominations'}`;
  const showAll = () =>
    openModal({
      title,
      className: 'award-modal',
      content: [
        h('ul', { class: 'award-list' }, list.map(awardLine)),
        count > list.length ? h('p', { class: 'muted' }, `Wikidata lists ${count}; ${count - list.length} have no English name yet.`) : null,
      ],
      actions: [{ label: 'Close', className: 'btn--ghost', value: true }],
    });
  const popId = `award-pop-${kind}`;
  return h(
    'div',
    { class: 'award-wrap' },
    h('button', { type: 'button', class: 'award-counter is-interactive', 'aria-describedby': popId, onclick: showAll }, inner),
    h(
      'div',
      { class: 'award-pop glass', id: popId, role: 'tooltip' },
      h('ul', { class: 'award-list' }, list.slice(0, POPOVER_SIZE).map(awardLine)),
      h('p', { class: 'award-pop-foot muted' }, list.length > POPOVER_SIZE ? `+ ${list.length - POPOVER_SIZE} more — click to see all` : 'Click to open the list'),
    ),
  );
}

function bio(text) {
  const p = h('p', { class: 'person-bio' }, text);
  if (text.length < 420) return p;
  p.classList.add('is-clamped');
  const more = h('button', { type: 'button', class: 'link-btn', 'aria-expanded': 'false' }, 'Read more');
  more.addEventListener('click', () => {
    const open = p.classList.toggle('is-clamped') === false;
    more.textContent = open ? 'Show less' : 'Read more';
    more.setAttribute('aria-expanded', String(open));
  });
  return h('div', { class: 'person-bio-wrap' }, p, more);
}

export async function personPage({ params }) {
  const data = await api(`/people/${encodeURIComponent(params.id)}`);
  const { person, works } = data;
  setTitle(person.name);

  const byDate = (a, b) => String(b.releaseDate ?? '9999').localeCompare(String(a.releaseDate ?? '9999'));
  const acting = works.filter((w) => w.inCast).sort(byDate);
  const crew = works.filter((w) => w.roles.length).sort(byDate);

  const grid = (list, caption) =>
    h('div', { class: 'poster-grid' }, list.map((w) => posterCard(w, { caption: [year(w.releaseDate) || 'TBA', caption(w) ? [h('span', { class: 'dot' }, '·'), caption(w)] : null] })));

  const hero = h('section', { class: 'person-hero glass' }, heroContent(person, works));
  if (data.updating) {
    // Details are being looked up right now; fill them in as soon as they arrive.
    let tries = 0;
    const poll = async () => {
      tries += 1;
      try {
        const fresh = await api(`/people/${encodeURIComponent(params.id)}`);
        if (!hero.isConnected) return;
        replace(hero, heroContent(fresh.person, fresh.works));
        if (fresh.updating && tries < 6) setTimeout(poll, 1000);
      } catch {
        /* keep what we have */
      }
    };
    setTimeout(poll, 600);
  }

  return h(
    'div',
    { class: 'person-page' },
    hero,
    acting.length ? h('section', {}, h('div', { class: 'section-head' }, h('h2', {}, 'Acting')), grid(acting, (w) => w.characters.join(' / '))) : null,
    crew.length ? h('section', {}, h('div', { class: 'section-head' }, h('h2', {}, 'Behind the scenes')), grid(crew, (w) => w.roles.join(', '))) : null,
    !works.length ? h('p', { class: 'muted' }, 'No titles on DigShelf yet.') : null,
  );
}
