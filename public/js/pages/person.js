// /person/:id — photo, name, birthday, country, and their titles.
import { api } from '../api.js';
import { posterCard } from '../components/card.js';
import { h } from '../dom.js';
import { formatDate, year } from '../format.js';
import { setTitle } from '../router.js';
import { personPhoto } from '../ui.js';

function age(birthday) {
  const born = new Date(`${birthday}T00:00:00Z`);
  const now = new Date();
  let years = now.getUTCFullYear() - born.getUTCFullYear();
  if (now.getUTCMonth() < born.getUTCMonth() || (now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() < born.getUTCDate())) years--;
  return years;
}

export async function personPage({ params }) {
  const { person, works } = await api(`/people/${encodeURIComponent(params.id)}`);
  setTitle(person.name);

  const byDate = (a, b) => String(b.releaseDate ?? '9999').localeCompare(String(a.releaseDate ?? '9999'));
  const acting = works.filter((w) => w.inCast).sort(byDate);
  const crew = works.filter((w) => w.roles.length).sort(byDate);

  const grid = (list, caption) =>
    h('div', { class: 'poster-grid' }, list.map((w) => posterCard(w, { caption: [year(w.releaseDate) || 'TBA', caption(w) ? [h('span', { class: 'dot' }, '·'), caption(w)] : null] })));

  const facts = [
    person.birthday ? h('div', { class: 'fact' }, h('span', { class: 'muted' }, 'Born'), h('b', {}, `${formatDate(person.birthday, { month: 'long' })} (age ${age(person.birthday)})`)) : null,
    person.country ? h('div', { class: 'fact' }, h('span', { class: 'muted' }, 'From'), h('b', {}, person.country)) : null,
    h('div', { class: 'fact' }, h('span', { class: 'muted' }, 'On DigShelf'), h('b', {}, `${works.length} ${works.length === 1 ? 'title' : 'titles'}`)),
  ];

  return h(
    'div',
    { class: 'person-page' },
    h('section', { class: 'person-hero glass' }, personPhoto(person.photoUrl, person.name, { className: 'person-hero-photo' }), h('div', {}, h('p', { class: 'eyebrow' }, 'Person'), h('h1', {}, person.name), h('div', { class: 'facts' }, facts))),
    acting.length ? h('section', {}, h('div', { class: 'section-head' }, h('h2', {}, 'Acting')), grid(acting, (w) => w.characters.join(' / '))) : null,
    crew.length ? h('section', {}, h('div', { class: 'section-head' }, h('h2', {}, 'Behind the scenes')), grid(crew, (w) => w.roles.join(', '))) : null,
    !works.length ? h('p', { class: 'muted' }, 'No titles on DigShelf yet.') : null,
  );
}
