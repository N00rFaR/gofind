// Reports: creation, student tracking, staff management.
import express from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { getStore } from '@netlify/blobs';
import config from './config.js';
import { query, one, transaction, now, nextReportCode, audit } from './db.js';
import { requireAuth, requireStaff } from './auth.js';
import { STATUS_IDS, statusLabel, statusExplanation } from './statuses.js';
import * as events from './events.js';
import * as matching from './matching.js';

export const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ------------------------------------------------------------------ helpers
export class InputError extends Error {
  constructor(message, field) {
    super(message);
    this.status = 400;
    this.field = field;
  }
}

const str = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
// Route ids are numbers; anything else simply matches nothing.
const idParam = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : -1);
const iso = (v) => (v instanceof Date ? v.toISOString() : v);

export const HANDED_IN = {
  with_me: 'I still have it',
  desk: 'Handed to the Lost & Found desk',
  security: 'Handed to campus Security',
  left: 'Left where I found it',
};

export function validateReport(body) {
  const type = str(body.type);
  if (!['lost', 'found'].includes(type)) throw new InputError('Please choose whether you lost or found the item.', 'type');
  const itemName = str(body.itemName);
  if (itemName.length < 2) throw new InputError('Please give the item a short name, for example "Black backpack".', 'itemName');
  if (itemName.length > 80) throw new InputError('Please keep the item name under 80 characters.', 'itemName');
  const category = str(body.category);
  if (!matching.catById[category]) throw new InputError('Please choose a category.', 'category');
  const color = str(body.color) || null;
  if (color && !matching.colorById[color]) throw new InputError('Please choose a colour from the list.', 'color');
  const description = str(body.description);
  if (description.length < 10) throw new InputError('Please describe the item in a little more detail (at least 10 characters).', 'description');
  if (description.length > 1500) throw new InputError('Please keep the description under 1,500 characters.', 'description');
  const features = str(body.features);
  if (features.length > 600) throw new InputError('Please keep distinguishing details under 600 characters.', 'features');
  const area = str(body.area);
  if (!matching.areaById[area]) throw new InputError('Please choose where on campus.', 'area');
  const locationDetail = str(body.locationDetail);
  if (locationDetail.length > 160) throw new InputError('Please keep the exact location under 160 characters.', 'locationDetail');
  if (type === 'found' && locationDetail.length < 2) throw new InputError('Please tell us exactly where you found it.', 'locationDetail');
  const eventDate = str(body.eventDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || isNaN(Date.parse(eventDate))) throw new InputError('Please choose a date.', 'eventDate');
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 864e5).toISOString().slice(0, 10);
  if (eventDate > tomorrow) throw new InputError('The date cannot be in the future.', 'eventDate');
  const yearAgo = new Date(today.getTime() - 366 * 864e5).toISOString().slice(0, 10);
  if (eventDate < yearAgo) throw new InputError('The date must be within the last 12 months.', 'eventDate');
  const eventTime = str(body.eventTime);
  if (eventTime.length > 40) throw new InputError('Please keep the time short, for example "around 2 pm".', 'eventTime');
  let handedIn = null;
  if (type === 'found') {
    handedIn = str(body.handedIn);
    if (!HANDED_IN[handedIn]) throw new InputError('Please tell us where the item is now.', 'handedIn');
  }
  const contactPhone = str(body.contactPhone);
  if (contactPhone && !/^[+0-9 ()-]{6,20}$/.test(contactPhone)) throw new InputError('Please enter a valid phone number, or leave it empty.', 'contactPhone');
  const clientKey = str(body.clientKey).slice(0, 64) || null;
  return { type, itemName, category, color, description, features: features || null, area, locationDetail: locationDetail || null, eventDate, eventTime: eventTime || null, handedIn, contactPhone: contactPhone || null, clientKey };
}

// ------------------------------------------------------------------ uploads
// Photos are kept in Netlify Blobs; the report row stores only the key.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.uploads.maxBytes, files: 1, fields: 30 },
});

