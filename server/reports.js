'use strict';
// Reports: creation, student tracking, staff management.
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const config = require('./config');
const { db, now, nextReportCode, audit } = require('./db');
const { requireAuth, requireStaff } = require('./auth');
const { STATUS_IDS, statusLabel, statusExplanation } = require('./statuses');
const events = require('./events');
const matching = require('./matching');

const router = express.Router();

// ------------------------------------------------------------------ helpers
class InputError extends Error {
  constructor(message, field) {
    super(message);
    this.status = 400;
    this.field = field;
  }
}

const str = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
const HANDED_IN = {
  with_me: 'I still have it',
  desk: 'Handed to the Lost & Found desk',
  security: 'Handed to campus Security',
  left: 'Left where I found it',
};

function validateReport(body) {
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
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.uploads.maxBytes, files: 1, fields: 30 },
});

function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}
function saveImage(file) {
  if (!file) return null;
  const ext = sniffImage(file.buffer);
  if (!ext) throw new InputError('The photo must be a JPG, PNG or WebP image.', 'image');
  const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(config.uploadDir, name), file.buffer, { flag: 'wx' });
  return name;
}

// ------------------------------------------------------------ serialization
const getUpdates = db.prepare(`SELECT ru.*, u.name AS actor_name, u.role AS actor_role
  FROM report_updates ru LEFT JOIN users u ON u.id = ru.actor_id WHERE ru.report_id = ? ORDER BY ru.id ASC`);
const getReportById = db.prepare(`SELECT r.*, u.name AS reporter_name, u.aui_id AS reporter_aui_id, u.email AS reporter_email, u.role AS reporter_role,
  m.code AS matched_code FROM reports r JOIN users u ON u.id = r.user_id LEFT JOIN reports m ON m.id = r.matched_report_id WHERE r.id = ?`);
const getReportByCode = db.prepare('SELECT id FROM reports WHERE code = ? COLLATE NOCASE');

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
    hasImage: !!r.image_file,
    status: r.status,
    statusLabel: statusLabel(r.status),
    statusExplanation: statusExplanation(r.status, r.type),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// What the reporter (student) sees: their own report, the status history and
// notes staff chose to share with them. Never internal staff notes, never
// details of the other person's report.
function forOwner(r) {
  const updates = getUpdates.all(r.id).filter((u) => u.visibility === 'reporter');
  const timeline = updates.map((u) => ({
    status: u.status,
    statusLabel: u.status ? statusLabel(u.status) : null,
    note: u.note,
    by: u.actor_role === 'staff' ? 'Lost & Found staff' : 'You',
    at: u.created_at,
  }));
  const feedback = [...updates].reverse().find((u) => u.note && u.actor_role === 'staff');
  const latest = timeline[timeline.length - 1];
  return {
    ...baseFields(r),
    timeline,
    latestUpdate: latest ? { text: latest.note || `Status changed to ${latest.statusLabel}`, at: latest.at } : null,
    staffFeedback: feedback ? { note: feedback.note, at: feedback.created_at } : null,
  };
}

function forStaff(r, { withTimeline = false } = {}) {
  const out = {
    ...baseFields(r),
    isNew: !r.staff_seen_at,
    reporter: { name: r.reporter_name, auiId: r.reporter_aui_id, email: r.reporter_email, role: r.reporter_role },
    matchedCode: r.matched_code || null,
  };
  if (withTimeline) {
    out.timeline = getUpdates.all(r.id).map((u) => ({
      status: u.status, statusLabel: u.status ? statusLabel(u.status) : null, note: u.note,
      visibility: u.visibility, by: u.actor_name || 'System', at: u.created_at,
    }));
  }
  return out;
}

function notify(userId, reportId, message) {
  const info = db.prepare('INSERT INTO notifications (user_id, report_id, message) VALUES (?,?,?)').run(userId, reportId, message);
  events.publishToUser(userId, 'notification', { id: info.lastInsertRowid, message, reportId, at: now() });
}

function publishChange(event, reportId) {
  const r = getReportById.get(reportId);
  events.publishReportEvent(event, { staff: forStaff(r), owner: forOwner(r) }, r.user_id);
}

