import { api } from '../api.js';
import { h, icon, statusBadge, typeTag, timeAgo, fmtDate, clear } from '../ui.js';

export async function renderHome(ctx) {
  const first = ctx.state.user.name.split(' ')[0];
  const recentBox = h('div');

  async function loadRecent() {
    const { reports } = await api('/reports/mine');
    if (!ctx.isCurrent()) return;
    const open = reports.filter((r) => r.status !== 'resolved');
    clear(recentBox).append(
      h('div', { class: 'card' },
        h('div', { class: 'card-title' },
          h('h2', null, 'Your reports'),
          h('a', { class: 'btn btn-secondary btn-sm', href: '#/reports' }, 'See all', icon('arrow'))),
        reports.length
          ? h('div', { class: 'grid', style: 'gap:12px' }, reports.slice(0, 4).map((r) => h('a', {
            href: `#/reports/${r.code}`, class: 'suggestion', style: 'text-decoration:none;color:inherit',
          },
          h('div', { style: 'display:flex;gap:14px;align-items:center;flex-wrap:wrap' }, typeTag(r.type), h('span', { class: 'code' }, r.code), h('b', null, r.itemName)),
          h('div', { style: 'display:flex;gap:14px;align-items:center' }, h('span', { class: 'muted small' }, `Updated ${timeAgo(r.updatedAt)}`), statusBadge(r.status, r.statusLabel)))))
          : h('div', { class: 'empty' }, icon('inbox'), h('p', null, 'You have not submitted any reports yet.'), h('p', { class: 'small' }, 'When you do, you can follow their progress here.')),
        open.length ? h('p', { class: 'muted small', style: 'margin:14px 0 0' }, `${open.length} open report${open.length > 1 ? 's' : ''}. You will get an update here as soon as staff change a status.`) : null));
  }
  await loadRecent();
  ctx.onLive((type) => { if (type === 'report.updated' || type === 'poll') loadRecent().catch(() => {}); });

  const card = (href, cls, ic, title, text, go) => h('a', { href, class: `action-card ${cls}` },
    h('span', { class: 'ic' }, icon(ic)), h('h3', null, title), h('p', null, text), h('span', { class: 'go' }, go, icon('arrow')));

  return h('div', null,
    h('section', { class: 'hero' },
      h('span', { class: 'eyebrow', style: 'color:#fff;opacity:.85' }, fmtDate(new Date().toISOString())),
      h('h1', null, `Hello, ${first}! How can we help today?`),
      h('p', null, 'Lost something on campus, or found something that belongs to someone else? Report it here and follow it step by step.'),
      h('div', { class: 'hero-actions' },
        h('a', { class: 'btn btn-lg btn-light', href: '#/lost' }, icon('lost'), 'I lost something'),
        h('a', { class: 'btn btn-lg btn-secondary', href: '#/found' }, icon('found'), 'I found something'))),
    h('div', { class: 'action-grid' },
      card('#/lost', 'gold', 'lost', 'I lost something', 'Describe your item so staff can look for it and match it with items handed in.', 'Report a lost item'),
      card('#/found', '', 'found', 'I found something', 'Tell us what you found and where. Staff will help return it to its owner.', 'Report a found item'),
      card('#/assistant', 'violet', 'chat', 'Ask the assistant', 'Not sure what to do? The assistant asks a few questions and checks for possible matches.', 'Start a chat'),
      card('#/reports', 'info', 'list', 'My Reports', 'See the status of every report you submitted and messages from staff.', 'Track my reports')),
    h('div', { class: 'two-col' },
      recentBox,
      h('div', { class: 'card' },
        h('h2', null, 'How GoFind works'),
        h('div', { class: 'steps', style: 'grid-template-columns:1fr;margin-top:18px' },
          h('div', { class: 'step' }, h('span', { class: 'num' }, '1'), h('div', null, h('h4', null, 'Submit a report'), h('p', null, 'You get a unique report code straight away.'))),
          h('div', { class: 'step' }, h('span', { class: 'num' }, '2'), h('div', null, h('h4', null, 'Staff review it'), h('p', null, 'The Lost & Found team compares lost and found reports.'))),
          h('div', { class: 'step' }, h('span', { class: 'num' }, '3'), h('div', null, h('h4', null, 'Follow the updates'), h('p', null, 'My Reports shows each step. Bring your AUI ID card when you collect an item.')))))));
}
