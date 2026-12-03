'use strict';
// Text understanding and match scoring, ported from GoFind's original
// on-device engine (same vocabulary, weights and evidence rules).
const vocab = require('./vocab.json');

const W = { category: 0.38, color: 0.18, features: 0.32, area: 0.08, recency: 0.04 };
const RULES = { possibleThreshold: 0.5, strongThreshold: 0.75, minVerified: 1, evidenceCap: 0.62, ceiling: 0.95 };

const catById = Object.fromEntries(vocab.categories.map((c) => [c.id, c]));
const colorById = Object.fromEntries(vocab.colors.map((c) => [c.id, c]));
const areaById = Object.fromEntries(vocab.areas.map((a) => [a.id, a]));
areaById.other = { id: 'other', label: 'Somewhere else on campus', words: [] };

const STOP = new Set(['a', 'an', 'the', 'and', 'with', 'my', 'its', 'it', 'is', 'was', 'i', 'of', 'on', 'in', 'at', 'to', 'for', 'some', 'very', 'has', 'have', 'had', 'that', 'this', 'there', 'lost', 'found', 'near', 'somewhere', 'think', 'maybe', 'left', 'item', 'thing', 'please', 'help', 'me', 'from', 'by', 'or', 'one', 'small', 'big', 'little', 'new', 'old']);

function normalize(text) {
  return ` ${String(text || '').toLowerCase()} `
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9\-' ]+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/'s\b/g, '')
    .replace(/\s+/g, ' ');
}

function phraseIn(norm, phrase) {
  return norm.includes(` ${phrase} `) || norm.includes(` ${phrase}s `) || norm.includes(` ${phrase}es `);
}

// Longest phrase wins, so "laptop bag" beats "laptop".
const catPhrases = vocab.categories.flatMap((c) => c.words.map((w) => ({ id: c.id, w }))).sort((a, b) => b.w.length - a.w.length);
const colorPhrases = vocab.colors.flatMap((c) => c.words.map((w) => ({ id: c.id, w }))).sort((a, b) => b.w.length - a.w.length);
const areaPhrases = vocab.areas.flatMap((a) => a.words.map((w) => ({ id: a.id, w }))).sort((a, b) => b.w.length - a.w.length);
const featureWords = new Set([...vocab.featureWords, ...vocab.materials, ...vocab.brands]);

function detectCategory(norm) {
  for (const p of catPhrases) if (phraseIn(norm, p.w)) return p.id;
  return null;
}
// A colour that describes a detail ("a blue sticker", "red keychain") is not
// the item's colour — skip it, as the original GoFind engine did.
function detectColor(norm) {
  const words = norm.trim().split(' ');
  const isFeature = (w) => w && (featureWords.has(w) || featureWords.has(w.replace(/(es|s)$/, '')));
  for (const p of colorPhrases) {
    const pw = p.w.split(' ');
    for (let i = 0; i + pw.length <= words.length; i++) {
      if (pw.every((w, k) => words[i + k] === w)) {
        const next = words[i + pw.length];
        const after = ['and', 'with'].includes(next) ? null : next;
        if (isFeature(after)) continue;
        return p.id;
      }
    }
  }
  return null;
}
function detectArea(norm) {
  for (const p of areaPhrases) if (phraseIn(norm, p.w)) return p.id;
  return null;
}
function detectDaysAgo(norm) {
  const m = norm.match(/ (\d+|two|three|four|five|six) days ago /);
  if (m) return { two: 2, three: 3, four: 4, five: 5, six: 6 }[m[1]] ?? Number(m[1]);
  if (/ (today|this morning|this afternoon|an hour ago|tonight) /.test(norm)) return 0;
  if (/ (yesterday|last night) /.test(norm)) return 1;
  if (/ this week /.test(norm)) return 5;
  if (/ last week /.test(norm)) return 10;
  return undefined;
}