let photoStore = null;
const photos = () => (photoStore ??= getStore('report-photos'));

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}
async function saveImage(file) {
  if (!file) return null;
  const ext = sniffImage(file.buffer);
  if (!ext) throw new InputError('The photo must be a JPG, PNG or WebP image.', 'image');
  const key = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  await photos().set(key, new Blob([file.buffer], { type: MIME[ext] }), { metadata: { contentType: MIME[ext] } });
  return key;
}

// ------------------------------------------------------------ serialization
const REPORT_WITH_PEOPLE = `SELECT r.*, u.name AS reporter_name, u.aui_id AS reporter_aui_id, u.email AS reporter_email, u.role AS reporter_role,
  m.code AS matched_code FROM reports r JOIN users u ON u.id = r.user_id LEFT JOIN reports m ON m.id = r.matched_report_id`;

const getReportById = (id) => one(`${REPORT_WITH_PEOPLE} WHERE r.id = $1`, [id]);
const getReportByCode = (code) => one('SELECT id FROM reports WHERE code = upper($1)', [code]);
const getUpdates = (reportId) => query(
  `SELECT ru.*, u.name AS actor_name, u.role AS actor_role
   FROM report_updates ru LEFT JOIN users u ON u.id = ru.actor_id WHERE ru.report_id = $1 ORDER BY ru.id ASC`,
  [reportId]
);

function baseFields(r) {
  return {
    id: r.id,
    code: r.code,
    type: r.type,
    itemName: r.item_name,
    category: r.category,
    categoryLabel: matching.label.category(r.category),
    color: r.color,
    colorLabel: r.color ? matching.label.color(r.color) : null,
    description: r.description,
    features: r.features,
    area: r.area,
    areaLabel: matching.label.area(r.area),
    locationDetail: r.location_detail,
    eventDate: r.event_date,
    eventTime: r.event_time,
    handedIn: r.handed_in,
    handedInLabel: r.handed_in ? HANDED_IN[r.handed_in] : null,
    contactPhone: r.contact_phone,
    hasImage: !!r.image_key,
    status: r.status,
    statusLabel: statusLabel(r.status),
    statusExplanation: statusExplanation(r.status, r.type),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

// What the reporter (student) sees: their own report, the status history and
// notes staff chose to share with them. Never internal staff notes, never
// details of the other person's report.
export async function forOwner(r) {
  const updates = (await getUpdates(r.id)).filter((u) => u.visibility === 'reporter');
  const timeline = updates.map((u) => ({
    status: u.status,
    statusLabel: u.status ? statusLabel(u.status) : null,
    note: u.note,
    by: u.actor_role === 'staff' ? 'Lost & Found staff' : 'You',
    at: iso(u.created_at),
  }));
  const feedback = [...updates].reverse().find((u) => u.note && u.actor_role === 'staff');
  const latest = timeline[timeline.length - 1];
  return {
    ...baseFields(r),
    timeline,
    latestUpdate: latest ? { text: latest.note || `Status changed to ${latest.statusLabel}`, at: latest.at } : null,
    staffFeedback: feedback ? { note: feedback.note, at: iso(feedback.created_at) } : null,
  };
}

async function forStaff(r, { withTimeline = false } = {}) {
  const out = {
    ...baseFields(r),
    isNew: !r.staff_seen_at,
    reporter: { name: r.reporter_name, auiId: r.reporter_aui_id, email: r.reporter_email, role: r.reporter_role },
    matchedCode: r.matched_code || null,
  };
  if (withTimeline) {
    out.timeline = (await getUpdates(r.id)).map((u) => ({
      status: u.status, statusLabel: u.status ? statusLabel(u.status) : null, note: u.note,
      visibility: u.visibility, by: u.actor_name || 'System', at: iso(u.created_at),
    }));
  }
  return out;
}

async function notify(userId, reportId, message) {
  const row = await one('INSERT INTO notifications (user_id, report_id, message) VALUES ($1, $2, $3) RETURNING id', [userId, reportId, message]);
  events.publishToUser(userId, 'notification', { id: row.id, message, reportId, at: now() });
}

async function publishChange(event, reportId) {
  const r = await getReportById(reportId);
  if (!r) return;
  events.publishReportEvent(event, { staff: await forStaff(r), owner: await forOwner(r) }, r.user_id);
}

// ------------------------------------------------------- creating reports
async function createReport(data) {
  return transaction(async (q) => {
    // One report creation at a time per student, so the duplicate checks below
    // cannot race with a double-click.
    await q('SELECT pg_advisory_xact_lock($1)', [data.userId]);
    // Idempotency: the same form submitted twice returns the first report.
    if (data.clientKey) {
      const [existing] = await q('SELECT * FROM reports WHERE user_id = $1 AND client_key = $2', [data.userId, data.clientKey]);
      if (existing) return { report: existing, duplicate: true };
    }
    // Same item reported by the same person in the last 10 minutes = duplicate.
    const [recent] = await q(
      `SELECT * FROM reports WHERE user_id = $1 AND type = $2 AND lower(item_name) = lower($3) AND event_date = $4
       AND created_at > now() - interval '10 minutes' ORDER BY id DESC LIMIT 1`,
      [data.userId, data.type, data.itemName, data.eventDate]
    );
    if (recent) return { report: recent, duplicate: true };
    const code = await nextReportCode(data.type, q);
    const [report] = await q(
      `INSERT INTO reports
        (code, type, user_id, item_name, category, color, description, features, area, location_detail, event_date, event_time, handed_in, contact_phone, image_key, client_key, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'submitted') RETURNING *`,
      [code, data.type, data.userId, data.itemName, data.category, data.color, data.description, data.features, data.area, data.locationDetail,
        data.eventDate, data.eventTime, data.handedIn, data.contactPhone, data.imageKey, data.clientKey]
    );
    await q("INSERT INTO report_updates (report_id, status, note, visibility, actor_id) VALUES ($1, 'submitted', NULL, 'reporter', $2)", [report.id, data.userId]);
    return { report, duplicate: false };
  });
}

router.post('/reports', requireAuth, (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `The photo is too large. Maximum size is ${config.uploads.maxBytes / 1048576} MB.` : 'The upload could not be read. Please try again.';
      return res.status(400).json({ error: msg, field: 'image' });
    }
    next();
  });
}, wrap(async (req, res) => {
  const data = validateReport(req.body || {});
  const imageKey = await saveImage(req.file);
  let result;
  try {
    result = await createReport({ ...data, imageKey, userId: req.user.id });
  } catch (err) {
    if (imageKey) await photos().delete(imageKey).catch(() => {});
    throw err;
  }
  if (result.duplicate && imageKey) await photos().delete(imageKey).catch(() => {});
  if (!result.duplicate) {
    await audit(req.user.id, 'report_created', { code: result.report.code });
    await publishChange('report.created', result.report.id);
  }
  res.status(result.duplicate ? 200 : 201).json({ report: await forOwner(result.report), duplicate: result.duplicate });
}));

