#!/usr/bin/env node
// Ayanfe SQLite backup / verify / restore — zero dependencies (node:sqlite).
//
// Why this exists: the live DB runs in WAL mode, so copying ayanfe.db alone
// can silently lose everything still in ayanfe.db-wal (or worse, mix a new
// main file with a stale WAL). `backup` uses VACUUM INTO, which produces a
// single consistent snapshot including WAL contents, then verifies it
// (integrity_check + foreign_key_check + row counts + sha256 manifest).
// `restore` verifies the backup first, removes any stale -wal/-shm beside
// the target BEFORE putting the restored file in place, and clears login
// sessions by default so a restore never resurrects old session tokens.
//
// Usage:
//   node scripts/backup.js backup  [--db <file>] [--out <dir>] [--keep N]
//   node scripts/backup.js verify  <backup.db>
//   node scripts/backup.js restore <backup.db> [--to <file>] [--force]
//                                                [--keep-sessions]
//
// Defaults: --db  $DB_FILE, else $DATA_DIR/ayanfe.db, else app/data/ayanfe.db
//           --out app/backups/        --to  same resolution as --db
//
// A backup contains password hashes, letters and care data: it is written
// mode 0600 and must be stored encrypted/off-box by ops (the privacy policy
// promises encrypted backups kept <= 35 days — schedule this nightly, e.g.
// cron: 15 3 * * * cd /app && node scripts/backup.js backup --keep 35,
// then sync app/backups/ to encrypted storage; this script does not encrypt).
// Restore: STOP the app first. Restoring under a running server corrupts
// both copies; --force is your acknowledgement that the app is stopped.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const APP_DIR = path.join(__dirname, '..');
const die = msg => { console.error('backup.js: ' + msg); process.exit(1); };
const sha256File = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sqlQuote = s => "'" + String(s).replace(/'/g, "''") + "'";

function defaultDbFile() {
  if (process.env.DB_FILE) return process.env.DB_FILE;
  if (process.env.DATA_DIR) return path.join(process.env.DATA_DIR, 'ayanfe.db');
  return path.join(APP_DIR, 'data', 'ayanfe.db');
}
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
      else if (['force', 'keep-sessions', 'help'].includes(a.slice(2))) out[a.slice(2)] = true;
      else out[a.slice(2)] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

// Open a DB just to inspect it. Read-only first so verify/backup never
// mutate the source; a WAL file whose -shm is missing can need a writable
// open to recover, so fall back (with a warning) instead of failing.
function openInspect(file, { warnFallback = true } = {}) {
  try { return new DatabaseSync(file, { readOnly: true }); }
  catch (e) {
    if (warnFallback) console.error(`note: read-only open failed (${e.message}); opening read-write`);
    return new DatabaseSync(file);
  }
}
function inspect(file) {
  if (!fs.existsSync(file)) die(`no such file: ${file}`);
  const db = openInspect(file);
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all().map(r => Object.values(r)[0]);
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    const tables = {};
    for (const { name } of db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all())
      tables[name] = db.prepare(`SELECT COUNT(*) n FROM "${name}"`).get().n;
    const userVersion = db.prepare('PRAGMA user_version').get().user_version;
    return { integrity, fkViolations: fk.length, tables, userVersion };
  } finally { db.close(); }
}
function assertHealthy(file, info) {
  if (info.integrity.length !== 1 || info.integrity[0] !== 'ok')
    die(`${file} failed integrity_check: ${info.integrity.slice(0, 5).join('; ')}`);
  if (info.fkViolations) die(`${file} has ${info.fkViolations} foreign-key violations`);
  for (const t of ['users', 'couples'])
    if (!(t in info.tables)) die(`${file} is not an Ayanfe database (missing table ${t})`);
}

