// Authentication, sessions and role checks.
//
// The role (student / staff) is ALWAYS read from the identity provider's
// record — never from anything the user types or sends from the browser.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getContext } from '@netlify/server';
import config from './config.js';
import { query, one, audit, ensureSeeded } from './db.js';

const COOKIE = 'gf_session';
// Random value hashed once, so unknown users take as long to reject as known ones.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

export class AuthError extends Error {
  constructor(message, status = 401, code = 'invalid_credentials') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// ---------------------------------------------------------------- identifiers
export function parseIdentifier(raw) {
  const value = String(raw || '').trim();
  if (!value) throw new AuthError('Please enter your AUI ID or AUI email address.', 400, 'missing_identifier');
  if (value.includes('@')) {
    const email = value.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new AuthError('That email address does not look right.', 400, 'bad_identifier');
    if (!email.endsWith('@' + config.emailDomain)) {
      throw new AuthError(`Please use your AUI email address (ending in @${config.emailDomain}).`, 400, 'bad_domain');
    }
    return { kind: 'email', email, id: email.split('@')[0] };
  }
  if (!/^[A-Za-z0-9]{4,15}$/.test(value)) {
    throw new AuthError('Your AUI ID should only contain letters and numbers.', 400, 'bad_identifier');
  }
  return { kind: 'id', id: value, email: '' };
}

// ------------------------------------------------------------------ providers
function findByIdentifier(ident) {
  return ident.kind === 'id'
    ? one('SELECT * FROM users WHERE active AND aui_id = $1 LIMIT 1', [ident.id])
    : one('SELECT * FROM users WHERE active AND lower(email) = $1 LIMIT 1', [ident.email]);
}

const localProvider = {
  name: 'local',
  label: 'Development account directory (not connected to AUI)',
  async authenticate(ident, password) {
    await ensureSeeded();
    const user = await findByIdentifier(ident);
    // Always run bcrypt so response time does not reveal whether an account exists.
    const ok = await bcrypt.compare(password, (user && user.password_hash) || DUMMY_HASH);
    if (!user || !user.password_hash || !ok) return null;
    return user;
  },
};

const ldapProvider = {
  name: 'ldap',
  label: 'AUI directory (LDAP / Active Directory)',
  configured() {
    return Boolean(config.ldap.url && config.ldap.searchBase);
  },
  async authenticate(ident, password) {
    if (!this.configured()) {
      throw new AuthError('AUI sign-in is not configured on this server yet. Please contact IT.', 503, 'provider_not_configured');
    }
    const { Client } = await import('ldapts');
    const esc = (s) => String(s).replace(/[\\*()\0]/g, (c) => '\\' + c.charCodeAt(0).toString(16).padStart(2, '0'));
    const email = ident.email || `${ident.id}@${config.emailDomain}`;
    const bindDn = config.ldap.bindTemplate.replace('{email}', email).replace('{id}', ident.id);
    const client = new Client({ url: config.ldap.url, timeout: 8000, connectTimeout: 8000, tlsOptions: { rejectUnauthorized: config.ldap.tlsRejectUnauthorized } });
    try {
      try {
        await client.bind(bindDn, password);
      } catch (e) {
        if (/invalid credentials|49/i.test(String(e && (e.code || e.message)))) return null;
        throw new AuthError('The AUI sign-in service is not responding. Please try again shortly.', 503, 'provider_unavailable');
      }
      const filter = config.ldap.searchFilter.replace(/\{email\}/g, esc(email)).replace(/\{id\}/g, esc(ident.id));
      const { searchEntries } = await client.search(config.ldap.searchBase, {
        scope: 'sub', filter, sizeLimit: 1,
        attributes: ['mail', 'userPrincipalName', 'displayName', 'cn', 'memberOf', config.ldap.roleAttribute, config.ldap.idAttribute],
      });
      const entry = searchEntries[0];
      if (!entry) return null;
      const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(String);
      const groups = list(entry.memberOf).map((g) => g.toLowerCase());
      const roleValues = list(entry[config.ldap.roleAttribute]).map((v) => v.toLowerCase());
      const isStaff = (config.ldap.staffGroupDn && groups.includes(config.ldap.staffGroupDn.toLowerCase())) ||
        roleValues.some((v) => config.ldap.staffValues.includes(v));
      const profile = {
        aui_id: list(entry[config.ldap.idAttribute])[0] || ident.id,
        email: (list(entry.mail)[0] || list(entry.userPrincipalName)[0] || email).toLowerCase(),
        name: list(entry.displayName)[0] || list(entry.cn)[0] || email,
        role: isStaff ? 'staff' : 'student',
      };
      // Keep a local profile row (no password stored) so reports can reference it.
      return await one(
        `INSERT INTO users (aui_id, email, name, role, source) VALUES ($1, $2, $3, $4, 'ldap')
         ON CONFLICT (email) DO UPDATE SET name = excluded.name, role = excluded.role, aui_id = excluded.aui_id, source = 'ldap'
         RETURNING *`,
        [profile.aui_id, profile.email, profile.name, profile.role]
      );
    } finally {
      client.unbind().catch(() => {});
    }
  },
};

export const providers = { local: localProvider, ldap: ldapProvider };
export function activeProvider() {
  return providers[config.authProvider] || localProvider;
}

// ------------------------------------------------------- login rate limiting
// Stored in the database so the limit holds across server instances and restarts.
const MAX_FAILURES = 5;
async function checkRate(key) {
  const a = await one("SELECT count, until FROM login_attempts WHERE key = $1 AND until > now()", [key]);
  if (a && a.count >= MAX_FAILURES) {
    const mins = Math.max(1, Math.ceil((new Date(a.until).getTime() - Date.now()) / 60000));
    throw new AuthError(`Too many failed attempts. Please wait ${mins} minute${mins > 1 ? 's' : ''} and try again.`, 429, 'rate_limited');
  }
}
async function noteFailure(key) {
  await query(
    `INSERT INTO login_attempts (key, count, until) VALUES ($1, 1, now() + interval '15 minutes')
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN login_attempts.until < now() THEN 1 ELSE login_attempts.count + 1 END,
       until = CASE WHEN login_attempts.until < now() THEN now() + interval '15 minutes' ELSE login_attempts.until END`,
    [key]
  );
}

// ------------------------------------------------------------------ sessions
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

function isLocalRequest(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}
function cookieOptions(req) {
  return { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure ?? !isLocalRequest(req), path: '/' };
}

async function createSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.sessionHours * 3600e3);
  await query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), userId, expires.toISOString()]);
  res.cookie(COOKIE, token, { ...cookieOptions(req), expires });
}

