// GoFind database schema (Netlify Database / Postgres).
// After changing this file, run `npx drizzle-kit generate --name <change>` to
// create a migration; Netlify applies it on the next deploy.
import { sql } from "drizzle-orm";
import {
  pgTable, serial, text, integer, boolean, timestamp, jsonb, index, unique, check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: serial().primaryKey(),
  auiId: text("aui_id").notNull().unique(),
  // Stored in lower case.
  email: text().notNull().unique(),
  name: text().notNull(),
  role: text().notNull(),
  // Only used by the local (development) account directory.
  passwordHash: text("password_hash"),
  // 'local' or 'ldap'
  source: text().notNull().default("local"),
  theme: text().notNull().default("light"),
  active: boolean().notNull().default(true),
  createdAt: createdAt(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
}, (t) => [
  check("users_role_check", sql`${t.role} in ('student', 'staff')`),
  check("users_theme_check", sql`${t.theme} in ('light', 'dark')`),
]);

export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index("idx_sessions_user").on(t.userId)]);

export const reports = pgTable("reports", {
  id: serial().primaryKey(),
  code: text().notNull().unique(),
  type: text().notNull(),
  userId: integer("user_id").notNull().references(() => users.id),
  itemName: text("item_name").notNull(),
  category: text().notNull(),
  color: text(),
  description: text().notNull(),
  // Distinguishing characteristics.
  features: text(),
  // Campus area id.
  area: text().notNull(),
  // Exact spot, free text.
  locationDetail: text("location_detail"),
  // YYYY-MM-DD: when lost / found.
  eventDate: text("event_date").notNull(),
  // Approximate time, free text.
  eventTime: text("event_time"),
  // Found reports: where the item is now.
  handedIn: text("handed_in"),
  contactPhone: text("contact_phone"),
  // Key of the photo in the "report-photos" Netlify Blobs store.
  imageKey: text("image_key"),
  status: text().notNull().default("submitted"),
  matchedReportId: integer("matched_report_id").references((): AnyPgColumn => reports.id),
  // Idempotency key from the form, stops double submits.
  clientKey: text("client_key"),
  // NULL = new report the staff have not opened yet.
  staffSeenAt: timestamp("staff_seen_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique("reports_user_client_key").on(t.userId, t.clientKey),
  index("idx_reports_user").on(t.userId),
  index("idx_reports_status").on(t.status),
  check("reports_type_check", sql`${t.type} in ('lost', 'found')`),
]);

export const reportUpdates = pgTable("report_updates", {
  id: serial().primaryKey(),
  reportId: integer("report_id").notNull().references(() => reports.id, { onDelete: "cascade" }),
  // New status, or NULL for a note only.
  status: text(),
  note: text(),
  visibility: text().notNull().default("reporter"),
  actorId: integer("actor_id").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("idx_updates_report").on(t.reportId),
  check("report_updates_visibility_check", sql`${t.visibility} in ('reporter', 'staff')`),
]);

export const notifications = pgTable("notifications", {
  id: serial().primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reportId: integer("report_id").references(() => reports.id, { onDelete: "cascade" }),
  message: text().notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("idx_notifications_user").on(t.userId, t.readAt)]);

export const auditLog = pgTable("audit_log", {
  id: serial().primaryKey(),
  actorId: integer("actor_id"),
  action: text().notNull(),
  detail: jsonb(),
  createdAt: createdAt(),
});

// Shared counter for report codes (GF-L-1001, GF-F-1002, ...).
export const counters = pgTable("counters", {
  name: text().primaryKey(),
  value: integer().notNull(),
});

// Failed sign-in attempts, for rate limiting (key = IP + identifier).
export const loginAttempts = pgTable("login_attempts", {
  key: text().primaryKey(),
  count: integer().notNull(),
  until: timestamp({ withTimezone: true }).notNull(),
});
