'use strict';
const express = require('express');
const path = require('path');
const config = require('./config');
const { db } = require('./db');
const auth = require('./auth');
const events = require('./events');
const reports = require('./reports');
const assistant = require('./assistant');
const matching = require('./matching');
const { STATUSES } = require('./statuses');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : 'loopback');

// Security headers for every response.
app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  if (config.isProduction) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

app.use(express.json({ limit: '100kb' }));
app.use(auth.sessionMiddleware);

const api = express.Router();
api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
api.use(auth.csrfGuard);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Public metadata used by the forms.
api.get('/meta', (_req, res) => {
  const provider = auth.activeProvider();
  res.json({
    categories: matching.vocab.categories.map(({ id, label, group }) => ({ id, label, group })),
    colors: matching.vocab.colors.map(({ id, label, hex }) => ({ id, label, hex })),
    areas: [...matching.vocab.areas.map(({ id, label }) => ({ id, label })), { id: 'other', label: 'Somewhere else on campus' }],
    statuses: STATUSES,
    auth: {
      provider: provider.name,
      label: provider.label,
      connectedToAui: provider.name !== 'local' && (provider.configured ? provider.configured() : true),
      emailDomain: config.emailDomain,
    },
    assistant: { engine: config.ai.apiKey ? 'claude' : 'built-in' },
  });
});

api.post('/auth/login', wrap(async (req, res) => {
  const user = await auth.login(req, res);
  res.json({ user });
}));
api.post('/auth/logout', (req, res) => {
  auth.destroySession(req, res);
  res.json({ ok: true });
});
api.get('/auth/me', (req, res) => {
  res.json({ user: req.user || null });
});

api.put('/me/theme', auth.requireAuth, (req, res) => {
  const theme = req.body && req.body.theme;
  if (!['light', 'dark'].includes(theme)) return res.status(400).json({ error: 'Theme must be light or dark.' });
  db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(theme, req.user.id);
  res.json({ theme });
});

api.get('/events', auth.requireAuth, (req, res) => events.subscribe(req, res));

api.post('/assistant', auth.requireAuth, wrap(async (req, res) => {
  res.json(await assistant.respond(req.user, req.body || {}));
}));

api.use(reports.router);
api.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

app.use('/api', api);

// Static front end (single-page app).
const pub = path.join(__dirname, '..', 'public');
app.use(express.static(pub, { index: false, maxAge: config.isProduction ? '1h' : 0 }));
app.get('*', (_req, res) => res.sendFile(path.join(pub, 'index.html')));

// Errors: friendly message, no stack traces sent to the browser.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 ? 'Something went wrong on our side. Please try again.' : err.message,
    code: err.code,
    field: err.field,
  });
});

// Never let one bad request take the whole server down.
process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));

if (require.main === module) {
  app.listen(config.port, () => {
    const p = auth.activeProvider();
    console.log(`GoFind running on http://localhost:${config.port}`);
    console.log(`Sign-in provider: ${p.label}`);
    console.log(`Assistant: ${config.ai.apiKey ? 'Claude (' + config.ai.model + ')' : 'built-in (no ANTHROPIC_API_KEY set)'}`);
  });
}

module.exports = app;