export async function destroySession(req, res) {
  const token = readCookie(req, COOKIE);
  if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  res.clearCookie(COOKIE, cookieOptions(req));
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

// Attaches req.user when a valid session cookie is present.
export async function sessionMiddleware(req, _res, next) {
  try {
    const token = readCookie(req, COOKIE);
    if (token) {
      const row = await one(
        `SELECT u.id, u.aui_id, u.email, u.name, u.role, u.theme
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND u.active AND s.expires_at > now()`,
        [hashToken(token)]
      );
      if (row) req.user = { id: row.id, auiId: row.aui_id, email: row.email, name: row.name, role: row.role, theme: row.theme };
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.', code: 'not_signed_in' });
  next();
}

export function requireStaff(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.', code: 'not_signed_in' });
  if (req.user.role !== 'staff') {
    audit(req.user.id, 'denied_staff_access', { path: req.originalUrl });
    return res.status(403).json({ error: 'This page is only available to Lost & Found staff.', code: 'forbidden' });
  }
  next();
}

// Blocks cross-site form posts: every state-changing API call must come from
// our own pages (same Origin) and carry the X-Requested-With header that
// browsers will not add to a cross-site form submission.
export function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  // Behind Netlify's proxy the public host may also arrive in X-Forwarded-Host.
  const hosts = [req.headers.host];
  if (req.headers['x-forwarded-host']) hosts.push(String(req.headers['x-forwarded-host']).split(',')[0].trim());
  try {
    // The public URL of this request, as Netlify received it.
    hosts.push(getContext().url.host);
  } catch {
    // Not running on Netlify (e.g. plain `node`): Host is the public host.
  }
  if (origin) {
    try {
      if (!hosts.includes(new URL(origin).host)) return res.status(403).json({ error: 'Request blocked.', code: 'bad_origin' });
    } catch {
      return res.status(403).json({ error: 'Request blocked.', code: 'bad_origin' });
    }
  }
  if (req.headers['x-requested-with'] !== 'GoFind') return res.status(403).json({ error: 'Request blocked.', code: 'csrf' });
  next();
}

export async function login(req, res) {
  const { identifier, password } = req.body || {};
  const ident = parseIdentifier(identifier);
  if (!password || typeof password !== 'string') throw new AuthError('Please enter your password.', 400, 'missing_password');
  const rateKey = `${req.ip}|${ident.id.toLowerCase()}`;
  await checkRate(rateKey);
  const user = await activeProvider().authenticate(ident, password);
  if (!user) {
    await noteFailure(rateKey);
    await audit(null, 'login_failed', { identifier: ident.kind === 'email' ? ident.email : ident.id });
    throw new AuthError('The AUI ID/email or password is incorrect. Please check and try again.');
  }
  await query('DELETE FROM login_attempts WHERE key = $1 OR until < now()', [rateKey]);
  await createSession(req, res, user.id);
  await query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  await query('DELETE FROM sessions WHERE expires_at < now()');
  await audit(user.id, 'login', null);
  return { id: user.id, auiId: user.aui_id, email: user.email, name: user.name, role: user.role, theme: user.theme };
}
