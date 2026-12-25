#!/usr/bin/env node
// Ayanfe DB maintenance — retention purge + WAL checkpoint + planner stats.
//
// Why this exists (round-4 audit): the retention purge in lib/db.js runs
// only at boot, so a server that stays up for months keeps expired
// sessions/invites/reset tokens and >24-month reports far past the privacy
// policy's promises; the WAL is never checkpointed on shutdown (the main
// .db file can be near-empty with everything in -wal); and SQLite has no
// ANALYZE statistics, so the query planner guesses on every join.
//
// Usage:
//   node scripts/maintain.js [--db <file>] [--dry-run] [--vacuum] [--check]
// Defaults: --db  $DB_FILE, else $DATA_DIR/ayanfe.db, else app/data/ayanfe.db
//
// Safe to run while the app is up (short write transaction, busy_timeout).
// --vacuum rewrites the whole file and blocks writers: maintenance window
// only. --check adds PRAGMA quick_check (reads the whole DB).
// Cron (nightly, after backup):  30 3 * * * cd /app && node scripts/maintain.js
const fs = require('fs'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
process.umask(0o077);

const APP_DIR = path.join(__dirname, '..');
const die = msg => { console.error('maintain.js: ' + msg); process.exit(1); };

const pendingGifts = require('../lib/pending-gifts');
// Same rules as the boot purge in lib/db.js — keep the two in sync.
// Entries: [label, sql, table, countSql?]. The pending-gift entry is an
// UPDATE (status='expired', not a delete: the payment ledger row stays,
// and a late proven payment can still activate it — lib/pending-gifts.js).
const GIFT_TTL = pendingGifts.pendingGiftTtlDays();
const PURGES = [
  ['expired sessions', "DELETE FROM sessions WHERE expires < datetime('now')", 'sessions'],
  ['unused invites >7d', "DELETE FROM invites WHERE used_by IS NULL AND created_at < datetime('now','-7 days')", 'invites'],
  ['used invites >30d', "DELETE FROM invites WHERE used_by IS NOT NULL AND created_at < datetime('now','-30 days')", 'invites'],
  ['expired/used password resets', "DELETE FROM password_resets WHERE expires < datetime('now') OR used_at IS NOT NULL", 'password_resets'],
  ['reports >24mo', "DELETE FROM reports WHERE created_at < datetime('now','-24 months')", 'reports'],
  ['email log >24mo', "DELETE FROM email_log WHERE created_at < datetime('now','-24 months')", 'email_log'],
  [`pending gifts >${GIFT_TTL}d expired`, pendingGifts.expiryUpdateSql(GIFT_TTL),
    'premium_gifts', pendingGifts.expiryCountSql(GIFT_TTL)],
];

function defaultDbFile() {
  if (process.env.DB_FILE) return process.env.DB_FILE;
  if (process.env.DATA_DIR) return path.join(process.env.DATA_DIR, 'ayanfe.db');
  return path.join(APP_DIR, 'data', 'ayanfe.db');
}
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run' || a === '--vacuum' || a === '--check') out[a.slice(2)] = true;
    else if (a === '--db' || a.startsWith('--db=')) {
      const v = a === '--db' ? argv[++i] : a.slice(5);
      if (!v || v.startsWith('--')) die('--db needs a value (refusing to guess the production database)');
      out.db = v;
    } else die(`unknown argument "${a}" (usage: maintain.js [--db <file>] [--dry-run] [--vacuum] [--check])`);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const file = path.resolve(args.db || defaultDbFile());
if (!fs.existsSync(file) || !fs.statSync(file).isFile())
  die(`database not found: ${file} (set --db, DB_FILE or DATA_DIR)`);
const db = new DatabaseSync(file);
try {
  db.exec('PRAGMA busy_timeout=30000; PRAGMA journal_mode=WAL;');
  const tables = new Set(db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
  for (const t of ['users', 'couples'])
    if (!tables.has(t)) die(`${file} is not an Ayanfe database (missing table ${t})`);

  const walBefore = fs.existsSync(file + '-wal') ? fs.statSync(file + '-wal').size : 0;
  if (args['dry-run']) {
    for (const [label, sql, table, countSql] of PURGES) {
      if (!tables.has(table)) { console.log(`  ${label}: table missing, skipped`); continue; }
      const n = db.prepare(countSql ||
        sql.replace(/^DELETE/, 'SELECT COUNT(*) n')).get().n;
      console.log(`  would purge ${n} ${label}`);
    }
    console.log(`dry-run: nothing changed (db ${fs.statSync(file).size} bytes, wal ${walBefore} bytes)`);
  } else {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [label, sql, table] of PURGES) {
        if (!tables.has(table)) { console.log(`  ${label}: table missing, skipped`); continue; }
        console.log(`  purged ${db.prepare(sql).run().changes} ${label}`);
      }
      db.exec('COMMIT');
    } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    db.exec('ANALYZE; PRAGMA optimize;');
    const ck = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    if (args.vacuum) { db.exec('VACUUM;'); console.log('  vacuum done'); }
    if (args.check) {
      const rows = db.prepare('PRAGMA quick_check').all().map(r => Object.values(r)[0]);
      if (rows.length !== 1 || rows[0] !== 'ok') die(`quick_check failed: ${rows.slice(0, 5).join('; ')}`);
      console.log('  quick_check ok');
    }
    const walAfter = fs.existsSync(file + '-wal') ? fs.statSync(file + '-wal').size : 0;
    console.log(`maintain ok: ${file}`);
    console.log(`  db ${fs.statSync(file).size} bytes, wal ${walBefore} -> ${walAfter} bytes` +
      (ck && ck.busy ? ' (checkpoint busy: a reader held the WAL; rerun later)' : ''));
  }
} catch (e) { die(e.message); } finally { try { db.close(); } catch {} }
