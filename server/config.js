'use strict';
// Central configuration. Every value can be set through an environment
// variable (see .env.example). Nothing secret is hard-coded here.
const path = require('path');
const fs = require('fs');

// Minimal .env loader so the app runs without extra dependencies.
(function loadDotEnv() {
  const file = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
})();

const env = process.env;
const root = path.join(__dirname, '..');

const config = {
  port: Number(env.PORT || 3000),
  isProduction: env.NODE_ENV === 'production',
  dataDir: path.resolve(root, env.DATA_DIR || 'data'),
  // Cookies are marked Secure in production (HTTPS). Override with COOKIE_SECURE=false
  // only when testing a production build over plain http on localhost.
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : env.NODE_ENV === 'production',
  sessionHours: Number(env.SESSION_HOURS || 12),

  // Which identity provider checks passwords:
  //   "local" – development account directory stored in the app database (default)
  //   "ldap"  – AUI Active Directory / LDAP bind (needs LDAP_* settings below)
  authProvider: (env.AUTH_PROVIDER || 'local').toLowerCase(),
  // Seed the development accounts (student + staff test users) on first start.
  seedDevAccounts: env.SEED_DEV_ACCOUNTS ? env.SEED_DEV_ACCOUNTS === 'true' : env.NODE_ENV !== 'production',
  emailDomain: (env.AUI_EMAIL_DOMAIN || 'aui.ma').toLowerCase(),

  ldap: {
    url: env.LDAP_URL || '',
    // e.g. "{email}" (UPN bind) or "AUI\\{id}"
    bindTemplate: env.LDAP_BIND_TEMPLATE || '{email}',
    searchBase: env.LDAP_SEARCH_BASE || '',
    // Filter used to read the user's own entry after binding.
    searchFilter: env.LDAP_SEARCH_FILTER || '(|(userPrincipalName={email})(mail={email})(sAMAccountName={id}))',
    // Role decision: the account is staff if it is a member of this group DN
    // (memberOf) …
    staffGroupDn: env.LDAP_STAFF_GROUP_DN || '',
    // … or if this attribute has one of these values (e.g. employeeType=staff,faculty)
    roleAttribute: env.LDAP_ROLE_ATTRIBUTE || 'employeeType',
    staffValues: (env.LDAP_STAFF_VALUES || 'staff,faculty,employee').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    idAttribute: env.LDAP_ID_ATTRIBUTE || 'employeeID',
    tlsRejectUnauthorized: env.LDAP_TLS_REJECT_UNAUTHORIZED !== 'false',
  },

  ai: {
    // When ANTHROPIC_API_KEY is set the assistant uses Claude for language
    // understanding. Without it, the built-in rule-based assistant is used.
    apiKey: env.ANTHROPIC_API_KEY || '',
    model: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
    timeoutMs: Number(env.ANTHROPIC_TIMEOUT_MS || 20000),
  },

  uploads: {
    maxBytes: Number(env.MAX_UPLOAD_MB || 5) * 1024 * 1024,
  },
};

config.uploadDir = path.join(config.dataDir, 'uploads');
config.dbFile = path.join(config.dataDir, 'gofind.sqlite');
fs.mkdirSync(config.uploadDir, { recursive: true });

module.exports = config;
