import { api } from '../api.js';
import { h, icon, setBusy, clear } from '../ui.js';
import { themeButton } from '../app.js';

export function renderLogin({ meta, onSignedIn }) {
  const domain = meta?.auth?.emailDomain || 'aui.ma';
  const devMode = meta && !meta.auth.connectedToAui;

  const idInput = h('input', { class: 'input', id: 'identifier', name: 'identifier', autocomplete: 'username', placeholder: `e.g. 110001 or name@${domain}`, required: true, autofocus: true, inputmode: 'email', 'aria-describedby': 'id-hint' });
  const pwInput = h('input', { class: 'input', id: 'password', name: 'password', type: 'password', autocomplete: 'current-password', placeholder: 'Your password', required: true });
  const toggleLabel = h('span', null, 'Show');
  const toggleIcon = h('span', null, icon('eye'));
  const toggle = h('button', { type: 'button', class: 'toggle-pw', 'aria-label': 'Show password', 'aria-pressed': 'false', onclick: () => {
    const show = pwInput.type === 'password';
    pwInput.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    toggleLabel.textContent = show ? 'Hide' : 'Show';
    clear(toggleIcon).append(icon(show ? 'eyeOff' : 'eye'));
    pwInput.focus();
  } }, toggleIcon, toggleLabel);
  const errorBox = h('div', { 'aria-live': 'assertive' });
  const submit = h('button', { class: 'btn btn-primary btn-lg btn-block', type: 'submit' }, 'Sign in', icon('arrow'));

  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    clear(errorBox);
    const identifier = idInput.value.trim();
    const password = pwInput.value;
    if (!identifier || !password) {
      errorBox.append(h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert'), h('div', null, !identifier ? 'Please enter your AUI ID or AUI email address.' : 'Please enter your password.')));
      (!identifier ? idInput : pwInput).focus();
      return;
    }
    setBusy(submit, true, 'Signing in…');
    try {
      const { user } = await api('/auth/login', { method: 'POST', body: { identifier, password } });
      pwInput.value = '';
      onSignedIn(user);
    } catch (err) {
      setBusy(submit, false);
      errorBox.append(h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert'), h('div', null, err.message)));
      pwInput.select();
    }
  } },
  h('div', { class: 'field' },
    h('label', { for: 'identifier' }, 'AUI ID or AUI email'),
    h('div', { class: 'input-icon' }, icon('user'), idInput),
    h('span', { class: 'hint', id: 'id-hint' }, `Use your student/staff ID number or your @${domain} email address.`)),
  h('div', { class: 'field' },
    h('label', { for: 'password' }, 'Password'),
    h('div', { class: 'input-icon' }, icon('lock'), pwInput, toggle)),
  errorBox,
  submit);

  const devNote = devMode ? h('div', { class: 'alert alert-warn dev-note' }, icon('info'), h('div', null,
    h('b', null, 'Development sign-in. '),
    'This server is not yet connected to AUI\'s account system, so real AUI emails and passwords will not work here. Sign in with a test account: ',
    h('b', null, '110001'), ' or ', h('b', null, '110002'), ' (students), ', h('b', null, '900001'), ' (staff), with the test password set by the administrator.')) : null;

  return h('div', { class: 'login-page' },
    h('section', { class: 'login-side', 'aria-hidden': 'false' },
      h('div', null,
        h('img', { class: 'logo-big', src: '/assets/aui-logo.png', alt: 'Al Akhawayn University logo', width: 200, height: 200 }),
        h('h1', null, 'GoFind — AUI Lost & Found'),
        h('p', null, 'Report lost or found items on campus, follow every update, and get your belongings back faster.'),
        h('ul', { class: 'login-points' },
          h('li', null, icon('lost'), 'Report a lost or found item in two minutes'),
          h('li', null, icon('list'), 'Track your report from submission to collection'),
          h('li', null, icon('shield'), 'Staff verify every claim before an item is handed over'))),
      h('p', { class: 'small', style: 'opacity:.75' }, 'Al Akhawayn University in Ifrane')),
    h('section', { class: 'login-main' },
      h('div', { class: 'login-top' }, themeButton()),
      h('div', { class: 'login-box' },
        h('img', { class: 'logo-sm', src: '/assets/aui-logo.png', alt: 'Al Akhawayn University logo' }),
        h('span', { class: 'eyebrow' }, icon('lock'), 'Secure sign-in'),
        h('h2', null, 'Sign in to GoFind'),
        h('p', { class: 'muted' }, 'Students and staff use the same sign-in. We recognise your account type automatically.'),
        form,
        devNote)));
}
