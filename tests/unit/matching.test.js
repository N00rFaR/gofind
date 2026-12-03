'use strict';
// Unit tests for the text-understanding and match-scoring functions.
// Each test calls one function with fixed inputs and checks the result.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseText, score, reportAttributes, RULES } = require('../../server/matching');

test('parseText finds the category, colour and area in a description', () => {
  const r = parseText('I lost my black backpack in the library');
  assert.equal(r.category, 'backpack');
  assert.equal(r.color, 'black');
  assert.equal(r.area, 'library');
});

test('parseText does not treat the colour of a detail as the item colour', () => {
  // Regression test: "a blue sticker" used to make the item blue.
  const r = parseText('It has a blue sticker');
  assert.equal(r.color, null);
  assert.ok(r.features.some((f) => f.includes('sticker')));
});

test('parseText reads "yesterday" as one day ago', () => {
  assert.equal(parseText('I lost it yesterday').daysAgo, 1);
  assert.equal(parseText('I lost it today').daysAgo, 0);
});

test('parseText returns nothing for an empty description', () => {
  const r = parseText('');
  assert.equal(r.category, null);
  assert.equal(r.color, null);
  assert.equal(r.area, null);
  assert.deepEqual(r.features, []);
});

const today = new Date().toISOString().slice(0, 10);
const foundBackpack = reportAttributes({
  item_name: 'Black backpack', category: 'backpack', color: 'black', area: 'library',
  description: 'Black backpack found under a table', features: 'blue sticker on the front', event_date: today,
});

test('score rates a matching description as a strong possible match', () => {
  const lost = { category: 'backpack', color: 'black', area: 'library', features: ['blue sticker'] };
  const s = score(lost, foundBackpack);
  assert.ok(s.score >= RULES.strongThreshold, `expected >= ${RULES.strongThreshold}, got ${s.score}`);
  assert.deepEqual(s.verified, ['blue sticker']);
});

test('score never rates a different kind of item as a match', () => {
  const lost = { category: 'phone', color: 'black', area: 'library', features: [] };
  assert.ok(score(lost, foundBackpack).score <= 0.3);
});

test('score caps a match with no shared details below the strong threshold', () => {
  // Same type and colour but no shared detail: it must not look "strong".
  const lost = { category: 'backpack', color: 'black', area: null, features: [] };
  assert.ok(score(lost, foundBackpack).score < RULES.strongThreshold);
});

test('score never goes above the ceiling, so nothing looks certain', () => {
  const lost = { category: 'backpack', color: 'black', area: 'library', features: ['blue sticker', 'front'] };
  assert.ok(score(lost, foundBackpack).score <= RULES.ceiling);
});
