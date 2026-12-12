// Bits shared by the admin pages.
import { h, icon } from '../../dom.js';

export function adminHead(title, subtitle, back = { href: '/admin', label: 'Admin' }) {
  return h(
    'div',
    { class: 'page-head admin-head' },
    h('div', {}, back ? h('a', { class: 'crumb', href: back.href }, '← ', back.label) : null, h('h1', {}, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null),
  );
}

export function field(label, input, help) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, help ? h('span', { class: 'field-help' }, help) : null);
}

export function typeSelect(value = 'movie', attrs = {}) {
  return h(
    'select',
    { class: 'select', name: 'type', ...attrs },
    h('option', { value: 'movie', selected: value === 'movie' }, 'Movie'),
    h('option', { value: 'show', selected: value === 'show' }, 'TV Show'),
    h('option', { value: 'game', selected: value === 'game' }, 'Video Game'),
  );
}

/** A live image preview that follows a URL input. */
export function imagePreview(input, { round = false, label = 'Preview' } = {}) {
  const box = h('div', { class: `image-preview${round ? ' image-preview--round' : ''}` });
  const draw = () => {
    const url = input.value.trim();
    box.replaceChildren();
    if (!/^https?:\/\//i.test(url)) {
      box.append(h('span', { class: 'muted' }, label));
      return;
    }
    const img = h('img', { src: url, alt: 'Image preview' });
    img.addEventListener('error', () => box.replaceChildren(h('span', { class: 'preview-error' }, icon('x'), "Can't load this image")), { once: true });
    box.append(img);
  };
  input.addEventListener('input', draw);
  draw();
  return { el: box, draw };
}

export const adminBack = () => h('a', { class: 'crumb', href: '/admin' }, '← Admin');