// ------------------------------------------------------- creating reports
const insertReport = db.prepare(`INSERT INTO reports
  (code, type, user_id, item_name, category, color, description, features, area, location_detail, event_date, event_time, handed_in, contact_phone, image_file, client_key, status, created_at, updated_at)
  VALUES (@code, @type, @userId, @itemName, @category, @color, @description, @features, @area, @locationDetail, @eventDate, @eventTime, @handedIn, @contactPhone, @imageFile, @clientKey, 'submitted', @ts, @ts)`);

const createReportTx = db.transaction((data) => {
  // Idempotency: the same form submitted twice returns the first report.
  if (data.clientKey) {
    const existing = db.prepare('SELECT * FROM reports WHERE user_id = ? AND client_key = ?').get(data.userId, data.clientKey);
    if (existing) return { report: existing, duplicate: true };
  }
  // Same item reported by the same person in the last 10 minutes = duplicate.
  const recent = db.prepare(`SELECT * FROM reports WHERE user_id = ? AND type = ? AND lower(item_name) = lower(?) AND event_date = ?
    AND created_at > ? ORDER BY id DESC LIMIT 1`).get(data.userId, data.type, data.itemName, data.eventDate, new Date(Date.now() - 10 * 60000).toISOString());
  if (recent) return { report: recent, duplicate: true };
  const ts = now();
  const code = nextReportCode(data.type);
  const info = insertReport.run({ ...data, code, ts });
  db.prepare("INSERT INTO report_updates (report_id, status, note, visibility, actor_id, created_at) VALUES (?, 'submitted', NULL, 'reporter', ?, ?)").run(info.lastInsertRowid, data.userId, ts);
  return { report: db.prepare('SELECT * FROM reports WHERE id = ?').get(info.lastInsertRowid), duplicate: false };
});

router.post('/reports', requireAuth, (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `The photo is too large. Maximum size is ${config.uploads.maxBytes / 1048576} MB.` : 'The upload could not be read. Please try again.';
      return res.status(400).json({ error: msg, field: 'image' });
    }
    next();
  });
}, (req, res) => {
  const data = validateReport(req.body);
  const imageFile = saveImage(req.file);
  const result = createReportTx({ ...data, imageFile, userId: req.user.id });
  if (result.duplicate && imageFile) fs.unlink(path.join(config.uploadDir, imageFile), () => {});
  if (!result.duplicate) {
    audit(req.user.id, 'report_created', { code: result.report.code });
    publishChange('report.created', result.report.id);
  }
  res.status(result.duplicate ? 200 : 201).json({ report: forOwner(result.report), duplicate: result.duplicate });
});

// ------------------------------------------------------- student tracking
router.get('/reports/mine', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM reports WHERE user_id = ? ORDER BY id DESC').all(req.user.id);
  res.json({ reports: rows.map(forOwner) });
});

router.get('/reports/mine/:code', requireAuth, (req, res) => {
  const r = db.prepare('SELECT * FROM reports WHERE user_id = ? AND code = ? COLLATE NOCASE').get(req.user.id, str(req.params.code));
  if (!r) return res.status(404).json({ error: 'We could not find that report in your account.' });
  res.json({ report: forOwner(r) });
});

