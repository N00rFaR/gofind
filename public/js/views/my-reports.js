import { api } from '../api.js';
import { h, icon, statusBadge, typeTag, fmtDate, timeAgo, clear } from '../ui.js';

function tracker(report, statuses) {
  const order = statuses.map((s) => s.id);
  const cur = order.indexOf(report.status);
  const lastDate = {};
  for (const t of report.timeline) if (t.status) lastDate[t.status] = t.at;
  return h('ol', { class: 'tracker', 'aria-label': `Progress: step ${cur + 1} of ${order.length}, ${report.statusLabel}` },
    statuses.map((s, i) => {
      const done = i < cur || (i === cur && s.id === 'resolved');
      const current = i === cur && !done;
      return h('li', { class: done ? 'done' : current ? 'current' : '', 'aria-current': i === cur ? 'step' : null },
        h('span', { class: 'node' }, done ? icon('check') : String(i + 1)),
        s.label,
        lastDate[s.id] && i <= cur ? h('span', { class: 'when' }, fmtDate(lastDate[s.id])) : null);
    }));
}

function reportCard(r, statuses) {
  const thumb = r.hasImage
    ? h('img', { class: 'thumb', src: `/api/reports/${r.id}/image`, alt: `Photo of ${r.itemName}`, loading: 'lazy' })
    : h('div', { class: 'thumb' }, icon(r.type === 'lost' ? 'lost' : 'found'));
  return h('article', { class: 'report-card', id: `r-${r.code}`, 'data-code': r.code },
    h('div', { class: 'rc-head' }, thumb,
      h('div', { class: 'rc-main' },
        h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, typeTag(r.type), h('span', { class: 'code' }, r.code)),
        h('h3', null, r.itemName),
        h('div', { class: 'meta-row' },
          h('span', null, icon('calendar'), `Submitted ${fmtDate(r.createdAt)}`),
          h('span', null, icon('pin'), r.areaLabel),
          h('span', null, icon('tag'), r.categoryLabel))),
      h('div', { style: 'text-align:right' }, statusBadge(r.status, r.statusLabel), h('div', { class: 'muted small', style: 'margin-top:6px' }, `Updated ${timeAgo(r.updatedAt)}`))),
    h('div', { class: 'rc-body' },
      tracker(r, statuses),
      h('div', { class: 'explain' },
        h('b', null, `What "${r.statusLabel}" means`),
        h('span', { style: 'color:var(--text-2)' }, r.statusExplanation),
        r.latestUpdate ? h('span', { class: 'small muted' }, `Latest update (${fmtDate(r.latestUpdate.at, true)}): ${r.latestUpdate.text}`) : null),
      r.staffFeedback ? h('div', { class: 'feedback' }, h('b', null, 'Message from Lost & Found staff'), h('div', { style: 'margin-top:4px' }, r.staffFeedback.note), h('div', { class: 'small muted' }, fmtDate(r.staffFeedback.at, true))) : null,
      h('details', { class: 'more' },
        h('summary', null, 'Full history and report details', icon('chevron')),
        h('div', { class: 'two-col', style: 'grid-template-columns:1fr 1fr;margin-top:8px' },
          h('div', null, h('h4', null, 'History'),
            h('ul', { class: 'timeline' }, [...r.timeline].reverse().map((t) => h('li', null,
              h('b', null, t.status ? `Status: ${t.statusLabel}` : 'Message from staff'),
              t.note ? h('div', null, t.note) : null,
              h('time', { datetime: t.at }, `${fmtDate(t.at, true)} · ${t.by}`))))),
          h('dl', { class: 'kv', style: 'grid-template-columns:150px 1fr' },
            h('dt', null, 'Description'), h('dd', null, r.description),
            r.features ? [h('dt', null, 'Details'), h('dd', null, r.features)] : null,
            r.colorLabel ? [h('dt', null, 'Colour'), h('dd', null, r.colorLabel)] : null,
            h('dt', null, r.type === 'lost' ? 'Lost on' : 'Found on'), h('dd', null, `${fmtDate(r.eventDate)}${r.eventTime ? ' · ' + r.eventTime : ''}`),
            r.locationDetail ? [h('dt', null, 'Exact spot'), h('dd', null, r.locationDetail)] : null,
            r.handedInLabel ? [h('dt', null, 'Item is now'), h('dd', null, r.handedInLabel)] : null)))));
}

export async function renderMyReports(ctx, focusCode) {
  const statuses = ctx.state.meta.statuses;
  let reports = [];
  let filter = 'all';
  const list = h('div', { class: 'report-list', 'aria-live': 'polite' });
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Filter reports' });

  function draw() {
    const shown = reports.filter((r) => filter === 'all' || (filter === 'open' ? r.status !== 'resolved' : r.status === 'resolved'));
    clear(seg).append(...[['all', `All (${reports.length})`], ['open', `Open (${reports.filter((r) => r.status !== 'resolved').length})`], ['resolved', 'Resolved']].map(([id, label]) =>
      h('button', { type: 'button', 'aria-pressed': String(filter === id), onclick: () => { filter = id; draw(); } }, label)));
    clear(list).append(...(shown.length ? shown.map((r) => reportCard(r, statuses)) : [h('div', { class: 'card empty' }, icon('inbox'),
      h('h3', null, reports.length ? 'No reports in this view' : 'No reports yet'),
      h('p', null, reports.length ? 'Try another filter.' : 'When you submit a lost or found report, you can follow it here.'),
      !reports.length ? h('div', { style: 'display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:12px' },
        h('a', { class: 'btn btn-primary', href: '#/lost' }, 'I lost something'), h('a', { class: 'btn btn-secondary', href: '#/found' }, 'I found something')) : null)]));
  }
  function flash(code) {
    const el = document.getElementById(`r-${code}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 4000);
  }
  async function load() {
    const d = await api('/reports/mine');
    if (!ctx.isCurrent()) return;
    reports = d.reports;
    draw();
  }
  await load();

  // Live: staff changed one of my reports → replace it in place and highlight it.
  ctx.onLive((type, data) => {
    if (type === 'report.updated' && data && data.code) {
      const i = reports.findIndex((r) => r.code === data.code);
      if (i >= 0) reports[i] = data; else reports.unshift(data);
      draw();
      flash(data.code);
    } else if (type === 'poll') load().catch(() => {});
  });
  if (focusCode) setTimeout(() => flash(focusCode.toUpperCase()), 50);

  return h('div', null,
    h('div', { class: 'page-head' },
      h('div', null, h('span', { class: 'eyebrow' }, icon('list'), 'Track my reports'), h('h1', null, 'My Reports'),
        h('p', null, 'Follow the progress of every report you submitted. This page updates by itself when staff change a status.')),
      seg),
    h('div', { class: 'two-col' }, list,
      h('aside', { class: 'sticky' },
        h('div', { class: 'card' }, h('h3', null, 'What each status means'),
          h('div', { class: 'legend', style: 'margin-top:14px' }, statuses.map((s) => h('div', null, statusBadge(s.id, s.label), h('p', null, s.lost))))),
        h('div', { class: 'panel-soft' }, h('b', null, 'Collecting an item?'), h('p', { class: 'muted', style: 'margin:6px 0 0' }, 'Wait until the status is "Ready for Collection", then bring your AUI ID card to the Lost & Found desk.')))));
}
