// The search box in the top bar: titles first, then people, members and
// franchises, as you type. Arrow keys move, Enter opens, Escape closes.
// Press "/" anywhere to jump into it.
import { api } from '../api.js';
import { h, icon, replace } from '../dom.js';
import { TYPE_LABEL, year } from '../format.js';
import { navigate } from '../router.js';
import { personPhoto, posterImage } from '../ui.js';

export function searchBox() {
  const input = h('input', {
    class: 'nav-search-input',
    type: 'search',
    placeholder: 'Search titles, people, members…',
    autocomplete: 'off',
    role: 'combobox',
    'aria-expanded': 'false',
    'aria-controls': 'search-results',
    'aria-autocomplete': 'list',
    'aria-label': 'Search DigShelf',
  });
  const panel = h('div', { class: 'search-panel glass', id: 'search-results', role: 'listbox', hidden: true });
  const wrap = h('div', { class: 'nav-search' }, h('label', { class: 'nav-search-field' }, icon('search'), input, h('kbd', { class: 'nav-search-key', 'aria-hidden': 'true' }, '/')), panel);

  let timer = null;
  let token = 0;
  let options = [];
  let active = -1;

  const open = (yes) => {
    panel.hidden = !yes;
    input.setAttribute('aria-expanded', String(yes));
    wrap.classList.toggle('is-open', yes);
  };

  function setActive(i) {
    active = i;
    options.forEach((o, n) => o.classList.toggle('is-active', n === i));
    if (i >= 0) {
      input.setAttribute('aria-activedescendant', options[i].id);
      options[i].scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function go(href) {
    open(false);
    input.blur();
    navigate(href);
  }

  function option(href, media, title, sub, n) {
    return h(
      'a',
      { class: 'search-option', href, role: 'option', id: `search-opt-${n}`, onclick: (e) => (e.preventDefault(), go(href)) },
      h('span', { class: 'search-media' }, media),
      h('span', { class: 'search-text' }, h('span', { class: 'search-title' }, title), sub ? h('span', { class: 'search-sub' }, sub) : null),
    );
  }

  function draw(result) {
    let n = 0;
    const groups = [];
    const group = (label, nodes) => nodes.length && groups.push(h('div', { class: 'search-group', role: 'group', 'aria-label': label }, h('div', { class: 'search-group-label' }, label), nodes));
    group(
      'Titles',
      result.items.slice(0, 6).map((i) => option(`/item/${i.id}`, h('span', { class: `search-poster type-${i.type}` }, posterImage(i.posterUrl, i.title)), i.title, [year(i.releaseDate) || 'TBA', TYPE_LABEL[i.type]].join(' · '), n++)),
    );
    group('People', result.people.slice(0, 4).map((p) => option(`/person/${p.id}`, personPhoto(p.photoUrl, p.name, { className: 'search-face' }), p.name, p.knownFor || null, n++)));
    group('Members', result.users.slice(0, 4).map((u) => option(`/u/${encodeURIComponent(u.username)}`, h('span', { class: 'avatar avatar--tiny' }, u.username[0].toUpperCase()), u.username, u.role === 'admin' ? 'Admin' : 'Member', n++)));
    group('Franchises', result.franchises.slice(0, 3).map((f) => option(`/franchise/${f.id}`, h('span', { class: 'search-icon' }, icon('layers')), f.name, 'Franchise', n++)));
    const all = h('a', { class: 'search-all', href: `/search?q=${encodeURIComponent(result.query)}`, role: 'option', id: `search-opt-${n}`, onclick: (e) => (e.preventDefault(), go(`/search?q=${encodeURIComponent(result.query)}`)) }, icon('search'), `See all results for “${result.query}”`);
    replace(panel, groups.length ? groups : h('p', { class: 'search-none' }, `Nothing found for “${result.query}”.`), all);
    options = [...panel.querySelectorAll('[role="option"]')];
    setActive(-1);
    open(true);
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) return open(false);
    timer = setTimeout(async () => {
      const mine = ++token;
      try {
        const result = await api(`/search?q=${encodeURIComponent(q)}&limit=6`);
        if (mine === token && input.value.trim()) draw(result);
      } catch {
        /* keep the old results */
      }
    }, 180);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (panel.hidden || !options.length) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((active + step + options.length) % options.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0) go(options[active].getAttribute('href'));
      else if (input.value.trim()) go(`/search?q=${encodeURIComponent(input.value.trim())}`);
    } else if (e.key === 'Escape') {
      open(false);
      input.blur();
    }
  });
  input.addEventListener('focus', () => input.value.trim() && options.length && open(true));
  wrap.addEventListener('focusout', (e) => !wrap.contains(e.relatedTarget) && setTimeout(() => !wrap.contains(document.activeElement) && open(false), 0));
  document.addEventListener('click', (e) => !wrap.contains(e.target) && open(false));
  document.addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      input.focus();
    }
  });

  return { el: wrap, clear: () => ((input.value = ''), open(false)) };
}
