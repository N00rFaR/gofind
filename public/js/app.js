import { api } from './api.js';
import { h, icon, clear, toast, loading, timeAgo } from './ui.js';
import { renderLogin } from './views/login.js';
import { renderHome } from './views/home.js';
import { renderReportForm } from './views/report-form.js';
import { renderMyReports } from './views/my-reports.js';
import { renderAssistant } from './views/assistant.js';
import { renderStaff } from './views/staff.js';
import { renderSubmitted } from './views/submitted.js';

const root = document.getElementById('app');

export const state = {
  user: null,
  meta: null,
  unread: 0,
  notifications: [],
};

// ------------------------------------------------------------------ theme
export function applyTheme(theme, { save = false } = {}) {
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem('gofind.theme', theme); } catch { /* ignore */ }
  document.querySelectorAll('[data-theme-toggle]').forEach(updateThemeButton);
  if (save && state.user) {
    state.user.theme = theme;
    api('/me/theme', { method: 'PUT', body: { theme } }).catch(() => toast('Could not save your theme', 'It will reset next time you sign in.', 'alert'));
  }
}
const currentTheme = () => document.documentElement.getAttribute('data-theme');
function updateThemeButton(btn) {
  const dark = currentTheme() === 'dark';
  clear(btn).append(icon(dark ? 'sun' : 'moon'));
  btn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
  btn.title = dark ? 'Light mode' : 'Dark mode';
}
export function themeButton() {
  const b = h('button', { class: 'icon-btn', type: 'button', 'data-theme-toggle': '', onclick: () => applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', { save: true }) });
  updateThemeButton(b);
  return b;
}

// ------------------------------------------------------- live updates (SSE)
let source = null;
let pollTimer = null;
const liveHandlers = new Set();
export function onLive(fn) {
  liveHandlers.add(fn);
  return () => liveHandlers.delete(fn);
}
function emitLive(type, data) {
  for (const fn of [...liveHandlers]) {
    try { fn(type, data); } catch (e) { console.error(e); }
  }
}
function startLive() {
  stopLive();
  if (window.EventSource) {
    source = new EventSource('/api/events');
    for (const ev of ['report.created', 'report.updated', 'report.seen', 'notification']) {
      source.addEventListener(ev, (e) => {
        let data = {};
        try { data = JSON.parse(e.data); } catch { /* ignore */ }
        if (ev === 'notification') {
          state.unread += 1;
          renderBell();
          toast('Report update', data.message, 'bell', 9000);
        }
        if (ev === 'report.created' && state.user?.role === 'staff') {
          toast(`New ${data.type} report`, `${data.code} — ${data.itemName}`, 'inbox', 8000);
        }
        emitLive(ev, data);
      });
    }
  }
  // Safety net: refresh every 30 s even if the live connection drops.
  pollTimer = setInterval(() => { emitLive('poll', {}); loadNotifications(); }, 30000);
}
function stopLive() {
  if (source) source.close();
  source = null;
  clearInterval(pollTimer);
}

// --------------------------------------------------------- notifications
async function loadNotifications() {
  if (!state.user) return;
  try {
    const d = await api('/notifications');
    state.unread = d.unread;
    state.notifications = d.notifications;
    renderBell();
  } catch { /* ignore */ }
}
function renderBell() {
  document.querySelectorAll('[data-bell-count]').forEach((el) => {
    el.textContent = state.unread > 9 ? '9+' : String(state.unread);
    el.classList.toggle('hidden', !state.unread);
  });
}

// ------------------------------------------------------------------ shell
const NAV = {
  student: [
    { href: '#/', label: 'Home', icon: 'home', match: /^#?\/?$/ },
    { href: '#/lost', label: 'I lost something', short: 'Lost', icon: 'lost' },
    { href: '#/found', label: 'I found something', short: 'Found', icon: 'found' },
    { href: '#/assistant', label: 'Assistant', icon: 'chat' },
    { href: '#/reports', label: 'My Reports', short: 'My Reports', icon: 'list' },
  ],
  staff: [
    { href: '#/staff', label: 'Records desk', short: 'Desk', icon: 'dashboard', match: /^#\/(staff)?$/ },
    { href: '#/found', label: 'Log a found item', short: 'Log item', icon: 'found' },
    { href: '#/reports', label: 'My Reports', short: 'Mine', icon: 'list' },
  ],
};

function closeMenus() {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.menu') && !e.target.closest('[data-menu-trigger]')) closeMenus();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });

function openNotifications(anchor) {
  closeMenus();
  const list = state.notifications.length
    ? h('ul', { class: 'notif-list' }, state.notifications.map((n) => h('li', { class: n.read ? '' : 'unread' },
      n.message, h('time', null, timeAgo(n.at)))))
    : h('p', { class: 'muted', style: 'padding:14px' }, 'No updates yet. You will see a message here when staff update one of your reports.');
  const menu = h('div', { class: 'menu', role: 'dialog', 'aria-label': 'Notifications', style: 'min-width:360px' },
    h('div', { class: 'menu-head' }, h('b', null, 'Updates')), list,
    h('a', { href: '#/reports', onclick: closeMenus }, icon('list'), 'Open My Reports'));
  anchor.parentElement.appendChild(menu);
  if (state.unread) {
    api('/notifications/read', { method: 'POST' }).then(() => { state.unread = 0; renderBell(); }).catch(() => {});
  }
}

function openUserMenu(anchor) {
  closeMenus();
  const u = state.user;
  const menu = h('div', { class: 'menu', role: 'menu' },
    h('div', { class: 'menu-head' }, h('b', null, u.name), h('div', { class: 'small muted' }, u.email), h('div', { class: 'small muted' }, `AUI ID ${u.auiId} · ${u.role === 'staff' ? 'Staff' : 'Student'}`)),
    h('button', { role: 'menuitem', onclick: () => { closeMenus(); applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', { save: true }); } },
      icon(currentTheme() === 'dark' ? 'sun' : 'moon'), currentTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'),
    h('button', { role: 'menuitem', 'data-action': 'logout', onclick: logout }, icon('logout'), 'Sign out'));
  anchor.parentElement.appendChild(menu);
}

function shell(content) {
  const u = state.user;
  const links = NAV[u.role];
  const hash = location.hash || '#/';
  const isCurrent = (l) => (l.match ? l.match.test(hash) : hash === l.href || hash.startsWith(l.href + '/'));
  const initials = u.name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const bellBtn = h('button', { class: 'icon-btn', 'data-menu-trigger': '', 'aria-label': 'Updates', title: 'Updates', onclick: (e) => openNotifications(e.currentTarget) },
    icon('bell'), h('span', { class: 'badge-dot hidden', 'data-bell-count': '' }));
  const userBtn = h('button', { class: 'user-chip', 'data-menu-trigger': '', 'aria-haspopup': 'menu', 'aria-label': 'Account menu', onclick: (e) => openUserMenu(e.currentTarget) },
    h('span', { class: 'avatar' }, initials || 'U'),
    h('span', { class: 'who' }, h('b', null, u.name.replace(/\s*\(.*\)$/, '')), h('span', null, u.role)), icon('chevron'));

  const nav = h('header', { class: 'topnav' }, h('div', { class: 'container' },
    h('a', { class: 'brand', href: '#/' },
      h('img', { src: '/assets/aui-logo.png', alt: 'Al Akhawayn University logo', width: 60, height: 60 }),
      h('span', { class: 'brand-text' }, h('strong', null, 'GoFind'), h('span', null, 'AUI Lost & Found'))),
    h('nav', { class: 'nav-links', 'aria-label': 'Main' }, links.map((l) => h('a', { href: l.href, 'aria-current': isCurrent(l) ? 'page' : null }, icon(l.icon), l.label))),
    h('div', { class: 'nav-right' }, themeButton(), h('div', { class: 'rel' }, bellBtn), h('div', { class: 'rel' }, userBtn))));
  const tabbar = h('nav', { class: 'tabbar', 'aria-label': 'Main' }, links.map((l) => h('a', { href: l.href, 'aria-current': isCurrent(l) ? 'page' : null }, icon(l.icon), l.short || l.label)));
  const footer = h('footer', { class: 'footer' }, h('div', { class: 'container' },
    h('span', null, '© Al Akhawayn University in Ifrane · GoFind Lost & Found'),
    h('span', null, state.meta?.auth?.connectedToAui ? 'Signed in with your AUI account' : 'Development sign-in — not yet connected to AUI accounts')));
  const main = h('main', { class: 'page', id: 'main' }, h('div', { class: 'container' }, content));
  const wrap = h('div', { class: 'app-shell' }, nav, main, footer, tabbar);
  setTimeout(renderBell);
  return wrap;
}

// ----------------------------------------------------------------- routing
let cleanups = [];
let renderToken = 0;

async function route() {
  closeMenus();
  for (const fn of cleanups) fn();
  cleanups = [];
  const token = ++renderToken;
  const hash = location.hash || '#/';

  if (!state.user) {
    clear(root).append(renderLogin({ meta: state.meta, onSignedIn }));
    document.title = 'Sign in · GoFind AUI Lost & Found';
    return;
  }

  const ctx = {
    state,
    onCleanup: (fn) => cleanups.push(fn),
    onLive: (fn) => cleanups.push(onLive(fn)),
    navigate: (to) => { location.hash = to; },
    isCurrent: () => token === renderToken,
  };
  const [path, ...rest] = hash.replace(/^#\/?/, '').split('/');
  let view;
  let title = 'GoFind';
  const holder = h('div', null, loading());
  clear(root).append(shell(holder));
  try {
    switch (path) {
      case '':
        if (state.user.role === 'staff') { location.replace('#/staff'); return; }
        view = await renderHome(ctx); title = 'Home'; break;
      case 'lost': view = await renderReportForm(ctx, 'lost'); title = 'I lost something'; break;
      case 'found': view = await renderReportForm(ctx, 'found'); title = 'I found something'; break;
      case 'assistant': view = await renderAssistant(ctx); title = 'Assistant'; break;
      case 'reports': view = await renderMyReports(ctx, rest[0]); title = 'My Reports'; break;
      case 'submitted': view = await renderSubmitted(ctx, rest[0]); title = 'Report submitted'; break;
      case 'staff': view = await renderStaff(ctx, rest[0]); title = 'Records desk'; break;
      default: view = h('div', { class: 'denied' }, h('h1', null, 'Page not found'), h('p', null, 'This page does not exist.'), h('a', { class: 'btn btn-primary', href: '#/' }, 'Go home'));
    }
  } catch (err) {
    view = h('div', { class: 'alert alert-error', role: 'alert' }, icon('alert'), h('div', null, err.message || 'Something went wrong.'));
  }
  if (token !== renderToken) return;
  clear(holder).append(view);
  document.title = `${title} · GoFind AUI Lost & Found`;
  window.scrollTo({ top: 0 });
}

async function onSignedIn(user) {
  state.user = user;
  applyTheme(user.theme); // the theme saved on the user's account wins
  startLive();
  loadNotifications();
  if (!location.hash || location.hash === '#/' || location.hash === '#/login') location.hash = user.role === 'staff' ? '#/staff' : '#/';
  route();
}

async function logout() {
  closeMenus();
  try { await api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  signedOut();
}
function signedOut() {
  stopLive();
  state.user = null;
  state.unread = 0;
  state.notifications = [];
  sessionStorage.clear();
  history.replaceState(null, '', '#/');
  route();
}
window.addEventListener('gofind:signed-out', () => { if (state.user) { toast('Your session ended', 'Please sign in again.', 'lock'); signedOut(); } });
window.addEventListener('hashchange', route);

(async function start() {
  clear(root).append(loading('Starting GoFind…'));
  try { state.meta = await api('/meta'); } catch { /* login page shows its own error */ }
  try {
    const { user } = await api('/auth/me');
    if (!user) throw new Error('signed out');
    await onSignedIn(user);
  } catch {
    route();
  }
})();
