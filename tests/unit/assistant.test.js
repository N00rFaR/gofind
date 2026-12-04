// Unit tests for how the assistant reads a conversation (the deterministic part).
// Whether its decisions are good overall is checked by the evals in tests/api.test.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { understand } from '../../server/assistant.js';

test('understand recognises a lost item', () => {
  assert.equal(understand(['I lost my wallet']).intent, 'lost');
});

test('understand recognises a found item', () => {
  assert.equal(understand(['I found a phone near the gym']).intent, 'found');
});

test('understand recognises a question about report status', () => {
  const u = understand(['What is the status of GF-L-1001?']);
  assert.equal(u.intent, 'status');
  assert.deepEqual(u.codes, ['GF-L-1001']);
});

test('"Lost & Found desk" is a place, not someone reporting a lost item', () => {
  // Regression test: the word "Lost" here used to switch the intent to "lost".
  const u = understand(['I found airpods in the cafeteria', 'I handed it to the Lost & Found desk']);
  assert.equal(u.intent, 'found');
  assert.equal(u.handedIn, 'desk');
});

test('understand picks out the brand and model, and the exact spot', () => {
  const u = understand(['it is an iphone 14 pro max Black i think i lost in the lab of building 11']);
  assert.equal(u.model, 'iPhone 14 Pro Max');
  assert.equal(u.spot, 'Lab of building 11');
  assert.equal(u.attrs.color, 'black');
});

test('later answers add to earlier ones instead of replacing them', () => {
  const u = understand(['I lost my backpack', 'Library', 'It has a red keychain']);
  assert.equal(u.attrs.category, 'backpack');
  assert.equal(u.attrs.area, 'library');
  assert.ok(u.attrs.features.some((f) => f.includes('keychain')));
});
