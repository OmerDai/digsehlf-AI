// Cast & crew: horizontally scrolling photo cards, each linking to the person.
import { h } from '../dom.js';
import { personPhoto } from '../ui.js';

export function peopleRow(title, people) {
  if (!people.length) return null;
  return h(
    'section',
    { class: 'people-section' },
    h('div', { class: 'section-head' }, h('h2', {}, title)),
    h(
      'div',
      { class: 'people-row' },
      people.map((p) =>
        h(
          'a',
          { class: 'person-card glass', href: `/person/${p.personId}` },
          personPhoto(p.photoUrl, p.name),
          h('div', { class: 'person-name' }, p.name),
          h('div', { class: 'person-role' }, p.character || p.role || ''),
        ),
      ),
    ),
  );
}