function cmdBackup(args) {
  const src = path.resolve(args.db || defaultDbFile());
  if (!fs.existsSync(src)) die(`database not found: ${src} (set --db, DB_FILE or DATA_DIR)`);
  const outDir = path.resolve(args.out || path.join(APP_DIR, 'backups'));
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + 'Z';
  const dest = path.join(outDir, `ayanfe-backup-${stamp}.db`);
  if (fs.existsSync(dest)) die(`refusing to overwrite existing backup: ${dest}`);
  const tmp = dest + '.tmp-' + process.pid;
  // VACUUM INTO = consistent snapshot incl. WAL, safe while the app runs.
  const db = openInspect(src);
  try { db.exec(`VACUUM INTO ${sqlQuote(tmp)}`); }
  finally { db.close(); }
  try {
    fs.chmodSync(tmp, 0o600);
    const info = inspect(tmp);
    assertHealthy(tmp, info);
    fs.renameSync(tmp, dest);
    let appVersion = null;
    try { appVersion = require(path.join(APP_DIR, 'package.json')).version; } catch {}
    const manifest = { kind: 'ayanfe-backup', createdAt: new Date().toISOString(),
      source: path.basename(src), file: path.basename(dest), appVersion,
      bytes: fs.statSync(dest).size, sha256: sha256File(dest),
      userVersion: info.userVersion, tables: info.tables };
    fs.writeFileSync(dest + '.json', JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
    console.log(`backup ok: ${dest}`);
    console.log(`  ${manifest.bytes} bytes, sha256 ${manifest.sha256.slice(0, 16)}…, ` +
      `users=${info.tables.users} couples=${info.tables.couples} ` +
      `letters=${info.tables.letters ?? 0} games=${info.tables.ludo_games ?? 0}`);
    console.log('  contains password hashes + private letters: store encrypted, off-box.');
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  const keep = parseInt(args.keep, 10);
  if (Number.isInteger(keep) && keep > 0) {
    const old = fs.readdirSync(outDir)
      .filter(f => /^ayanfe-backup-.*\.db$/.test(f)).sort().slice(0, -keep);
    for (const f of old) {
      fs.rmSync(path.join(outDir, f), { force: true });
      fs.rmSync(path.join(outDir, f + '.json'), { force: true });
      console.log(`  pruned old backup ${f} (--keep ${keep})`);
    }
  }
}

function verifyBackup(file) {
  const info = inspect(file);
  assertHealthy(file, info);
  const manifestPath = file + '.json';
  if (fs.existsSync(manifestPath)) {
    let m; try { m = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
    catch { die(`manifest is not valid JSON: ${manifestPath}`); }
    if (m.sha256 && m.sha256 !== sha256File(file))
      die(`sha256 mismatch vs manifest — backup is corrupt or tampered: ${file}`);
    if (m.bytes && m.bytes !== fs.statSync(file).size)
      die(`size mismatch vs manifest — backup is corrupt or truncated: ${file}`);
    return { info, manifest: m };
  }
  console.error('note: no manifest beside backup; verified integrity only');
  return { info, manifest: null };
}
function cmdVerify(args) {
  const file = args._[0]; if (!file) die('usage: backup.js verify <backup.db>');
  const { info } = verifyBackup(path.resolve(file));
  console.log(`verify ok: ${file}`);
  console.log('  tables: ' + Object.entries(info.tables).map(([t, n]) => `${t}=${n}`).join(' '));
}

function cmdRestore(args) {
  const src = args._[0] ? path.resolve(args._[0]) : null;
  if (!src) die('usage: backup.js restore <backup.db> [--to <file>] [--force]');
  const target = path.resolve(args.to || defaultDbFile());
  if (src === target) die('backup and target are the same file');
  const { info } = verifyBackup(src); // never restore an unverified file
  if (fs.existsSync(target) && !args.force)
    die(`target exists: ${target}\n  Stop the app, then re-run with --force to replace it.`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.restore-' + process.pid;
  fs.copyFileSync(src, tmp);
  fs.chmodSync(tmp, 0o600);
  if (!args['keep-sessions']) {
    // A restore must not resurrect session/reset tokens from backup time.
    const db = new DatabaseSync(tmp);
    try {
      for (const t of ['sessions', 'password_resets'])
        if (t in info.tables) db.exec(`DELETE FROM ${t}`);
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally { db.close(); }
    for (const s of ['-wal', '-shm', '-journal']) fs.rmSync(tmp + s, { force: true });
  }
  assertHealthy(tmp, inspect(tmp));
  const fd = fs.openSync(tmp, 'r'); fs.fsyncSync(fd); fs.closeSync(fd);
  // Remove stale WAL/SHM/journal beside the target BEFORE the rename: a
  // leftover -wal would replay the OLD database's pages over the restore.
  for (const s of ['-wal', '-shm', '-journal']) fs.rmSync(target + s, { force: true });
  fs.renameSync(tmp, target);
  fs.chmodSync(target, 0o600);
  console.log(`restore ok: ${src} -> ${target}`);
  console.log(`  users=${info.tables.users} couples=${info.tables.couples}` +
    (args['keep-sessions'] ? ' (sessions kept)' : ' (sessions + reset tokens cleared; everyone logs in again)'));
  console.log('  Start the app and check /healthz, then log in as a test couple.');
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._.shift();
try {
  if (cmd === 'backup') cmdBackup(args);
  else if (cmd === 'verify') cmdVerify(args);
  else if (cmd === 'restore') cmdRestore(args);
  else {
    console.log('usage:\n  node scripts/backup.js backup [--db <file>] [--out <dir>] [--keep N]\n' +
      '  node scripts/backup.js verify <backup.db>\n' +
      '  node scripts/backup.js restore <backup.db> [--to <file>] [--force] [--keep-sessions]');
    process.exit(cmd ? 1 : 0);
  }
} catch (e) { die(e.message); }
