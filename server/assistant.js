'use strict';
// GoFind AI assistant.
//
// Design rule carried over from the original GoFind: the assistant asks before
// it guesses. Facts (report statuses, possible matches) are ALWAYS computed by
// this server from the database — the language model, when enabled, only
// helps understand the user and phrase questions. It never sees other
// people's identities and can never invent a match or a status.
const config = require('./config');
const { db } = require('./db');
const matching = require('./matching');
const { statusLabel, statusExplanation } = require('./statuses');

const VALUABLES = new Set(['phone', 'laptop', 'wallet', 'id_card', 'bank_card', 'cashwallet_card', 'watch', 'jewelry', 'keys']);

const RX = {
  lost: /\b(lost|lose|losing|missing|misplaced|can'?t find|cannot find|forgot|left (it|my)|where is my|dropped my)\b/,
  found: /\b(found|picked up|someone left|saw an? .* (left|lying)|lying around|handed in|i have (a|an|someone)|i've got (a|an))\b/,
  status: /\b(status|my reports?|track|tracking|check (on )?my|gf-[lf]-\d+)\b/,
  stolen: /\b(stolen|stole|theft|thief|robbed|took my)\b/,
  urgent: /\b(threat|threatened|harass|harassment|emergency|unsafe|danger|hurt|injured|weapon|fight)\b/,
  no: /^\s*(no|nope|nothing|none|not really|nothing special|no idea|i don'?t know|not sure)\b/,
  greeting: /^\s*(hi|hello|hey|salam|salut|bonjour|good (morning|afternoon|evening))\b/,
};

function clean(s, n = 600) {
  return String(s || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
}

function guessItemName(text) {
  const m = text.toLowerCase().match(/\b(?:lost|found|missing|misplaced|forgot|left|dropped|picked up)\s+(?:my|a|an|the|some|someone'?s)\s+([a-z][a-z \-]{1,40}?)(?=[.,!?]| in | at | on | near | yesterday| today| this| last|$)/);
  return m ? m[1].trim().replace(/\s+/g, ' ').slice(0, 40) : null;
}

// Brand + model as the user wrote it: "iphone 14 pro max", "galaxy s23", "airpods pro".
const MODEL_RX = /\b(iphone|ipad|macbook|airpods|apple watch|samsung|galaxy|pixel|huawei|xiaomi|redmi|oppo|dell|hp|lenovo|asus|acer|jbl|beats|sony|casio|rolex|hydro ?flask|stanley|decathlon|jansport|nike|adidas|eastpak|herschel)((?:\s+(?:\d{1,4}|pro|max|plus|mini|ultra|air|se|note|lite|galaxy|buds\d*|s\d{1,3}|a\d{1,3}|x\d*)\b)*)/i;
function guessModel(text) {
  const m = String(text).match(MODEL_RX);
  if (!m) return null;
  return (m[1] + (m[2] || '')).replace(/\s+/g, ' ').trim().replace(/^iphone/i, 'iPhone').replace(/^ipad/i, 'iPad').replace(/^macbook/i, 'MacBook').replace(/^airpods/i, 'AirPods').replace(/\b(pro|max|plus|mini|ultra|air)\b/gi, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).replace(/\b(galaxy|samsung)\b/gi, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).replace(/\b([sa])(\d)/gi, (m, l, d) => l.toUpperCase() + d).replace(/^[a-z](?![A-Z])/, (c) => c.toUpperCase());
}

// The exact spot in the user's own words: "in the lab of building 11" → "Lab of building 11".
function guessSpot(text) {
  const rx = /\b(?:in|at|near|inside|outside|behind|next to|under|on)\s+(?:the\s+|my\s+)?([a-z0-9][a-z0-9 '\-]{2,60}?)(?=\s*(?:[.,!?;]|$|\b(?:yesterday|today|tonight|this|last|and|but|i think|around|when|where|it)\b))/gi;
  let best = null;
  for (const m of String(text).matchAll(rx)) {
    const v = m[1].trim();
    if (/^(the )?(morning|afternoon|evening|night|case|front|back|side|screen|it|a|an)$/i.test(v)) continue;
    if (/^(the )?(morning|afternoon|evening)\b/i.test(v)) continue;
    best = v;
  }
  return best ? best.replace(/^(a|an) /i, '').replace(/^./, (c) => c.toUpperCase()).slice(0, 160) : null;
}

const HANDED_RX = [
  ['desk', /\b(lost (and|&) found desk|the desk|handed it (in|to the desk)|gave it to (the )?(lost|desk))\b/],
  ['security', /\b(security|guard)\b/],
  ['with_me', /\b(still have it|i have it|with me|kept it|i('| a)m keeping)\b/],
  ['left', /\b(left it|where i found it|didn'?t (take|touch) it)\b/],
];
function guessHandedIn(turns) {
  let found = null;
  for (const t of turns) for (const [id, rx] of HANDED_RX) if (rx.test(t.toLowerCase())) found = id;
  return found;
}

function isoDaysAgo(d) {
  return new Date(Date.now() - d * 864e5).toISOString().slice(0, 10);
}

// Combine everything the user has said into one picture of the item.
function understand(userTurns) {
  const all = userTurns.join(' . ');
  const lower = ` ${all.toLowerCase()} `;
  const attrs = { category: null, color: null, area: null, features: [], daysAgo: undefined };
  for (const t of userTurns) {
    const p = matching.parseText(t);
    if (p.category) attrs.category = p.category; // later turns can correct earlier ones
    if (p.color) attrs.color = p.color;
    if (p.area) attrs.area = p.area;
    if (p.daysAgo !== undefined) attrs.daysAgo = p.daysAgo;
    for (const f of p.features) if (!attrs.features.includes(f)) attrs.features.push(f);
  }
  let intent = null;
  // Most recent explicit intent wins.
  for (const t of userTurns) {
    // "Lost & Found desk" names a place, not an intent.
    const l = ` ${t.toLowerCase().replace(/lost\s*(&|and|n)\s*found/g, 'desk')} `;
    if (RX.status.test(l)) intent = 'status';
    else if (RX.lost.test(l) || RX.stolen.test(l)) intent = 'lost';
    else if (RX.found.test(l)) intent = 'found';
  }
  const codes = [...new Set((all.toUpperCase().match(/GF-[LF]-\d+/g) || []))];
  let itemName = null;
  for (const t of userTurns) itemName = guessItemName(t) || itemName;
  if (!attrs.category && itemName) attrs.category = 'other';
  let model = null;
  let spot = null;
  for (const t of userTurns) {
    model = guessModel(t) || model;
    spot = guessSpot(t) || spot;
  }
  return {
    intent, attrs, codes, itemName, model, spot, handedIn: guessHandedIn(userTurns),
    stolen: RX.stolen.test(lower), urgent: RX.urgent.test(lower),
    describedText: all,
  };
}

function itemPhrase(attrs, itemName) {
  if (attrs.category && attrs.category !== 'other') {
    const c = matching.label.category(attrs.category).toLowerCase();
    return attrs.color ? `${matching.label.color(attrs.color).toLowerCase()} ${c}` : c;
  }
  return itemName || 'item';
}

// Short replies ("Yesterday", "Library", "Nothing special") are already captured as
// fields, so the description keeps only the sentences that describe the item.
const QUICK_ONLY = /^(i (lost|found) something|phone|keys|backpack|student id card|water bottle|library|cafeteria|classroom buildings|residence halls|not sure|somewhere else|nothing special|no|nope|today|yesterday|this week|last week|black|blue|grey|other colour)\.?$/i;
function makeDraft(type, u, userTurns) {
  const { attrs } = u;
  const descriptive = userTurns.filter((t) => t.trim().length >= 12 && !QUICK_ONLY.test(t.trim()));
  let description = (descriptive.length ? descriptive : userTurns).map((t) => t.trim().replace(/^./, (c) => c.toUpperCase()).replace(/([^.!?])$/, '$1.')).join(' ');
  if (description.length < 10) description = `${description} (reported through the GoFind assistant)`.trim();
  const colorWord = attrs.color ? matching.label.color(attrs.color) + ' ' : '';
  const name = u.model
    ? `${colorWord}${u.model}`
    : attrs.category && attrs.category !== 'other'
      ? `${colorWord}${matching.label.category(attrs.category).toLowerCase()}`
      : (u.itemName || '');
  const area = attrs.area || 'other';
  return {
    type,
    itemName: name.replace(/^./, (c) => c.toUpperCase()).slice(0, 80),
    category: attrs.category || 'other',
    color: attrs.color || '',
    area,
    locationDetail: u.spot || (type === 'found' ? matching.label.area(area) : ''),
    description: description.slice(0, 1500),
    features: attrs.features.join(', '),
    eventDate: isoDaysAgo(Math.min(attrs.daysAgo ?? 0, 365)),
    handedIn: type === 'found' ? (u.handedIn || '') : '',
  };
}

// Human summary of a draft, shown before the student confirms.
function draftSummary(d) {
  const when = d.eventDate === isoDaysAgo(0) ? 'today' : d.eventDate === isoDaysAgo(1) ? 'yesterday' : d.eventDate;
  return `**${d.itemName}**, ${d.type === 'lost' ? 'lost' : 'found'} ${when}${d.locationDetail ? ` (${d.locationDetail})` : ''}.`;
}

// --------------------------------------------------------------- facts
function ownReports(userId) {
  return db.prepare('SELECT * FROM reports WHERE user_id = ? ORDER BY id DESC').all(userId);
}

function statusFacts(user, codes) {
  const mine = ownReports(user.id);
  if (!mine.length) {
    return { reply: "You don't have any reports yet. If you lost or found something, tell me about it and I'll help you write a report.", quickReplies: ['I lost something', 'I found something'] };
  }
  const lines = [];
  const notMine = [];
  const targets = codes.length ? codes : mine.slice(0, 3).map((r) => r.code);
  for (const code of targets) {
    const r = mine.find((x) => x.code === code);
    if (!r) { notMine.push(code); continue; }
    lines.push(`• ${r.code} — ${r.item_name}: **${statusLabel(r.status)}**. ${statusExplanation(r.status, r.type)}`);
  }
  let reply = lines.length ? `Here is the latest from the database:\n${lines.join('\n')}` : '';
  if (notMine.length) reply += `${reply ? '\n\n' : ''}I can only show reports that belong to your own account, so I can't share anything about ${notMine.join(', ')}.`;
  reply += '\n\nYou can see the full timeline for each report in **My Reports**.';
  return { reply, quickReplies: ['Open My Reports'] };
}

// Search found reports for a lost-item description. Only safe summaries leave
// this function: no names, no IDs, no details the student did not mention.
function findPossibleMatches(user, u) {
  const candidates = db.prepare(`SELECT * FROM reports WHERE type = 'found' AND status != 'resolved' AND user_id != ?`).all(user.id);
  const ranked = matching.rank({ ...u.attrs, features: u.attrs.features }, candidates, 3);
  return ranked.map((m) => {
    const said = [];
    if (u.attrs.color && m.colorMatch) said.push(matching.label.color(u.attrs.color).toLowerCase());
    said.push(matching.label.category(m.report.category).toLowerCase());
    const where = u.attrs.area && m.areaMatch ? ` in the ${matching.label.area(m.report.area)} area` : '';
    const when = new Date(m.report.event_date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    return {
      strength: m.score >= matching.RULES.strongThreshold ? 'strong' : 'possible',
      summary: `A ${said.join(' ')} was reported found${where} on ${when}.`,
      agreesOn: [m.categoryMatch && 'type of item', m.colorMatch && u.attrs.color && 'colour', m.areaMatch && u.attrs.area && 'area', ...m.verified.map((f) => `"${f}"`)].filter(Boolean),
    };
  });
}

// ------------------------------------------------------- rule-based brain
function ruleBased(user, messages, state) {
  const userTurns = messages.filter((m) => m.role === 'user').map((m) => clean(m.content));
  const last = userTurns[userTurns.length - 1] || '';
  const u = understand(userTurns);
  const asked = new Set(state.asked || []);
  const lastLower = last.toLowerCase();
  const out = { quickReplies: [], matches: [], draft: null, intent: u.intent, notices: [] };

  if (u.urgent) {
    out.reply = 'If you feel unsafe or someone is hurt, please contact **AUI campus Security** right away — they are available 24/7. I can still help with a lost-item report afterwards.';
    out.notices.push('security');
    return { ...out, state: { asked: [...asked] } };
  }

  if (!u.intent) {
    if (RX.greeting.test(lastLower) || userTurns.length <= 1) {
      out.reply = "Hello! I'm the GoFind assistant. I can help you report something you **lost** or **found**, check for possible matches, and tell you the status of your reports. What happened?";
      out.quickReplies = ['I lost something', 'I found something', 'Check my reports'];
      return { ...out, state: { asked: [...asked] } };
    }
    out.reply = 'Sorry, I didn’t quite get that. Did you **lose** something, **find** something, or do you want to **check a report**?';
    out.quickReplies = ['I lost something', 'I found something', 'Check my reports'];
    return { ...out, state: { asked: [...asked] } };
  }

  if (u.intent === 'status') {
    return { ...out, intent: 'status', ...statusFacts(user, u.codes), state: { asked: [...asked] } };
  }

  // If the user just answered "no / nothing special", remember that question is done.
  const lastAsked = state.lastAsked;
  if (lastAsked && RX.no.test(lastLower)) asked.add(lastAsked);

  const a = u.attrs;
  const ask = (key, reply, quick) => {
    asked.add(key);
    return { ...out, reply, quickReplies: quick, state: { asked: [...asked], lastAsked: key } };
  };
  const areaQuick = ['Library', 'Cafeteria', 'Classroom buildings', 'Residence halls'];

  if (u.intent === 'lost') {
    if (!a.category) return ask('category', "I'm sorry you lost something — let's find it. **What is the item?** For example a phone, keys, a backpack or your ID card.", ['Phone', 'Keys', 'Backpack', 'Student ID card']);
    const what = itemPhrase(a, u.itemName);
    if (!a.area && !asked.has('area')) return ask('area', `Got it — a ${what}. **Where on campus** do you think you lost it?`, [...areaQuick, 'Not sure']);
    if (!a.color && !['id_card', 'keys', 'other'].includes(a.category) && !asked.has('color')) return ask('color', `**What colour** is your ${matching.label.category(a.category).toLowerCase()}?`, ['Black', 'Blue', 'Grey', 'Other colour']);
    if (!a.features.length && !asked.has('features')) return ask('features', 'Is there anything that makes it **easy to recognise**? For example a sticker, a case, a keychain, a name written on it, or a scratch.', ['Nothing special']);
    if (a.daysAgo === undefined && !asked.has('when')) return ask('when', '**When** did you last have it?', ['Today', 'Yesterday', 'This week', 'Last week']);

    // Enough detail: check found reports in the database.
    out.matches = findPossibleMatches(user, u);
    out.draft = makeDraft('lost', u, userTurns);
    const existing = ownReports(user.id).find((r) => r.type === 'lost' && r.status !== 'resolved' && r.category === a.category);
    const parts = [];
    if (out.matches.length) {
      parts.push(`I checked the items reported found and there ${out.matches.length === 1 ? 'is **1 possible match**' : `are **${out.matches.length} possible matches**`}. These are **not confirmed** — a staff member has to check them with you before anything is handed over.`);
    } else {
      parts.push(`I checked the items reported found so far and **nothing matches your ${what} yet**. Items are often handed in a day or two later, so it's worth reporting it now.`);
    }
    if (existing) parts.push(`You already have an open report for this kind of item (**${existing.code}**, status: ${statusLabel(existing.status)}). You can follow it in **My Reports** instead of creating a new one.`);
    else parts.push(`**Next step:** log it as a lost report so staff can look for it. Here is what I'll send: ${draftSummary(out.draft)} **Shall I submit it for you?** You can also open it in the form to change anything or add a photo.`);
    if (a.category === 'bank_card') parts.push('Because it is a bank card, please also **block it with your bank** now — that protects you while we look.');
    if (u.stolen) parts.push('If you think it was **stolen** rather than lost, please also tell campus Security.');
    out.reply = parts.join('\n\n');
    out.quickReplies = existing ? ['Open My Reports', 'Submit a new report anyway'] : ['Yes, submit it', 'Edit in the form first'];
    return { ...out, state: { asked: [...asked] } };
  }

  // found
  if (!a.category) return ask('category', 'Thank you for helping! **What did you find?** For example a phone, keys, a water bottle or a card.', ['Phone', 'Keys', 'Water bottle', 'Student ID card']);
  if (!a.area && !asked.has('area')) return ask('area', `**Where** did you find the ${itemPhrase(a, u.itemName)}?`, [...areaQuick, 'Somewhere else']);
  if (a.daysAgo === undefined && !asked.has('when')) return ask('when', '**When** did you find it?', ['Today', 'Yesterday', 'This week']);
  if (!u.handedIn) {
    const tip = VALUABLES.has(a.category) ? ' Because it looks valuable, the Lost & Found desk (or Security if the desk is closed) is the safest place for it.' : '';
    return ask('handed', `**Where is the item now?**${tip}`, ['I handed it to the Lost & Found desk', 'I still have it', 'I gave it to Security', 'I left it where I found it']);
  }
  out.draft = makeDraft('found', u, userTurns);
  const parts = [`Thank you — that's everything I need. Here is what I'll send: ${draftSummary(out.draft)} **Shall I submit it for you?** You can also open it in the form to add a photo first.`];
  parts.push('After you submit, staff will review it and compare it with lost reports. **Please don’t share the item’s details publicly** — staff will check that whoever claims it is the real owner.');
  out.reply = parts.join('\n\n');
  out.quickReplies = ['Yes, submit it', 'Edit in the form first'];
  return { ...out, state: { asked: [...asked] } };
}

// --------------------------------------------------------- Claude (optional)
// Claude reads the conversation and returns structured fields plus a short,
// friendly reply. The server validates every field and adds the facts itself.
async function claudeAssist(user, messages, state) {
  const categories = matching.vocab.categories.map((c) => c.id);
  const colors = matching.vocab.colors.map((c) => c.id);
  const areas = matching.vocab.areas.map((a) => a.id);
  const system = `You are the GoFind assistant for Al Akhawayn University (AUI) Lost & Found. Use short, friendly, simple English.
Your job: understand whether the user LOST something, FOUND something, or wants the STATUS of their reports, and collect missing details by asking ONE short question at a time (item type, where, colour, distinguishing marks, when).
Strict rules:
- You do NOT have access to the database. Never say an item has been found, never mention matches, report codes, statuses or locations of items. The system adds verified facts after your reply.
- Never invent details. Only repeat what the user said.
- Do not promise the item will be returned.
- Only suggest contacting campus Security for theft, safety concerns, or emergencies.
Return ONLY JSON: {"intent":"lost|found|status|other","category":"<one of ${categories.join(',')}> or null","color":"<one of ${colors.join(',')}> or null","area":"<one of ${areas.join(',')}> or null","features":["short phrases the user gave"],"days_ago":<number or null>,"item_name":"<short name or null>","enough_detail":true|false,"reply":"<your message, max 70 words>","quick_replies":["up to 4 short options"]}`;
  const convo = messages.map((m) => ({ role: m.role, content: clean(m.content, 1000) }));
  if (convo[0]?.role !== 'user') convo.shift();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.ai.timeoutMs);
  let data;
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': config.ai.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: config.ai.model, max_tokens: 600, system, messages: convo }),
    });
    if (!resp.ok) throw new Error(`Anthropic API ${resp.status}`);
    data = await resp.json();
  } finally {
    clearTimeout(timer);
  }
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const pick = (v, list) => (list.includes(v) ? v : null);
  const intent = ['lost', 'found', 'status'].includes(json.intent) ? json.intent : null;

  // Facts are computed by the server, exactly as in rule-based mode.
  const userTurns = messages.filter((m) => m.role === 'user').map((m) => clean(m.content));
  const u = understand(userTurns);
  u.intent = intent || u.intent;
  u.attrs.category = pick(json.category, categories) || u.attrs.category;
  u.attrs.color = pick(json.color, colors) || u.attrs.color;
  u.attrs.area = pick(json.area, areas) || u.attrs.area;
  if (Number.isFinite(json.days_ago)) u.attrs.daysAgo = Math.max(0, Math.min(365, Math.round(json.days_ago)));
  for (const f of Array.isArray(json.features) ? json.features.slice(0, 6) : []) {
    const s = clean(f, 40).toLowerCase().trim();
    // Only keep features the user really said.
    if (s && u.describedText.toLowerCase().includes(s) && !u.attrs.features.includes(s)) u.attrs.features.push(s);
  }
  if (typeof json.item_name === 'string' && u.describedText.toLowerCase().includes(json.item_name.toLowerCase())) u.itemName = clean(json.item_name, 40);
  // Strip anything that looks like a report code the model may have produced.
  let reply = clean(json.reply, 700).replace(/GF-[LF]-\d+/gi, 'your report');
  const quick = (Array.isArray(json.quick_replies) ? json.quick_replies : []).slice(0, 4).map((q) => clean(q, 40));

  const out = { reply, quickReplies: quick, matches: [], draft: null, intent: u.intent, notices: [], state };
  if (u.intent === 'status') return { ...out, ...statusFacts(user, u.codes) };
  if (u.intent === 'lost' && json.enough_detail && u.attrs.category) {
    out.matches = findPossibleMatches(user, u);
    out.draft = makeDraft('lost', u, userTurns);
    out.reply += out.matches.length
      ? `\n\nI checked the items reported found: there ${out.matches.length === 1 ? 'is **1 possible match**' : `are **${out.matches.length} possible matches**`}. They are **not confirmed** — staff must verify them with you first.`
      : '\n\nI checked the items reported found so far and **nothing matches yet**.';
    out.reply += `\n\nHere is what I'll send: ${draftSummary(out.draft)} **Shall I submit it for you?**`;
    out.quickReplies = ['Yes, submit it', 'Edit in the form first'];
  } else if (u.intent === 'found' && json.enough_detail && u.attrs.category) {
    if (!u.handedIn) {
      out.reply = '**Where is the item now?**';
      out.quickReplies = ['I handed it to the Lost & Found desk', 'I still have it', 'I gave it to Security', 'I left it where I found it'];
    } else {
      out.draft = makeDraft('found', u, userTurns);
      out.reply += `\n\nHere is what I'll send: ${draftSummary(out.draft)} **Shall I submit it for you?**`;
      out.quickReplies = ['Yes, submit it', 'Edit in the form first'];
    }
  }
  return out;
}

async function respond(user, body) {
  const raw = Array.isArray(body.messages) ? body.messages.slice(-20) : [];
  const messages = raw
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: clean(m.content, 1000) }));
  if (!messages.length || messages[messages.length - 1].role !== 'user') {
    const e = new Error('Please type a message.');
    e.status = 400;
    throw e;
  }
  const state = body.state && typeof body.state === 'object' ? { asked: Array.isArray(body.state.asked) ? body.state.asked.slice(0, 10).map(String) : [], lastAsked: body.state.lastAsked ? String(body.state.lastAsked) : undefined } : {};

  if (config.ai.apiKey) {
    try {
      const r = await claudeAssist(user, messages, state);
      return { ...r, engine: 'claude' };
    } catch (err) {
      console.warn('[assistant] Claude unavailable, using built-in assistant:', err.message);
      const r = ruleBased(user, messages, state);
      return { ...r, engine: 'built-in', fallback: true };
    }
  }
  return { ...ruleBased(user, messages, state), engine: 'built-in' };
}

module.exports = { respond, understand, ruleBased };
