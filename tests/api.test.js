'use strict';
// End-to-end API tests: run with `npm test`.
// Starts the real server on a temporary database and exercises the student,
// staff and security workflows over HTTP.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 3999;
const BASE = `http://localhost:${PORT}`;
// A fresh random password for each test run, passed to the test server through an environment variable.
const PASSWORD = require('crypto').randomBytes(12).toString('base64url');
let server;
let dataDir;

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body, { form, headers = {} } = {}) {
    const h = { 'X-Requested-With': 'GoFind', ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + url, { method, headers: h, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    let data = null;
    try { data = await res.json(); } catch { /* no body */ }
    return { status: res.status, data };
  }
  login(identifier, password = PASSWORD) { return this.req('POST', '/api/auth/login', { identifier, password }); }
}

const lostReport = (extra = {}) => ({
  type: 'lost', itemName: 'Black backpack', category: 'backpack', color: 'black',
  description: 'Jansport backpack with my notebooks inside', features: 'blue sticker, red keychain',
  area: 'library', locationDetail: '2nd floor', eventDate: new Date().toISOString().slice(0, 10), eventTime: 'Afternoon (12 – 5 pm)', ...extra,
});

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gofind-test-'));
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: 'test', SEED_DEV_ACCOUNTS: 'true', DEV_ACCOUNT_PASSWORD: PASSWORD, ANTHROPIC_API_KEY: '', AUTH_PROVIDER: 'local' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(`${BASE}/api/meta`); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('server did not start');
});
after(() => { server.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const student = new Client();
const student2 = new Client();
const staff = new Client();
let code;
let reportId;

test('login rejects wrong passwords, non-AUI emails and missing CSRF header', async () => {
  const c = new Client();
  let r = await c.login('110001', 'wrong-password');
  assert.equal(r.status, 401);
  assert.match(r.data.error, /incorrect/);
  r = await c.login('someone@gmail.com');
  assert.equal(r.status, 400);
  const raw = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: '110001', password: PASSWORD }) });
  assert.equal(raw.status, 403, 'requests without X-Requested-With are blocked');
});