// Photos: only the reporter or staff may see them.
router.get('/reports/:id/image', requireAuth, (req, res) => {
  const r = db.prepare('SELECT user_id, image_file FROM reports WHERE id = ?').get(Number(req.params.id));
  if (!r || !r.image_file) return res.status(404).end();
  if (req.user.role !== 'staff' && r.user_id !== req.user.id) return res.status(403).end();
  const ext = path.extname(r.image_file).slice(1);
  res.set({ 'Content-Type': ext === 'jpg' ? 'image/jpeg' : `image/${ext}`, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
  res.sendFile(path.join(config.uploadDir, path.basename(r.image_file)));
});

// ----------------------------------------------------------- notifications
router.get('/notifications', requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT n.id, n.message, n.read_at, n.created_at, r.code FROM notifications n
    LEFT JOIN reports r ON r.id = n.report_id WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 30`).all(req.user.id);
  res.json({
    unread: rows.filter((n) => !n.read_at).length,
    notifications: rows.map((n) => ({ id: n.id, message: n.message, code: n.code, read: !!n.read_at, at: n.created_at })),
  });
});

router.post('/notifications/read', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now(), req.user.id);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- staff
router.get('/staff/stats', requireStaff, (_req, res) => {
  const byStatus = Object.fromEntries(STATUS_IDS.map((s) => [s, 0]));
  for (const row of db.prepare('SELECT status, COUNT(*) n FROM reports GROUP BY status').all()) byStatus[row.status] = row.n;
  const n = (sql) => db.prepare(sql).get().n;
  res.json({
    total: n('SELECT COUNT(*) n FROM reports'),
    unseen: n('SELECT COUNT(*) n FROM reports WHERE staff_seen_at IS NULL'),
    open: n("SELECT COUNT(*) n FROM reports WHERE status != 'resolved'"),
    lostOpen: n("SELECT COUNT(*) n FROM reports WHERE type='lost' AND status != 'resolved'"),
    foundOpen: n("SELECT COUNT(*) n FROM reports WHERE type='found' AND status != 'resolved'"),
    byStatus,
  });
});

router.get('/staff/reports', requireStaff, (req, res) => {
  const where = [];
  const params = {};
  const type = str(req.query.type);
  if (type === 'lost' || type === 'found') { where.push('r.type = @type'); params.type = type; }
  const status = str(req.query.status);
  if (status === 'open') where.push("r.status != 'resolved'");
  else if (STATUS_IDS.includes(status)) { where.push('r.status = @status'); params.status = status; }
  if (str(req.query.view) === 'new') where.push('r.staff_seen_at IS NULL');
  const q = str(req.query.q).slice(0, 80);
  if (q) {
    where.push('(r.code LIKE @q OR r.item_name LIKE @q OR r.description LIKE @q OR u.name LIKE @q OR u.aui_id LIKE @q)');
    params.q = `%${q.replace(/[%_]/g, '')}%`;
  }
  const rows = db.prepare(`SELECT r.*, u.name AS reporter_name, u.aui_id AS reporter_aui_id, u.email AS reporter_email, u.role AS reporter_role, m.code AS matched_code
    FROM reports r JOIN users u ON u.id = r.user_id LEFT JOIN reports m ON m.id = r.matched_report_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY (r.staff_seen_at IS NULL) DESC, r.id DESC LIMIT 500`).all(params);
  res.json({ reports: rows.map((r) => forStaff(r)) });
});

router.get('/staff/reports/by-code/:code', requireStaff, (req, res) => {
  const code = str(req.params.code).toUpperCase();
  const hit = getReportByCode.get(code);
  if (!hit) return res.status(404).json({ error: `No report found with the code "${code}". Check the code and try again.` });
  res.json({ report: forStaff(getReportById.get(hit.id), { withTimeline: true }) });
});

router.get('/staff/reports/:id', requireStaff, (req, res) => {
  const r = getReportById.get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Report not found.' });
  if (!r.staff_seen_at) {
    db.prepare('UPDATE reports SET staff_seen_at = ? WHERE id = ?').run(now(), r.id);
    r.staff_seen_at = now();
    events.publishReportEvent('report.seen', { staff: { id: r.id } }, r.user_id);
  }
  res.json({ report: forStaff(r, { withTimeline: true }) });
});

router.post('/staff/reports/mark-all-seen', requireStaff, (_req, res) => {
  const info = db.prepare('UPDATE reports SET staff_seen_at = ? WHERE staff_seen_at IS NULL').run(now());
  events.publishReportEvent('report.seen', { staff: { all: true } }, -1);
  res.json({ updated: info.changes });
});

// Possible matches among reports of the opposite type (for staff review).
router.get('/staff/reports/:id/suggestions', requireStaff, (req, res) => {
  const r = getReportById.get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Report not found.' });
  const others = db.prepare(`SELECT r.*, u.name AS reporter_name, u.aui_id AS reporter_aui_id, u.email AS reporter_email, u.role AS reporter_role, NULL AS matched_code
    FROM reports r JOIN users u ON u.id = r.user_id WHERE r.type != ? AND r.status != 'resolved' AND r.id != ?`).all(r.type, r.id);
  const attrs = matching.reportAttributes(r);
  const ranked = matching.rank(attrs, others, 5);
  res.json({
    suggestions: ranked.map((m) => ({
      report: forStaff(m.report), score: m.score, strength: m.score >= matching.RULES.strongThreshold ? 'strong' : 'possible',
      reasons: [m.categoryMatch && 'same category', m.colorMatch && 'same colour', m.areaMatch && 'same area', ...m.verified.map((f) => `"${f}"`)].filter(Boolean),
    })),
  });
});

router.post('/staff/reports/:id/update', requireStaff, (req, res) => {
  const r = getReportById.get(Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'Report not found.' });
  const status = str(req.body.status);
  const note = str(req.body.note).slice(0, 1000);
  const internalNote = str(req.body.internalNote).slice(0, 1000);
  const matchCode = str(req.body.matchCode).toUpperCase();
  if (status && !STATUS_IDS.includes(status)) throw new InputError('Unknown status.', 'status');
  const statusChanged = status && status !== r.status;
  if (!statusChanged && !note && !internalNote && !matchCode) throw new InputError('Nothing to update. Change the status or add a note.', 'status');

  let match = null;
  if (matchCode) {
    const hit = getReportByCode.get(matchCode);
    if (!hit) throw new InputError(`No report found with the code "${matchCode}".`, 'matchCode');
    match = db.prepare('SELECT * FROM reports WHERE id = ?').get(hit.id);
    if (match.id === r.id) throw new InputError('A report cannot be matched with itself.', 'matchCode');
    if (match.type === r.type) throw new InputError('A lost report can only be linked to a found report (and the other way round).', 'matchCode');
  }

  const ts = now();
  db.transaction(() => {
    if (statusChanged) {
      db.prepare('UPDATE reports SET status = ?, updated_at = ?, staff_seen_at = COALESCE(staff_seen_at, ?) WHERE id = ?').run(status, ts, ts, r.id);
      db.prepare("INSERT INTO report_updates (report_id, status, note, visibility, actor_id, created_at) VALUES (?,?,?, 'reporter', ?, ?)").run(r.id, status, note || null, req.user.id, ts);
    } else if (note) {
      db.prepare('UPDATE reports SET updated_at = ? WHERE id = ?').run(ts, r.id);
      db.prepare("INSERT INTO report_updates (report_id, status, note, visibility, actor_id, created_at) VALUES (?, NULL, ?, 'reporter', ?, ?)").run(r.id, note, req.user.id, ts);
    }
    if (internalNote) {
      db.prepare("INSERT INTO report_updates (report_id, status, note, visibility, actor_id, created_at) VALUES (?, NULL, ?, 'staff', ?, ?)").run(r.id, internalNote, req.user.id, ts);
    }
    if (match) {
      db.prepare('UPDATE reports SET matched_report_id = ?, updated_at = ? WHERE id = ?').run(match.id, ts, r.id);
      db.prepare('UPDATE reports SET matched_report_id = ?, updated_at = ? WHERE id = ?').run(r.id, ts, match.id);
      db.prepare("INSERT INTO report_updates (report_id, status, note, visibility, actor_id, created_at) VALUES (?, NULL, ?, 'staff', ?, ?)").run(r.id, `Linked with ${match.code}`, req.user.id, ts);
      db.prepare("INSERT INTO report_updates (report_id, status, note, visibility, actor_id, created_at) VALUES (?, NULL, ?, 'staff', ?, ?)").run(match.id, `Linked with ${r.code}`, req.user.id, ts);
    }
  })();

  audit(req.user.id, 'report_updated', { code: r.code, status: statusChanged ? status : undefined, match: match?.code });
  if (statusChanged) notify(r.user_id, r.id, `${r.code} (${r.item_name}) is now "${statusLabel(status)}".${note ? ' Staff note: ' + note : ''}`);
  else if (note) notify(r.user_id, r.id, `New message from Lost & Found about ${r.code}: ${note}`);
  publishChange('report.updated', r.id);
  if (match) publishChange('report.updated', match.id);
  res.json({ report: forStaff(getReportById.get(r.id), { withTimeline: true }) });
});

module.exports = { router, InputError, forOwner, HANDED_IN, validateReport };
