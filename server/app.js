// The GoFind API (Express). The static front end in public/ is served by
// Netlify's CDN; this app only answers /api/* requests.
import express from 'express';
import config from './config.js';
import { query } from './db.js';
import * as auth from './auth.js';
import * as events from './events.js';
import { router as reportsRouter } from './reports.js';
import * as assistant from './assistant.js';
import * as matching from './matching.js';
import { STATUSES } from './statuses.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : 'loopback');

// Security headers for every API response.
app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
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
    assistant: { engine: config.ai.enabled ? 'claude' : 'built-in' },
  });
});

api.post('/auth/login', wrap(async (req, res) => {
  const user = await auth.login(req, res);
  res.json({ user });
}));
api.post('/auth/logout', wrap(async (req, res) => {
  await auth.destroySession(req, res);
  res.json({ ok: true });
}));
api.get('/auth/me', (req, res) => {
  res.json({ user: req.user || null });
});

api.put('/me/theme', auth.requireAuth, wrap(async (req, res) => {
  const theme = req.body && req.body.theme;
  if (!['light', 'dark'].includes(theme)) return res.status(400).json({ error: 'Theme must be light or dark.' });
  await query('UPDATE users SET theme = $1 WHERE id = $2', [theme, req.user.id]);
  res.json({ theme });
}));

api.get('/events', auth.requireAuth, (req, res) => events.subscribe(req, res));

api.post('/assistant', auth.requireAuth, wrap(async (req, res) => {
  res.json(await assistant.respond(req.user, req.body || {}));
}));

api.use(reportsRouter);
api.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

app.use('/api', api);
app.use((_req, res) => res.status(404).json({ error: 'Not found.' }));

// Errors: friendly message, no stack traces sent to the browser.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  if (res.headersSent) return res.end();
  res.status(status).json({
    error: status >= 500 ? 'Something went wrong on our side. Please try again.' : err.message,
    code: err.code,
    field: err.field,
  });
});

export default app;