test('role comes from the directory, not from the request', async () => {
  const r = await student.req('POST', '/api/auth/login', { identifier: 'test.student@aui.ma', password: PASSWORD, role: 'staff' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.role, 'student');
  assert.equal((await student2.login('110002')).data.user.role, 'student');
  assert.equal((await staff.login('900001')).data.user.role, 'staff');
});

test('student submits a lost report and receives a unique code', async () => {
  const r = await student.req('POST', '/api/reports', { ...lostReport(), clientKey: 'abc-1' });
  assert.equal(r.status, 201);
  code = r.data.report.code;
  reportId = r.data.report.id;
  assert.match(code, /^GF-L-\d+$/);
  assert.equal(r.data.report.status, 'submitted');
});

test('duplicate submissions do not create a second report', async () => {
  const again = await student.req('POST', '/api/reports', { ...lostReport(), clientKey: 'abc-1' });
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(again.data.report.code, code);
  const sameItem = await student.req('POST', '/api/reports', { ...lostReport(), clientKey: 'other-key' });
  assert.equal(sameItem.data.duplicate, true);
  const mine = await student.req('GET', '/api/reports/mine');
  assert.equal(mine.data.reports.length, 1);
});

test('input validation returns a clear message and the field name', async () => {
  const r = await student.req('POST', '/api/reports', lostReport({ description: 'short' }));
  assert.equal(r.status, 400);
  assert.equal(r.data.field, 'description');
  const f = await student.req('POST', '/api/reports', lostReport({ eventDate: '2099-01-01' }));
  assert.equal(f.data.field, 'eventDate');
});

test('report is in My Reports and survives logout / login', async () => {
  await student.req('POST', '/api/auth/logout');
  assert.equal((await student.req('GET', '/api/reports/mine')).status, 401);
  await student.login('110001');
  const mine = await student.req('GET', '/api/reports/mine');
  assert.equal(mine.data.reports[0].code, code);
});

test('students cannot use any staff endpoint', async () => {
  for (const [m, u] of [['GET', '/api/staff/stats'], ['GET', '/api/staff/reports'], ['GET', `/api/staff/reports/by-code/${code}`], ['GET', `/api/staff/reports/${reportId}`], ['POST', `/api/staff/reports/${reportId}/update`]]) {
    const r = await student.req(m, u, m === 'POST' ? { status: 'resolved' } : undefined);
    assert.equal(r.status, 403, `${m} ${u}`);
  }
});

test("students cannot see other students' reports", async () => {
  const r = await student2.req('GET', `/api/reports/mine/${code}`);
  assert.equal(r.status, 404);
  assert.equal((await student2.req('GET', '/api/reports/mine')).data.reports.length, 0);
});

test('new report appears on the staff desk automatically and is flagged new', async () => {
  const stats = await staff.req('GET', '/api/staff/stats');
  assert.equal(stats.data.unseen, 1);
  const list = await staff.req('GET', '/api/staff/reports');
  const row = list.data.reports.find((x) => x.code === code);
  assert.ok(row);
  assert.equal(row.isNew, true);
  assert.equal(row.reporter.auiId, '110001');
});

test('staff search by code: found and not found', async () => {
  const ok = await staff.req('GET', `/api/staff/reports/by-code/${code.toLowerCase()}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.report.code, code);
  const miss = await staff.req('GET', '/api/staff/reports/by-code/GF-L-999999');
  assert.equal(miss.status, 404);
  assert.match(miss.data.error, /No report found/);
});

test('opening a report marks it as read', async () => {
  const r = await staff.req('GET', `/api/staff/reports/${reportId}`);
  assert.equal(r.data.report.isNew, false);
  assert.equal((await staff.req('GET', '/api/staff/stats')).data.unseen, 0);
});

test('staff status change reaches the student with feedback; internal notes stay private', async () => {
  const r = await staff.req('POST', `/api/staff/reports/${reportId}/update`, { status: 'under_review', note: 'We are checking the items handed in today.', internalNote: 'Check shelf B' });
  assert.equal(r.status, 200);
  const mine = (await student.req('GET', `/api/reports/mine/${code}`)).data.report;
  assert.equal(mine.status, 'under_review');
  assert.equal(mine.staffFeedback.note, 'We are checking the items handed in today.');
  assert.ok(!JSON.stringify(mine).includes('Check shelf B'), 'internal note must not leak');
  assert.deepEqual(mine.timeline.map((t) => t.status).filter(Boolean), ['submitted', 'under_review']);
  const n = await student.req('GET', '/api/notifications');
  assert.equal(n.data.unread, 1);
  assert.match(n.data.notifications[0].message, /Under Review/);
});

test('found report, match suggestion and linking', async () => {
  const f = await student2.req('POST', '/api/reports', {
    type: 'found', itemName: 'Black backpack', category: 'backpack', color: 'black', description: 'Black backpack found under a table',
    features: 'blue sticker on the front', area: 'library', locationDetail: 'Reading room', eventDate: new Date().toISOString().slice(0, 10), handedIn: 'desk',
  });
  assert.equal(f.status, 201);
  assert.match(f.data.report.code, /^GF-F-/);
  const s = await staff.req('GET', `/api/staff/reports/${reportId}/suggestions`);
  assert.equal(s.data.suggestions[0].report.code, f.data.report.code);
  const link = await staff.req('POST', `/api/staff/reports/${reportId}/update`, { status: 'possible_match', matchCode: f.data.report.code });
  assert.equal(link.data.report.matchedCode, f.data.report.code);
  // The student never sees the finder's identity.
  const mine = (await student.req('GET', `/api/reports/mine/${code}`)).data.report;
  assert.ok(!JSON.stringify(mine).includes('Youssef'));
});

test('assistant asks follow-up questions, then finds only real possible matches', async () => {
  const msgs = [{ role: 'user', content: 'I lost my black backpack' }];
  let r = await student.req('POST', '/api/assistant', { messages: msgs });
  assert.equal(r.status, 200);
  assert.equal(r.data.intent, 'lost');
  assert.match(r.data.reply, /where/i);
  let state = r.data.state;
  const say = async (text) => {
    msgs.push({ role: 'assistant', content: r.data.reply }, { role: 'user', content: text });
    r = await student.req('POST', '/api/assistant', { messages: msgs, state });
    state = r.data.state;
  };
  await say('In the library');
  await say('It has a blue sticker');
  await say('yesterday');
  assert.ok(r.data.matches.length >= 1, 'should report the found backpack as a possible match');
  assert.match(r.data.reply, /not confirmed/);
  assert.ok(!JSON.stringify(r.data).includes('Youssef'), 'never reveals who found it');
  assert.equal(r.data.draft.category, 'backpack');

  const none = await student.req('POST', '/api/assistant', { messages: [{ role: 'user', content: 'I lost my purple umbrella in the gym yesterday, it has a wooden handle' }], state: { asked: ['features', 'color', 'when'] } });
  assert.equal(none.data.matches.length, 0, 'no invented matches');
});

test('assistant builds a complete report from chat that the server accepts (lost and found)', async () => {
  const chat = async (client, lines) => {
    const msgs = []; let state = {}; let r;
    for (const line of lines) {
      msgs.push({ role: 'user', content: line });
      r = await client.req('POST', '/api/assistant', { messages: msgs, state });
      assert.equal(r.status, 200);
      msgs.push({ role: 'assistant', content: r.data.reply });
      state = r.data.state;
    }
    return r.data;
  };
  const lost = await chat(student, ['I lost something', 'it is an iphone 14 pro max Black i think i lost in the lab of building 11', 'It has a scratch on the screen', 'Yesterday']);
  assert.ok(lost.draft, 'draft ready');
  assert.equal(lost.draft.itemName, 'Black iPhone 14 Pro Max');
  assert.equal(lost.draft.locationDetail, 'Lab of building 11');
  assert.deepEqual(lost.quickReplies, ['Yes, submit it', 'Edit in the form first']);
  const sub = await student.req('POST', '/api/reports', { ...lost.draft, clientKey: 'chat-1' });
  assert.equal(sub.status, 201, JSON.stringify(sub.data));
  assert.match(sub.data.report.code, /^GF-L-/);
  const desk = await staff.req('GET', `/api/staff/reports/by-code/${sub.data.report.code}`);
  assert.equal(desk.data.report.itemName, 'Black iPhone 14 Pro Max');

  const found = await chat(student2, ['I found airpods pro in the cafeteria near the window', 'This morning']);
  assert.match(found.reply, /Where is the item now/);
  const found2 = await chat(student2, ['I found airpods pro in the cafeteria near the window', 'This morning', 'I handed it to the Lost & Found desk']);
  assert.equal(found2.draft.handedIn, 'desk');
  const fsub = await student2.req('POST', '/api/reports', { ...found2.draft, clientKey: 'chat-2' });
  assert.equal(fsub.status, 201, JSON.stringify(fsub.data));
  assert.match(fsub.data.report.code, /^GF-F-/);
});

test('assistant only reports statuses from the user\'s own reports', async () => {
  const r = await student2.req('POST', '/api/assistant', { messages: [{ role: 'user', content: `What is the status of ${code}?` }] });
  assert.match(r.data.reply, /only show reports that belong to your own account/);
  const own = await student.req('POST', '/api/assistant', { messages: [{ role: 'user', content: `status of ${code}` }] });
  assert.match(own.data.reply, /Possible Match Found/);
});

test('theme preference is saved per account', async () => {
  assert.equal((await student.req('PUT', '/api/me/theme', { theme: 'dark' })).status, 200);
  await student.req('POST', '/api/auth/logout');
  const r = await student.login('110001');
  assert.equal(r.data.user.theme, 'dark');
  assert.equal((await staff.req('GET', '/api/auth/me')).data.user.theme, 'light', 'other users keep their own theme');
});

test('photos: images only, visible to owner and staff only', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const fd = new FormData();
  Object.entries(lostReport({ itemName: 'Blue bottle', category: 'bottle', color: 'blue', description: 'Blue metal water bottle' })).forEach(([k, v]) => fd.append(k, v));
  fd.append('image', new Blob([png], { type: 'image/png' }), 'b.png');
  const r = await student.req('POST', '/api/reports', undefined, { form: fd });
  assert.equal(r.status, 201);
  assert.equal(r.data.report.hasImage, true);
  const id = r.data.report.id;
  assert.equal((await fetch(`${BASE}/api/reports/${id}/image`, { headers: { Cookie: student.cookie } })).status, 200);
  assert.equal((await fetch(`${BASE}/api/reports/${id}/image`, { headers: { Cookie: staff.cookie } })).status, 200);
  assert.equal((await fetch(`${BASE}/api/reports/${id}/image`, { headers: { Cookie: student2.cookie } })).status, 403);

  const bad = new FormData();
  Object.entries(lostReport({ itemName: 'Keys', category: 'keys', description: 'Three keys on a ring' })).forEach(([k, v]) => bad.append(k, v));
  bad.append('image', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'x.png');
  const b = await student.req('POST', '/api/reports', undefined, { form: bad });
  assert.equal(b.status, 400);
  assert.equal(b.data.field, 'image');
});
