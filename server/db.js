// Netlify Database (Postgres): the one shared source of truth for students and
// staff. The tables are defined in db/schema.ts; Netlify applies the
// migrations in netlify/database/migrations on every deploy.
import { getDatabase } from '@netlify/database';
import bcrypt from 'bcryptjs';
import config from './config.js';

let conn = null;
// Connect on first use, so modules can be imported (e.g. by unit tests)
// without a database.
function pool() {
  if (!conn) {
    conn = getDatabase();
    // An idle connection dropped by the network must not crash the server.
    conn.pool.on('error', (err) => console.error('[db] idle connection error:', err.message));
  }
  return conn.pool;
}

// Run one query and return its rows.
export async function query(text, params = []) {
  const res = await pool().query(text, params);
  return res.rows;
}

export async function one(text, params = []) {
  return (await query(text, params))[0] || null;
}

// Run several queries in one transaction. `fn` receives a query function
// bound to the transaction's connection.
export async function transaction(fn) {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    const q = async (text, params = []) => (await client.query(text, params)).rows;
    const result = await fn(q);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closeDatabase() {
  if (conn) await conn.pool.end().catch(() => {});
}

export function now() {
  return new Date().toISOString();
}

// Report codes: GF-L-1001 (lost) / GF-F-1002 (found). One shared counter,
// incremented atomically (pass the transaction's query function) so codes are
// never reused.
export async function nextReportCode(type, q = query) {
  const [{ value }] = await q(
    `INSERT INTO counters (name, value) VALUES ('report', 1001)
     ON CONFLICT (name) DO UPDATE SET value = counters.value + 1 RETURNING value`
  );
  return `GF-${type === 'found' ? 'F' : 'L'}-${value}`;
}

export async function audit(actorId, action, detail) {
  try {
    await query('INSERT INTO audit_log (actor_id, action, detail) VALUES ($1, $2, $3)', [actorId ?? null, action, detail ? JSON.stringify(detail) : null]);
  } catch (err) {
    // The audit trail must never break the action it records.
    console.error('[audit]', err.message);
  }
}

// Development directory accounts. These are NOT real AUI accounts. They exist so
// the app can be run and tested before it is connected to AUI's directory.
export const DEV_ACCOUNTS = [
  { aui_id: '110001', email: 'test.student@aui.ma', name: 'Salma Test (Student)', role: 'student' },
  { aui_id: '110002', email: 'test.student2@aui.ma', name: 'Youssef Test (Student)', role: 'student' },
  { aui_id: '900001', email: 'test.staff@aui.ma', name: 'Lost & Found Desk (Staff)', role: 'staff' },
];

async function seedDevAccounts() {
  if (!config.seedDevAccounts) return;
  // The password comes only from the environment, never from the code.
  const password = process.env.DEV_ACCOUNT_PASSWORD;
  if (!password) {
    console.warn('[setup] DEV_ACCOUNT_PASSWORD is not set, so no test accounts were created. See .env.example.');
    return;
  }
  for (const a of DEV_ACCOUNTS) {
    const existing = await one('SELECT password_hash, source FROM users WHERE aui_id = $1', [a.aui_id]);
    if (existing) {
      // Keep the test accounts in step with DEV_ACCOUNT_PASSWORD when it changes.
      if (existing.source === 'local' && !(existing.password_hash && (await bcrypt.compare(password, existing.password_hash)))) {
        await query("UPDATE users SET password_hash = $1 WHERE aui_id = $2 AND source = 'local'", [await bcrypt.hash(password, 10), a.aui_id]);
      }
      continue;
    }
    await query(
      `INSERT INTO users (aui_id, email, name, role, password_hash, source) VALUES ($1, $2, $3, $4, $5, 'local')
       ON CONFLICT DO NOTHING`,
      [a.aui_id, a.email, a.name, a.role, await bcrypt.hash(password, 10)]
    );
  }
}

// Runs once per server instance (and again later if the database was not
// reachable the first time).
let seeding = null;
export function ensureSeeded() {
  if (!seeding) {
    seeding = seedDevAccounts().catch((err) => {
      console.error('[setup] could not create the test accounts:', err.message);
      seeding = null;
    });
  }
  return seeding;
}
