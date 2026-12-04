// Central configuration. Every value can be set through an environment
// variable (see .env.example). Nothing secret is hard-coded here.
const env = process.env;

const config = {
  // Cookies are marked Secure except when the request comes to localhost.
  // Set COOKIE_SECURE=true/false to force one or the other.
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : null,
  sessionHours: Number(env.SESSION_HOURS || 12),

  // Which identity provider checks passwords:
  //   "local" – development account directory stored in the app database (default)
  //   "ldap"  – AUI Active Directory / LDAP bind (needs LDAP_* settings below)
  authProvider: (env.AUTH_PROVIDER || 'local').toLowerCase(),
  // The three test accounts are created when DEV_ACCOUNT_PASSWORD is set,
  // unless SEED_DEV_ACCOUNTS=false.
  seedDevAccounts: env.SEED_DEV_ACCOUNTS !== 'false',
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
    // On Netlify, AI Gateway provides the Anthropic credentials automatically,
    // so the assistant uses Claude for language understanding. Set
    // ASSISTANT_ENGINE=built-in to always use the rule-based assistant.
    get enabled() {
      return env.ASSISTANT_ENGINE !== 'built-in' && Boolean(env.ANTHROPIC_API_KEY);
    },
    model: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5',
    // Netlify needs a response within 20 s, so the model gets a bit less than that.
    timeoutMs: Number(env.ANTHROPIC_TIMEOUT_MS || 12000),
  },

  uploads: {
    maxBytes: Number(env.MAX_UPLOAD_MB || 5) * 1024 * 1024,
  },
};

export default config;