// Distinguishing details: known feature/material/brand words plus the word
// before them ("blue sticker", "cracked screen").
function detectFeatures(norm) {
  const words = norm.trim().split(' ').filter(Boolean);
  const out = new Set();
  words.forEach((w, i) => {
    const base = w.replace(/(es|s)$/, '');
    if (featureWords.has(w) || featureWords.has(base)) {
      const prev = words[i - 1];
      const phrase = prev && !STOP.has(prev) && !featureWords.has(prev) ? `${prev} ${featureWords.has(w) ? w : base}` : (featureWords.has(w) ? w : base);
      out.add(phrase);
    }
  });
  for (const b of vocab.brands) if (phraseIn(norm, b)) out.add(b);
  return [...out];
}

function parseText(text) {
  const norm = normalize(text);
  const category = detectCategory(norm);
  return {
    category,
    group: category ? catById[category].group : null,
    color: detectColor(norm),
    area: detectArea(norm),
    features: detectFeatures(norm),
    daysAgo: detectDaysAgo(norm),
  };
}

function reportAttributes(r) {
  const text = [r.item_name, r.description, r.features, r.location_detail].filter(Boolean).join(' . ');
  const parsed = parseText(text);
  return {
    category: r.category || parsed.category,
    color: r.color || parsed.color,
    area: r.area,
    features: parsed.features,
    text: normalize(text),
    date: r.event_date,
  };
}

// Score how well a description (a) fits a report (b). Returns 0..0.95.
function score(a, b, nowMs = Date.now()) {
  let catScore;
  if (!a.category) catScore = 0.35;
  else if (a.category === b.category) catScore = 1;
  else if (catById[a.category] && catById[b.category] && catById[a.category].group === catById[b.category].group && catById[a.category].group !== 'other') catScore = 0.25;
  else catScore = 0;

  let colorScore;
  if (!a.color || !b.color) colorScore = 0.5;
  else if (a.color === b.color) colorScore = 1;
  else if ((colorById[a.color]?.similar || []).includes(b.color)) colorScore = 0.55;
  else colorScore = 0;

  // A described feature counts as verified only if the other report mentions it.
  const verified = (a.features || []).filter((f) => {
    const words = f.split(' ');
    return words.every((w) => b.text.includes(` ${w}`));
  });
  const featScore = verified.length >= 3 ? 1 : verified.length === 2 ? 0.75 : verified.length === 1 ? 0.45 : (a.features || []).length ? 0 : 0.3;
  const areaScore = a.area ? (a.area === b.area ? 1 : 0.3) : 0.5;
  const ageDays = Math.max(0, (nowMs - Date.parse(b.date || nowMs)) / 864e5);
  const recency = Math.max(0, 1 - ageDays / 14);

  let v = W.category * catScore + W.color * colorScore + W.features * featScore + W.area * areaScore + W.recency * recency;
  if (catScore === 0) v = Math.min(v, 0.3);
  if (colorScore === 0) v = Math.min(v, 0.4);
  const areaMatch = !!a.area && a.area === b.area;
  // Not enough concrete evidence → cap below the "strong" threshold.
  if (!(verified.length >= RULES.minVerified && verified.length + (areaMatch ? 1 : 0) >= 2)) v = Math.min(v, RULES.evidenceCap);
  v = Math.max(0, Math.min(RULES.ceiling, v));
  return { score: Math.round(v * 100) / 100, verified, categoryMatch: catScore === 1, colorMatch: colorScore === 1, areaMatch };
}

// Rank candidate reports against a description. Only returns candidates at or
// above the "possible" threshold — weak guesses are never shown.
function rank(attrs, candidates, limit = 5) {
  return candidates
    .map((r) => ({ report: r, ...score(attrs, reportAttributes(r)) }))
    .filter((m) => m.score >= RULES.possibleThreshold && m.categoryMatch !== false && (attrs.category ? m.categoryMatch : true))
    .sort((x, y) => y.score - x.score)
    .slice(0, limit);
}

const label = {
  category: (id) => catById[id]?.label || 'Item',
  color: (id) => colorById[id]?.label || '',
  area: (id) => areaById[id]?.label || 'Campus',
};

module.exports = { parseText, reportAttributes, score, rank, label, vocab, catById, colorById, areaById, RULES, normalize };
