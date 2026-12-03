import { api } from '../api.js';
import { h, icon, statusBadge, typeTag, fmtDate, timeAgo, clear, setBusy, alertBox, toast } from '../ui.js';

function denied() {
  return h('div', { class: 'card denied' },
    h('div', { class: 'big-ic' }, icon('lock')),
    h('h1', null, 'Access denied'),
    h('p', { class: 'muted', style: 'font-size:1.08rem' }, 'The records desk is only available to Lost & Found staff. Your account does not have staff access.'),
    h('p', { class: 'muted' }, 'You can still report items and follow your own reports.'),
    h('div', { style: 'display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:18px' },
      h('a', { class: 'btn btn-primary btn-lg', href: '#/' }, 'Go to my home page'),
      h('a', { class: 'btn btn-secondary btn-lg', href: '#/reports' }, 'My Reports')));
}

export async function renderStaff(ctx, openCode) {
  let stats;
  try {
    stats = await api('/staff/stats');
  } catch (err) {
    if (err.status === 403) return denied();
    throw err;
  }
  const meta = ctx.state.meta;
  const filters = { type: '', status: 'open', view: '', q: '' };
  let reports = [];
  let knownIds = null;
  let openId = null;

  // ---------------------------------------------------------- stats tiles
  const statsBox = h('div', { class: 'stats' });
  function drawStats() {
    const tile = (label, value, ic, onclick, cls = '') => h('button', { type: 'button', class: `stat ${cls}`, onclick }, h('span', { class: 'label' }, icon(ic), label), h('span', { class: 'value' }, String(value)));
    clear(statsBox).append(
      tile('New / unread', stats.unseen, 'bell', () => setFilters({ view: 'new', status: '', type: '' }), stats.unseen ? 'alert-stat' : ''),
      tile('Open reports', stats.open, 'inbox', () => setFilters({ view: '', status: 'open', type: '' })),
      tile('Lost (open)', stats.lostOpen, 'lost', () => setFilters({ view: '', status: 'open', type: 'lost' })),
      tile('Found (open)', stats.foundOpen, 'found', () => setFilters({ view: '', status: 'open', type: 'found' })),
      tile('Ready for collection', stats.byStatus.ready_for_collection, 'check', () => setFilters({ view: '', status: 'ready_for_collection', type: '' })));
  }
  drawStats();

  // ---------------------------------------------------------- code search
  const codeInput = h('input', { class: 'input', id: 'code-search', placeholder: 'GF-L-1001', maxlength: 20, autocomplete: 'off', 'aria-label': 'Report code', spellcheck: 'false' });
  const codeMsg = h('div', { 'aria-live': 'polite' });
  const codeBtn = h('button', { class: 'btn btn-lg btn-light', type: 'submit' }, icon('search'), 'Find report');
  const codeForm = h('form', { class: 'code-search', onsubmit: async (e) => {
    e.preventDefault();
    clear(codeMsg);
    const code = codeInput.value.trim().toUpperCase();
    if (!code) { codeMsg.append(h('div', { class: 'result-msg' }, icon('info'), 'Please type a report code, for example GF-L-1001.')); return; }
    if (!/^GF-[LF]-\d+$/.test(code)) { codeMsg.append(h('div', { class: 'result-msg' }, icon('alert'), `"${code}" is not a valid report code. Codes look like GF-L-1001 (lost) or GF-F-1002 (found).`)); return; }
    setBusy(codeBtn, true, 'Searching…');
    try {
      const { report } = await api(`/staff/reports/by-code/${encodeURIComponent(code)}`);
      codeMsg.append(h('div', { class: 'result-msg' }, icon('check'), `Found ${report.code} — ${report.itemName} (${report.statusLabel}).`));
      openDrawer(report.id);
    } catch (err) {
      codeMsg.append(h('div', { class: 'result-msg', role: 'alert' }, icon('alert'), err.message));
    } finally { setBusy(codeBtn, false); }
  } },
  h('h2', null, icon('search'), 'Search by report code'),
  h('p', null, 'Type the unique code a student gives you to open the report straight away.'),
  h('div', { class: 'searchbar' }, codeInput, codeBtn), codeMsg);

  // ---------------------------------------------------------- toolbar
  const typeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Report type' });
  const statusSel = h('select', { class: 'input', 'aria-label': 'Status filter', onchange: () => setFilters({ status: statusSel.value, view: '' }) },
    h('option', { value: 'open' }, 'All open reports'), h('option', { value: '' }, 'All statuses (incl. resolved)'),
    meta.statuses.map((s) => h('option', { value: s.id }, s.label)));
  let qTimer;
  const qInput = h('input', { class: 'input grow', type: 'search', placeholder: 'Search item, description, student name or ID…', 'aria-label': 'Search reports', oninput: () => { clearTimeout(qTimer); qTimer = setTimeout(() => setFilters({ q: qInput.value.trim() }), 250); } });
  const newBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' });
  const markAll = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => { await api('/staff/reports/mark-all-seen', { method: 'POST' }); await refresh(); } }, icon('eyeSeen'), 'Mark all as read');
  function drawToolbar() {
    clear(typeSeg).append(...[['', 'All'], ['lost', 'Lost'], ['found', 'Found']].map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(filters.type === v), onclick: () => setFilters({ type: v }) }, l)));
    statusSel.value = filters.status;
    clear(newBtn).append(icon('bell'), filters.view === 'new' ? 'Showing new only — show all' : 'Show new only');
    newBtn.onclick = () => setFilters({ view: filters.view === 'new' ? '' : 'new', status: filters.view === 'new' ? 'open' : '' });
  }

  // ---------------------------------------------------------- table
  const tableBody = h('tbody');
  const tableWrap = h('div', { class: 'table-wrap' });
  const countLine = h('p', { class: 'muted small', 'aria-live': 'polite', style: 'margin:0 0 10px' });
  function drawTable(arrivedIds = new Set()) {
    clear(tableBody).append(...reports.map((r) => h('tr', {
      class: `${r.isNew ? 'is-new' : ''} ${arrivedIds.has(r.id) ? 'arrive' : ''}`, tabindex: '0', 'data-code': r.code,
      onclick: () => openDrawer(r.id), onkeydown: (e) => { if (e.key === 'Enter') openDrawer(r.id); },
    },
    h('td', null, h('div', { style: 'display:flex;flex-direction:column;gap:6px;align-items:flex-start' }, r.isNew ? h('span', { class: 'new-tag' }, 'NEW') : null, h('span', { class: 'code' }, r.code))),
    h('td', null, h('div', { class: 'item' }, r.itemName), h('div', { class: 'muted small' }, `${r.categoryLabel} · ${r.areaLabel}`)),
    h('td', null, typeTag(r.type)),
    h('td', null, h('div', null, r.reporter.name), h('div', { class: 'muted small' }, `ID ${r.reporter.auiId}`)),
    h('td', null, h('div', null, fmtDate(r.createdAt)), h('div', { class: 'muted small' }, timeAgo(r.createdAt))),
    h('td', null, statusBadge(r.status, r.statusLabel)))));
    clear(tableWrap).append(reports.length
      ? h('table', { class: 'reports' }, h('thead', null, h('tr', null, ['Code', 'Item', 'Type', 'Reported by', 'Submitted', 'Status'].map((t) => h('th', { scope: 'col' }, t)))), tableBody)
      : h('div', { class: 'empty' }, icon('inbox'), h('h3', null, 'No reports match these filters'), h('p', null, 'New reports appear here automatically as soon as they are submitted.')));
    countLine.textContent = `${reports.length} report${reports.length === 1 ? '' : 's'} shown · updates automatically`;
  }

  async function refresh() {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    const [list, s] = await Promise.all([api(`/staff/reports?${qs}`), api('/staff/stats')]);
    if (!ctx.isCurrent()) return;
    const arrived = new Set();
    if (knownIds) for (const r of list.reports) if (!knownIds.has(r.id)) arrived.add(r.id);
    knownIds = new Set(list.reports.map((r) => r.id));
    reports = list.reports;
    stats = s;
    drawStats();
    drawToolbar();
    drawTable(arrived);
  }
  function setFilters(patch) {
    Object.assign(filters, patch);
    refresh().catch((e) => toast('Could not load reports', e.message, 'alert'));
  }

  // ---------------------------------------------------------- drawer
  let drawerEl = null;
  function closeDrawer() {
    drawerEl?.remove();
    drawerEl = null;
    openId = null;
    // Only tidy the address if it still points at this report (not when leaving the page).
    if (/^#\/staff\/.+/.test(location.hash)) history.replaceState(null, '', '#/staff');
  }
  ctx.onCleanup(closeDrawer);
  const escClose = (e) => { if (e.key === 'Escape' && drawerEl) closeDrawer(); };
  document.addEventListener('keydown', escClose);
  ctx.onCleanup(() => document.removeEventListener('keydown', escClose));

  async function openDrawer(id) {
    openId = id;
    const body = h('div', { class: 'drawer-body' }, h('div', { class: 'center-load' }, h('div', { class: 'spinner' })));
    const title = h('div', { style: 'flex:1;min-width:0' }, h('b', null, 'Loading…'));
    const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: closeDrawer }, icon('x'));
    drawerEl?.remove();
    drawerEl = h('div', null,
      h('div', { class: 'drawer-backdrop', onclick: closeDrawer }),
      h('div', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Report details' }, h('div', { class: 'drawer-head' }, title, closeBtn), body));
    document.body.appendChild(drawerEl);
    closeBtn.focus();
    try {
      const [{ report }, { suggestions }] = await Promise.all([api(`/staff/reports/${id}`), api(`/staff/reports/${id}/suggestions`)]);
      if (openId !== id) return;
      history.replaceState(null, '', `#/staff/${report.code}`);
      clear(title).append(h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, typeTag(report.type), h('span', { class: 'code', style: 'font-size:1.15rem' }, report.code), statusBadge(report.status, report.statusLabel)),
        h('div', { style: 'font-size:1.25rem;font-weight:800;margin-top:4px' }, report.itemName));
      clear(body).append(...detailContent(report, suggestions).filter(Boolean));
      refresh().catch(() => {}); // the report is now marked as read
    } catch (err) {
      clear(body).append(alertBox('error', 'alert', err.message));
    }
  }

  function detailContent(r, suggestions) {
    const statusSelect = h('select', { class: 'input', id: 'upd-status' }, meta.statuses.map((s) => h('option', { value: s.id, selected: s.id === r.status }, s.label)));
    const explain = h('span', { class: 'hint' });
    const setExplain = () => { const s = meta.statuses.find((x) => x.id === statusSelect.value); explain.textContent = `The student will see: "${r.type === 'found' ? s.found : s.lost}"`; };
    statusSelect.addEventListener('change', setExplain);
    setExplain();
    const note = h('textarea', { class: 'input', id: 'upd-note', rows: 3, maxlength: 1000, placeholder: 'e.g. We have a backpack that may be yours. Please come to the desk with your ID card between 9 am and 4 pm.' });
    const internal = h('textarea', { class: 'input', id: 'upd-internal', rows: 2, maxlength: 1000, placeholder: 'Only staff can see this note.' });
    const matchCode = h('input', { class: 'input', id: 'upd-match', maxlength: 20, placeholder: r.type === 'lost' ? 'GF-F-…' : 'GF-L-…', value: r.matchedCode || '' });
    const msg = h('div', { 'aria-live': 'polite' });
    const save = h('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, icon('check'), 'Save update');
    const form = h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      clear(msg);
      const payload = { status: statusSelect.value, note: note.value.trim(), internalNote: internal.value.trim() };
      const mc = matchCode.value.trim().toUpperCase();
      if (mc && mc !== (r.matchedCode || '')) payload.matchCode = mc;
      if (payload.status === r.status && !payload.note && !payload.internalNote && !payload.matchCode) {
        msg.append(alertBox('warn', 'info', 'Nothing has changed. Choose a new status or write a note.'));
        return;
      }
      setBusy(save, true, 'Saving…');
      try {
        const { report } = await api(`/staff/reports/${r.id}/update`, { method: 'POST', body: payload });
        toast('Report updated', `${report.code} is now "${report.statusLabel}". The student has been notified.`, 'check');
        await refresh();
        if (openId === report.id) openDrawer(report.id); // only if the panel is still open
      } catch (err) {
        setBusy(save, false);
        msg.append(alertBox('error', 'alert', err.message));
      }
    } },
    h('h3', null, 'Update this report'),
    h('div', { class: 'form-grid', style: 'margin-top:14px' },
      h('div', { class: 'field full' }, h('label', { for: 'upd-status' }, 'Status'), statusSelect, explain),
      h('div', { class: 'field full' }, h('label', { for: 'upd-note' }, 'Message to the student', h('span', { class: 'opt' }, '(optional, they will see it)')), note),
      h('div', { class: 'field' }, h('label', { for: 'upd-internal' }, 'Internal note', h('span', { class: 'opt' }, '(staff only)')), internal),
      h('div', { class: 'field' }, h('label', { for: 'upd-match' }, `Link to a ${r.type === 'lost' ? 'found' : 'lost'} report`, h('span', { class: 'opt' }, '(optional)')), matchCode)),
    msg,
    h('div', { class: 'form-actions', style: 'margin-top:18px;padding-top:18px' }, save));

    const sugg = h('div', { class: 'card' },
      h('h3', null, `Possible matches among ${r.type === 'lost' ? 'found' : 'lost'} reports`),
      h('p', { class: 'muted small' }, 'Calculated from category, colour, area and shared details. Always check in person before handing anything over.'),
      suggestions.length ? h('div', { class: 'grid', style: 'gap:10px' }, suggestions.map((s) => h('div', { class: 'suggestion' },
        h('div', null, h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, h('span', { class: 'code' }, s.report.code), h('b', null, s.report.itemName), statusBadge(s.report.status, s.report.statusLabel)),
          h('div', { class: 'muted small' }, `${s.strength === 'strong' ? 'Strong' : 'Possible'} match (${Math.round(s.score * 100)}%) · ${s.reasons.join(', ')}`)),
        h('div', { style: 'display:flex;gap:8px' },
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openDrawer(s.report.id) }, 'Open'),
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => { matchCode.value = s.report.code; statusSelect.value = 'possible_match'; setExplain(); matchCode.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, icon('link'), 'Link'))))) : h('p', { class: 'muted', style: 'margin:0' }, 'No likely matches right now.'));

    return [
      h('div', { class: 'card' },
        h('h3', null, 'Report details'),
        r.hasImage ? h('img', { class: 'photo-full', src: `/api/reports/${r.id}/image`, alt: `Photo of ${r.itemName}`, style: 'margin:12px 0 18px' }) : null,
        h('dl', { class: 'kv', style: 'margin-top:12px' },
          h('dt', null, 'Type'), h('dd', null, r.type === 'lost' ? 'Lost item' : 'Found item'),
          h('dt', null, 'Category'), h('dd', null, r.categoryLabel),
          h('dt', null, 'Colour'), h('dd', null, r.colorLabel || 'Not given'),
          h('dt', null, 'Description'), h('dd', null, r.description),
          h('dt', null, 'Distinguishing details'), h('dd', null, r.features || 'None given'),
          h('dt', null, r.type === 'lost' ? 'Lost around' : 'Found at'), h('dd', null, `${r.areaLabel}${r.locationDetail ? ' — ' + r.locationDetail : ''}`),
          h('dt', null, 'Date and time'), h('dd', null, `${fmtDate(r.eventDate)}${r.eventTime ? ' · ' + r.eventTime : ''}`),
          r.handedInLabel ? [h('dt', null, 'Item is now'), h('dd', null, r.handedInLabel)] : null,
          h('dt', null, 'Submitted'), h('dd', null, fmtDate(r.createdAt, true)),
          h('dt', null, 'Linked report'), h('dd', null, r.matchedCode || 'None'))),
      h('div', { class: 'card' },
        h('h3', null, 'Reported by'),
        h('dl', { class: 'kv', style: 'margin-top:12px' },
          h('dt', null, 'Name'), h('dd', null, r.reporter.name),
          h('dt', null, 'AUI ID'), h('dd', null, r.reporter.auiId),
          h('dt', null, 'Email'), h('dd', null, h('a', { href: `mailto:${r.reporter.email}?subject=${encodeURIComponent('Lost & Found report ' + r.code)}` }, r.reporter.email)),
          h('dt', null, 'Phone'), h('dd', null, r.contactPhone || 'Not given'))),
      form,
      sugg,
      h('div', { class: 'card' },
        h('h3', null, 'History'),
        h('ul', { class: 'timeline' }, [...r.timeline].reverse().map((t) => h('li', { class: t.visibility === 'staff' ? 'staff-only' : '' },
          h('b', null, t.status ? `Status: ${t.statusLabel}` : t.visibility === 'staff' ? 'Internal note' : 'Message to student'),
          t.note ? h('div', null, t.note) : null,
          h('time', { datetime: t.at }, `${fmtDate(t.at, true)} · ${t.by}${t.visibility === 'staff' ? ' · staff only' : ''}`))))),
    ];
  }

  // ---------------------------------------------------------- live
  ctx.onLive((type) => {
    if (['report.created', 'report.updated', 'report.seen', 'poll'].includes(type)) refresh().catch(() => {});
  });

  await refresh();
  if (openCode) {
    api(`/staff/reports/by-code/${encodeURIComponent(openCode)}`).then(({ report }) => openDrawer(report.id)).catch((e) => toast('Report not found', e.message, 'alert'));
  }

  return h('div', null,
    h('div', { class: 'page-head' },
      h('div', null, h('span', { class: 'eyebrow' }, icon('dashboard'), 'Staff only'), h('h1', null, 'Lost & Found records desk'),
        h('p', null, 'Every report submitted by students and staff appears here automatically. New reports are highlighted until someone opens them.')),
      h('a', { class: 'btn btn-primary', href: '#/found' }, icon('found'), 'Log a found item')),
    statsBox,
    codeForm,
    h('div', { class: 'toolbar' }, typeSeg, statusSel, qInput, newBtn, markAll),
    countLine,
    tableWrap);
}
