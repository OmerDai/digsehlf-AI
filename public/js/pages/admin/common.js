// Bits shared by the admin pages.
import { h, icon } from '../../dom.js';
import { openModal } from '../../ui.js';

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

/**
 * Run an admin action; if the server asks for the admin's password (acting on another
 * admin), ask for it (and a two-step code when needed) and try once more.
 * Resolves to the result, or undefined when the admin cancels.
 */
export async function withAdminConfirm(run) {
  try {
    return await run({});
  } catch (error) {
    if (error.code !== 'CONFIRM_REQUIRED') throw error;
    const creds = await askAdminPassword(Boolean(error.data?.needsCode));
    if (!creds) return undefined;
    return run(creds);
  }
}

function askAdminPassword(needsCode) {
  return new Promise((resolve) => {
    const password = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
    const code = needsCode ? h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '11' }) : null;
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    {
      openModal({
        title: 'Confirm it’s you',
        content: h(
          'div',
          { class: 'form-fields' },
          h('p', { class: 'muted' }, 'This changes another admin, so please confirm with your own password.'),
          field('Your password', password),
          code ? field('Code from your authenticator app', code) : null,
        ),
        actions: [
          { label: 'Cancel', className: 'btn--ghost', value: false },
          { label: 'Confirm', className: 'btn--accent', onClick: (close) => { close(true); finish({ password: password.value, code: code?.value }); } },
        ],
        onClose: () => finish(null),
      });
      setTimeout(() => password.focus(), 50);
    }
  });
}
