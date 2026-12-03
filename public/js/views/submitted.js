import { api } from '../api.js';
import { h, icon, statusBadge, toast } from '../ui.js';

export async function renderSubmitted(ctx, code) {
  const { report } = await api(`/reports/mine/${encodeURIComponent(code || '')}`);
  let duplicate = false;
  try {
    const last = JSON.parse(sessionStorage.getItem('gofind.lastSubmit') || 'null');
    duplicate = !!(last && last.code === report.code && last.duplicate);
  } catch { /* ignore */ }
  const copyBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(report.code); toast('Copied', `${report.code} is on your clipboard.`, 'copy', 3000); } catch { toast('Could not copy', 'Please write the code down.', 'alert'); }
  } }, icon('copy'), 'Copy');
  return h('div', { class: 'card success-box' },
    h('div', { class: 'big-ic' }, icon('check')),
    h('h1', null, duplicate ? 'This report was already submitted' : 'Your report has been submitted'),
    h('p', { class: 'muted', style: 'font-size:1.1rem' }, duplicate
      ? 'We found the same report you sent a moment ago, so we did not create a second one. Here is its code:'
      : 'It is saved and already visible to the Lost & Found team. Your report code is:'),
    h('div', { class: 'code-display' }, h('span', { class: 'code', 'data-testid': 'report-code' }, report.code), copyBtn),
    h('div', { style: 'display:flex;justify-content:center;gap:12px;align-items:center;margin-bottom:22px' }, h('span', { class: 'muted' }, 'Current status:'), statusBadge(report.status, report.statusLabel)),
    h('div', { class: 'panel-soft', style: 'text-align:left;margin:0 auto 26px;max-width:600px' },
      h('b', null, 'What happens next'),
      h('ol', { style: 'margin:10px 0 0;padding-left:22px;color:var(--text-2);display:grid;gap:6px' },
        h('li', null, 'A staff member reviews your report.'),
        h('li', null, report.type === 'lost' ? 'They compare it with items that have been handed in.' : 'They compare it with reports from people who lost something.'),
        h('li', null, 'Every change appears in My Reports, and you get a notification.'))),
    h('div', { style: 'display:flex;gap:12px;justify-content:center;flex-wrap:wrap' },
      h('a', { class: 'btn btn-primary btn-lg', href: `#/reports/${report.code}` }, icon('list'), 'Track it in My Reports'),
      h('a', { class: 'btn btn-secondary btn-lg', href: ctx.state.user.role === 'staff' ? '#/staff' : '#/' }, 'Back to home')));
}