// ------------------------------------------------------- student tracking
router.get('/reports/mine', requireAuth, wrap(async (req, res) => {
  const rows = await query('SELECT * FROM reports WHERE user_id = $1 ORDER BY id DESC', [req.user.id]);
  res.json({ reports: await Promise.all(rows.map(forOwner)) });
}));

router.get('/reports/mine/:code', requireAuth, wrap(async (req, res) => {
  const r = await one('SELECT * FROM reports WHERE user_id = $1 AND code = upper($2)', [req.user.id, str(req.params.code)]);
  if (!r) return res.status(404).json({ error: 'We could not find that report in your account.' });
  res.json({ report: await forOwner(r) });
}));

// Photos: only the reporter or staff may see them.
router.get('/reports/:id/image', requireAuth, wrap(async (req, res) => {
  const r = await one('SELECT user_id, image_key FROM reports WHERE id = $1', [idParam(req.params.id)]);
  if (!r || !r.image_key) return res.status(404).end();
  if (req.user.role !== 'staff' && r.user_id !== req.user.id) return res.status(403).end();
  const data = await photos().get(r.image_key, { type: 'arrayBuffer' });
  if (!data) return res.status(404).end();
  const ext = r.image_key.split('.').pop();
  res.set({ 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
  res.send(Buffer.from(data));
}));

// ----------------------------------------------------------- notifications
router.get('/notifications', requireAuth, wrap(async (req, res) => {
  const rows = await query(
    `SELECT n.id, n.message, n.read_at, n.created_at, r.code FROM notifications n
     LEFT JOIN reports r ON r.id = n.report_id WHERE n.user_id = $1 ORDER BY n.id DESC LIMIT 30`,
    [req.user.id]
  );
  res.json({
    unread: rows.filter((n) => !n.read_at).length,
    notifications: rows.map((n) => ({ id: n.id, message: n.message, code: n.code, read: !!n.read_at, at: iso(n.created_at) })),
  });
}));

router.post('/notifications/read', requireAuth, wrap(async (req, res) => {
  await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- staff
router.get('/staff/stats', requireStaff, wrap(async (_req, res) => {
  const byStatus = Object.fromEntries(STATUS_IDS.map((s) => [s, 0]));
  for (const row of await query('SELECT status, COUNT(*)::int AS n FROM reports GROUP BY status')) byStatus[row.status] = row.n;
  const c = await one(`SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE staff_seen_at IS NULL)::int AS unseen,
      COUNT(*) FILTER (WHERE status <> 'resolved')::int AS open,
      COUNT(*) FILTER (WHERE type = 'lost' AND status <> 'resolved')::int AS lost_open,
      COUNT(*) FILTER (WHERE type = 'found' AND status <> 'resolved')::int AS found_open
    FROM reports`);
  res.json({ total: c.total, unseen: c.unseen, open: c.open, lostOpen: c.lost_open, foundOpen: c.found_open, byStatus });
}));

router.get('/staff/reports', requireStaff, wrap(async (req, res) => {
  const where = [];
  const params = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  const type = str(req.query.type);
  if (type === 'lost' || type === 'found') where.push(`r.type = ${p(type)}`);
  const status = str(req.query.status);
  if (status === 'open') where.push("r.status <> 'resolved'");
  else if (STATUS_IDS.includes(status)) where.push(`r.status = ${p(status)}`);
  if (str(req.query.view) === 'new') where.push('r.staff_seen_at IS NULL');
  const q = str(req.query.q).slice(0, 80);
  if (q) {
    const like = p(`%${q.replace(/[%_\\]/g, '')}%`);
    where.push(`(r.code ILIKE ${like} OR r.item_name ILIKE ${like} OR r.description ILIKE ${like} OR u.name ILIKE ${like} OR u.aui_id ILIKE ${like})`);
  }
  const rows = await query(
    `${REPORT_WITH_PEOPLE} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY (r.staff_seen_at IS NULL) DESC, r.id DESC LIMIT 500`,
    params
  );
  res.json({ reports: await Promise.all(rows.map((r) => forStaff(r))) });
}));

router.get('/staff/reports/by-code/:code', requireStaff, wrap(async (req, res) => {
  const code = str(req.params.code).toUpperCase();
  const hit = await getReportByCode(code);
  if (!hit) return res.status(404).json({ error: `No report found with the code "${code}". Check the code and try again.` });
  res.json({ report: await forStaff(await getReportById(hit.id), { withTimeline: true }) });
}));

router.get('/staff/reports/:id', requireStaff, wrap(async (req, res) => {
  const r = await getReportById(idParam(req.params.id));
  if (!r) return res.status(404).json({ error: 'Report not found.' });
  if (!r.staff_seen_at) {
    const seen = await one('UPDATE reports SET staff_seen_at = now() WHERE id = $1 RETURNING staff_seen_at', [r.id]);
    r.staff_seen_at = seen.staff_seen_at;
    events.publishReportEvent('report.seen', { staff: { id: r.id } }, r.user_id);
  }
  res.json({ report: await forStaff(r, { withTimeline: true }) });
}));

router.post('/staff/reports/mark-all-seen', requireStaff, wrap(async (_req, res) => {
  const rows = await query('UPDATE reports SET staff_seen_at = now() WHERE staff_seen_at IS NULL RETURNING id');
  events.publishReportEvent('report.seen', { staff: { all: true } }, -1);
  res.json({ updated: rows.length });
}));

// Possible matches among reports of the opposite type (for staff review).
router.get('/staff/reports/:id/suggestions', requireStaff, wrap(async (req, res) => {
  const r = await getReportById(idParam(req.params.id));
  if (!r) return res.status(404).json({ error: 'Report not found.' });
  const others = await query(
    `SELECT r.*, u.name AS reporter_name, u.aui_id AS reporter_aui_id, u.email AS reporter_email, u.role AS reporter_role, NULL AS matched_code
     FROM reports r JOIN users u ON u.id = r.user_id WHERE r.type <> $1 AND r.status <> 'resolved' AND r.id <> $2`,
    [r.type, r.id]
  );
  const attrs = matching.reportAttributes(r);
  const ranked = matching.rank(attrs, others, 5);
  res.json({
    suggestions: await Promise.all(ranked.map(async (m) => ({
      report: await forStaff(m.report), score: m.score, strength: m.score >= matching.RULES.strongThreshold ? 'strong' : 'possible',
      reasons: [m.categoryMatch && 'same category', m.colorMatch && 'same colour', m.areaMatch && 'same area', ...m.verified.map((f) => `"${f}"`)].filter(Boolean),
    }))),
  });
}));

router.post('/staff/reports/:id/update', requireStaff, wrap(async (req, res) => {
  const r = await getReportById(idParam(req.params.id));
  if (!r) return res.status(404).json({ error: 'Report not found.' });
  const body = req.body || {};
  const status = str(body.status);
  const note = str(body.note).slice(0, 1000);
  const internalNote = str(body.internalNote).slice(0, 1000);
  const matchCode = str(body.matchCode).toUpperCase();
  if (status && !STATUS_IDS.includes(status)) throw new InputError('Unknown status.', 'status');
  const statusChanged = status && status !== r.status;
  if (!statusChanged && !note && !internalNote && !matchCode) throw new InputError('Nothing to update. Change the status or add a note.', 'status');

  let match = null;
  if (matchCode) {
    const hit = await getReportByCode(matchCode);
    if (!hit) throw new InputError(`No report found with the code "${matchCode}".`, 'matchCode');
    match = await one('SELECT * FROM reports WHERE id = $1', [hit.id]);
    if (match.id === r.id) throw new InputError('A report cannot be matched with itself.', 'matchCode');
    if (match.type === r.type) throw new InputError('A lost report can only be linked to a found report (and the other way round).', 'matchCode');
  }

  const actor = req.user.id;
  await transaction(async (q) => {
    const addUpdate = (reportId, st, text, visibility) =>
      q('INSERT INTO report_updates (report_id, status, note, visibility, actor_id) VALUES ($1, $2, $3, $4, $5)', [reportId, st, text, visibility, actor]);
    if (statusChanged) {
      await q('UPDATE reports SET status = $1, updated_at = now(), staff_seen_at = COALESCE(staff_seen_at, now()) WHERE id = $2', [status, r.id]);
      await addUpdate(r.id, status, note || null, 'reporter');
    } else if (note) {
      await q('UPDATE reports SET updated_at = now() WHERE id = $1', [r.id]);
      await addUpdate(r.id, null, note, 'reporter');
    }
    if (internalNote) await addUpdate(r.id, null, internalNote, 'staff');
    if (match) {
      await q('UPDATE reports SET matched_report_id = $1, updated_at = now() WHERE id = $2', [match.id, r.id]);
      await q('UPDATE reports SET matched_report_id = $1, updated_at = now() WHERE id = $2', [r.id, match.id]);
      await addUpdate(r.id, null, `Linked with ${match.code}`, 'staff');
      await addUpdate(match.id, null, `Linked with ${r.code}`, 'staff');
    }
  });

  await audit(req.user.id, 'report_updated', { code: r.code, status: statusChanged ? status : undefined, match: match?.code });
  if (statusChanged) await notify(r.user_id, r.id, `${r.code} (${r.item_name}) is now "${statusLabel(status)}".${note ? ' Staff note: ' + note : ''}`);
  else if (note) await notify(r.user_id, r.id, `New message from Lost & Found about ${r.code}: ${note}`);
  await publishChange('report.updated', r.id);
  if (match) await publishChange('report.updated', match.id);
  res.json({ report: await forStaff(await getReportById(r.id), { withTimeline: true }) });
}));
