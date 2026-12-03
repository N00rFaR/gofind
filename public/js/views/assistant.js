import { api } from '../api.js';
import { h, icon, richText, clear, statusBadge } from '../ui.js';

const KEY = 'gofind.chat';
const GREETING = {
  role: 'assistant',
  content: "Hi! I'm the GoFind assistant. Tell me what you **lost** or **found**. I'll ask a few questions, check the reports for possible matches, and **log the report for you** once you confirm. I'll also post staff updates here, and I can tell you the status of your own reports.",
  quickReplies: ['I lost something', 'I found something', 'Check my reports'],
};

function uuid() {
  return (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function renderAssistant(ctx) {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { /* ignore */ }
  let turns = saved?.turns || [GREETING];
  let convState = saved?.state || {};
  let lastDraft = saved?.draft || null;
  let contextStart = saved?.contextStart || 0; // the server only sees the conversation since the last submitted report
  let tracked = saved?.tracked || {};          // code -> { status, feedbackAt } for reports logged from this chat
  let busy = false;

  const log = h('div', { class: 'chat-log', 'aria-live': 'polite', 'aria-label': 'Conversation' });
  const input = h('input', { class: 'input', id: 'chat-input', placeholder: 'Type your message… e.g. "I lost my blue water bottle in the library"', maxlength: 1000, autocomplete: 'off', 'aria-label': 'Message' });
  const sendBtn = h('button', { class: 'btn btn-primary btn-lg', type: 'submit', 'aria-label': 'Send' }, icon('send'), h('span', null, 'Send'));
  const engineNote = h('span', { class: 'small muted' });

  const persist = () => sessionStorage.setItem(KEY, JSON.stringify({ turns, state: convState, draft: lastDraft, contextStart, tracked }));
  const say = (content, extra = {}) => turns.push({ role: 'assistant', content, local: true, ...extra });

  function useDraft(draft) {
    sessionStorage.setItem('gofind.draft', JSON.stringify(draft));
    ctx.navigate(`#/${draft.type}`);
  }

  // Logs the confirmed draft as a real report — the same record the staff desk sees.
  async function submitDraft(draft) {
    if (!draft || busy) return;
    if (!draft.clientKey) draft.clientKey = uuid(); // same key on retries = never a duplicate report
    busy = true;
    draw();
    try {
      const { report, duplicate } = await api('/reports', { method: 'POST', body: draft });
      tracked[report.code] = { status: report.status, feedbackAt: report.staffFeedback?.at || null };
      say(duplicate
        ? `This report was already logged as **${report.code}**, so I didn't create a second one. Its status is **${report.statusLabel}**.`
        : `Done! Your ${report.type} report is logged as **${report.code}** (${report.itemName}). The Lost & Found team can already see it on their desk.\n\nYou can follow it in **My Reports**, and I'll post any staff update right here while this chat is open.`,
      { report: { code: report.code, itemName: report.itemName, status: report.status, statusLabel: report.statusLabel }, quickReplies: ['Open My Reports', 'Report something else'] });
      lastDraft = null;
      convState = {};
      contextStart = turns.length; // the next item starts a fresh conversation for the server
    } catch (err) {
      if (err.status === 0) {
        say(err.message, { error: true, retrySubmit: true, quickReplies: ['Try again'] });
      } else {
        say(`I couldn't log it yet: ${err.message} You can tell me the missing detail, or open it in the form.`, { quickReplies: ['Edit in the form first'] });
      }
    } finally {
      busy = false;
      persist();
      draw();
    }
  }

  function retryLast() {
    const errIdx = turns.length - 1;
    const err = turns[errIdx];
    if (!err?.error) return;
    turns.splice(errIdx, 1);
    if (err.retrySubmit) return submitDraft(lastDraft);
    const lastUser = turns[turns.length - 1];
    if (lastUser?.role === 'user') {
      turns.pop();
      send(lastUser.content);
    }
  }

  function onQuick(q) {
    if (/^try again$/i.test(q)) return retryLast();
    if (/^(yes, submit it|submit this report|submit a new report anyway)$/i.test(q) && lastDraft) {
      turns.push({ role: 'user', content: q, local: true });
      return submitDraft(lastDraft);
    }
    if (/^edit in the form first$/i.test(q) && lastDraft) return useDraft(lastDraft);
    if (/^open my reports$/i.test(q)) return ctx.navigate('#/reports');
    if (/^report something else$/i.test(q)) return send('I lost something');
    send(q);
  }

  function draw() {
    clear(log);
    turns.forEach((t, idx) => {
      const isLast = idx === turns.length - 1;
      if (t.role === 'user') {
        log.append(h('div', { class: 'msg user' }, h('div', { class: 'bubble' }, t.content)));
        return;
      }
      log.append(h('div', { class: `msg bot${t.error ? ' error' : ''}` }, h('div', { class: 'av' }, icon(t.error ? 'alert' : 'spark')), h('div', { class: 'bubble' }, richText(t.content))));
      (t.matches || []).forEach((m) => log.append(h('div', { class: 'match-card' },
        h('div', { class: 'tag' }, m.strength === 'strong' ? 'Strong possible match · not confirmed' : 'Possible match · not confirmed'),
        h('div', { style: 'margin:6px 0 4px;font-weight:600' }, m.summary),
        m.agreesOn?.length ? h('div', { class: 'small muted' }, `Agrees on: ${m.agreesOn.join(', ')}`) : null)));
      if (t.report) {
        log.append(h('div', { class: 'draft-card logged-card' },
          h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, icon('check'), h('span', { class: 'code' }, t.report.code), h('b', null, t.report.itemName), statusBadge(t.report.status, t.report.statusLabel)),
          h('a', { class: 'btn btn-secondary btn-sm', href: `#/reports/${t.report.code}`, style: 'margin-top:12px' }, icon('list'), 'Track it in My Reports')));
      }
      if (t.draft && lastDraft && t.draft.clientKey === lastDraft.clientKey) {
        const meta = ctx.state.meta;
        log.append(h('div', { class: 'draft-card' },
          h('b', null, `Your ${t.draft.type} report, ready to send`),
          h('dl', { class: 'kv', style: 'grid-template-columns:130px 1fr;margin:10px 0 14px' },
            h('dt', null, 'Item'), h('dd', null, t.draft.itemName || '—'),
            h('dt', null, 'Category'), h('dd', null, (meta.categories.find((c) => c.id === t.draft.category) || {}).label || '—'),
            t.draft.color ? [h('dt', null, 'Colour'), h('dd', null, (meta.colors.find((c) => c.id === t.draft.color) || {}).label)] : null,
            h('dt', null, 'Where'), h('dd', null, [(meta.areas.find((a) => a.id === t.draft.area) || {}).label, t.draft.locationDetail].filter(Boolean).join(' — ')),
            h('dt', null, 'When'), h('dd', null, t.draft.eventDate),
            t.draft.features ? [h('dt', null, 'Details'), h('dd', null, t.draft.features)] : null,
            h('dt', null, 'Description'), h('dd', null, t.draft.description)),
          h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' },
            h('button', { class: 'btn btn-primary', type: 'button', disabled: busy, 'data-action': 'submit-draft', onclick: () => onQuick('Yes, submit it') }, icon('send'), 'Submit this report'),
            h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => useDraft(t.draft) }, icon('arrow'), 'Edit in the form'))));
      }
      if (isLast && t.quickReplies?.length && !busy) {
        log.append(h('div', { class: 'quick' }, t.quickReplies.map((q) => h('button', { type: 'button', onclick: () => onQuick(q) }, q))));
      }
    });
    if (busy) log.append(h('div', { class: 'msg bot' }, h('div', { class: 'av' }, icon('spark')), h('div', { class: 'bubble' }, h('span', { class: 'typing', 'aria-label': 'Assistant is working' }, h('i'), h('i'), h('i')))));
    // Show the START of the newest answer (long answers stay readable);
    // while waiting, stay at the bottom.
    const lastBot = [...log.querySelectorAll('.msg.bot')].pop();
    const last = turns[turns.length - 1];
    if (!busy && last && last.role === 'assistant' && lastBot && turns.length > 1) log.scrollTop = Math.max(0, lastBot.offsetTop - 16);
    else log.scrollTop = log.scrollHeight;
  }

  async function send(text) {
    const msg = String(text || '').trim();
    if (!msg || busy) return;
    // A typed "yes" / "submit it" right after a draft = confirmation.
    if (lastDraft && /^(yes|yeah|yep|ok|okay|sure|go ahead|please do|submit|send it)\b/i.test(msg)) {
      input.value = '';
      turns.push({ role: 'user', content: msg, local: true });
      return submitDraft(lastDraft);
    }
    turns.push({ role: 'user', content: msg });
    busy = true;
    input.value = '';
    sendBtn.disabled = true;
    draw();
    try {
      const convo = turns.slice(contextStart).filter((t) => !t.local && !t.error).map((t) => ({ role: t.role, content: t.content }));
      while (convo.length && convo[0].role !== 'user') convo.shift();
      const res = await api('/assistant', { method: 'POST', body: { messages: convo, state: convState } });
      convState = res.state || {};
      if (res.draft) lastDraft = { ...res.draft, clientKey: uuid() };
      turns.push({ role: 'assistant', content: res.reply, quickReplies: res.quickReplies, matches: res.matches, draft: res.draft ? lastDraft : null });
      engineNote.textContent = res.engine === 'claude' ? 'Language help: Claude AI. Facts come from the GoFind database.' : 'Built-in assistant. Facts come from the GoFind database.';
    } catch (err) {
      say(err.message, { error: true, quickReplies: ['Try again'] });
    } finally {
      busy = false;
      sendBtn.disabled = false;
      persist();
      draw();
      input.focus();
    }
  }

  // Staff changed a report that was logged from this chat → say so in the chat.
  ctx.onLive((type, data) => {
    if (type !== 'report.updated' || !data?.code || !tracked[data.code]) return;
    const prev = tracked[data.code];
    const fbAt = data.staffFeedback?.at || null;
    if (prev.status === data.status && prev.feedbackAt === fbAt) return;
    const parts = [`Update on **${data.code}** (${data.itemName}): `];
    parts.push(prev.status !== data.status ? `the status is now **${data.statusLabel}**. ${data.statusExplanation}` : 'staff sent you a message.');
    if (fbAt && fbAt !== prev.feedbackAt) parts.push(`\n\nMessage from Lost & Found staff: "${data.staffFeedback.note}"`);
    tracked[data.code] = { status: data.status, feedbackAt: fbAt };
    say(parts.join(''), { report: { code: data.code, itemName: data.itemName, status: data.status, statusLabel: data.statusLabel }, quickReplies: ['Open My Reports'] });
    persist();
    draw();
  });

  const form = h('form', { class: 'chat-input', onsubmit: (e) => { e.preventDefault(); send(input.value); } }, input, sendBtn);
  draw();
  setTimeout(() => input.focus(), 50);

  return h('div', null,
    h('div', { class: 'page-head' },
      h('div', null, h('span', { class: 'eyebrow' }, icon('spark'), 'AI assistant'), h('h1', null, 'Ask the GoFind assistant'),
        h('p', null, 'It asks before it guesses, logs your report when you confirm, and posts staff updates here. It never invents matches or shares other people\'s information.')),
      h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => { turns = [GREETING]; convState = {}; lastDraft = null; contextStart = 0; tracked = {}; persist(); draw(); } }, icon('refresh'), 'New conversation')),
    h('div', { class: 'two-col' },
      h('div', { class: 'card chat' }, log, form),
      h('aside', { class: 'sticky' },
        h('div', { class: 'card' }, h('h3', null, 'What the assistant can do'),
          h('ul', { class: 'info-list', style: 'margin-top:14px' },
            h('li', null, h('span', { class: 'ic' }, icon('lost')), h('div', null, h('b', null, 'Help you describe an item'), h('span', null, 'It asks one question at a time.'))),
            h('li', null, h('span', { class: 'ic' }, icon('search')), h('div', null, h('b', null, 'Check for possible matches'), h('span', null, 'Only items that really fit. A possible match is never a promise — staff confirm it.'))),
            h('li', null, h('span', { class: 'ic' }, icon('send')), h('div', null, h('b', null, 'Log the report for you'), h('span', null, 'Only after you confirm. It goes straight to the staff desk.'))),
            h('li', null, h('span', { class: 'ic' }, icon('list')), h('div', null, h('b', null, 'Keep you updated'), h('span', null, 'Staff updates appear here, and in My Reports. Only your own reports.'))))),
        h('div', { class: 'panel-soft' }, h('b', null, 'Privacy'), h('p', { class: 'muted', style: 'margin:6px 0 8px' }, 'The assistant never shows who found an item or details you did not mention. Staff check every claim in person.'), engineNote))));
}
