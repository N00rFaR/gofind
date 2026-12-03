'use strict';
// Unit tests for input checks: report forms, sign-in identifiers and statuses.
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
// These modules open the database when loaded, so point them at a throwaway folder.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gofind-unit-'));
process.env.SEED_DEV_ACCOUNTS = 'false';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateReport } = require('../../server/reports');
const { parseIdentifier } = require('../../server/auth');
const { statusLabel, statusExplanation, STATUS_IDS } = require('../../server/statuses');

const today = new Date().toISOString().slice(0, 10);
const goodLost = {
  type: 'lost', itemName: 'Black backpack', category: 'backpack', color: 'black',
  description: 'Black backpack with two notebooks inside', area: 'library', eventDate: today,
};

// ---- validateReport: the checks behind "I lost / I found something"
test('validateReport accepts a complete lost report', () => {
  const v = validateReport(goodLost);
  assert.equal(v.type, 'lost');
  assert.equal(v.itemName, 'Black backpack');
});

test('validateReport rejects a description shorter than 10 characters', () => {
  assert.throws(() => validateReport({ ...goodLost, description: 'bag' }), (e) => e.field === 'description');
});

test('validateReport accepts a description of exactly 10 characters (edge)', () => {
  assert.equal(validateReport({ ...goodLost, description: '1234567890' }).description, '1234567890');
});

test('validateReport rejects a date in the future', () => {
  assert.throws(() => validateReport({ ...goodLost, eventDate: '2099-01-01' }), (e) => e.field === 'eventDate');
});

test('validateReport rejects an unknown category', () => {
  assert.throws(() => validateReport({ ...goodLost, category: 'spaceship' }), (e) => e.field === 'category');
});

test('validateReport requires "where is it now" for a found report', () => {
  const found = { ...goodLost, type: 'found', locationDetail: 'Reading room' };
  assert.throws(() => validateReport(found), (e) => e.field === 'handedIn');
  assert.equal(validateReport({ ...found, handedIn: 'desk' }).handedIn, 'desk');
});

test('validateReport rejects a badly formatted phone number', () => {
  assert.throws(() => validateReport({ ...goodLost, contactPhone: 'call me' }), (e) => e.field === 'contactPhone');
});

// ---- parseIdentifier: sign in with an AUI ID or an AUI email
test('parseIdentifier accepts an AUI ID', () => {
  assert.deepEqual(parseIdentifier('110001'), { kind: 'id', id: '110001', email: '' });
});

test('parseIdentifier accepts an AUI email, whatever the capital letters', () => {
  const r = parseIdentifier('Test.Student@AUI.ma');
  assert.equal(r.kind, 'email');
  assert.equal(r.email, 'test.student@aui.ma');
});

test('parseIdentifier rejects an email outside the AUI domain', () => {
  assert.throws(() => parseIdentifier('someone@gmail.com'), (e) => e.code === 'bad_domain');
});

test('parseIdentifier rejects an empty identifier', () => {
  assert.throws(() => parseIdentifier('   '), (e) => e.code === 'missing_identifier');
});

// ---- statuses: one list shared by the student tracker and the staff desk
test('there are exactly five statuses, in tracking order', () => {
  assert.deepEqual(STATUS_IDS, ['submitted', 'under_review', 'possible_match', 'ready_for_collection', 'resolved']);
});

test('statusLabel and statusExplanation give the student-facing wording', () => {
  assert.equal(statusLabel('possible_match'), 'Possible Match Found');
  assert.match(statusExplanation('possible_match', 'lost'), /not confirmed/);
});
