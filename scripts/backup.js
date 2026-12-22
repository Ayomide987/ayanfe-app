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
process.umask(0o077); // backups/tmp copies are never group/world-readable

const APP_DIR = path.join(__dirname, '..');
const SUPPORTED_USER_VERSION = 3; // keep in sync with lib/db.js SCHEMA_VERSION
// Tables present since the first shipped schema. A backup missing any of
// these is not an Ayanfe database (verify used to accept any SQLite file
// with empty users+couples tables, and restore would wipe real data).
const CORE_TABLES = ['users', 'couples', 'invites', 'sessions', 'daily_answers',
  'goals', 'goal_checkins', 'weekly_reviews', 'date_plans', 'letters',
  'letter_answers', 'ludo_games', 'care_settings', 'care_logs',
  'premium_gifts', 'contributions'];
const die = msg => { console.error('backup.js: ' + msg); process.exit(1); };
// Streamed hash: readFileSync of a multi-GB database would OOM the box.
function sha256File(f) {
  const h = crypto.createHash('sha256'), fd = fs.openSync(f, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  try { let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0)
    h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return h.digest('hex');
}
function fsyncFile(f) { const fd = fs.openSync(f, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function fsyncDir(d) { try { const fd = fs.openSync(d, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch {} }
const sqlQuote = s => "'" + String(s).replace(/'/g, "''") + "'";

function defaultDbFile() {
  if (process.env.DB_FILE) return process.env.DB_FILE;
  if (process.env.DATA_DIR) return path.join(process.env.DATA_DIR, 'ayanfe.db');
  return path.join(APP_DIR, 'data', 'ayanfe.db');
}
// Strict parsing: an unknown flag or a missing value used to be silently
// ignored — `backup --db` (value forgotten) backed up the PRODUCTION
// default, `restore x --to` would restore over it, `--keep banana`
// silently never pruned (backups past the 35-day privacy promise).
const FLAGS = { backup: { value: ['db', 'out', 'keep'], bool: [] },
  verify: { value: [], bool: [] },
  restore: { value: ['to'], bool: ['force', 'keep-sessions'] } };
function parseArgs(cmd, argv) {
  const spec = FLAGS[cmd]; if (!spec) return { _: argv };
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const eq = a.indexOf('='), name = eq > 0 ? a.slice(2, eq) : a.slice(2);
    if (spec.bool.includes(name)) {
      if (eq > 0) die(`--${name} takes no value`);
      out[name] = true;
    } else if (spec.value.includes(name)) {
      const v = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (v === undefined || v === '' || v.startsWith('--'))
        die(`--${name} needs a value (refusing to guess — the default is the production database)`);
      out[name] = v;
    } else die(`unknown flag --${name} for "${cmd}" (typo? refusing to guess)`);
  }
  return out;
}

// Open a DB just to inspect it. Read-only first so verify/backup never
// mutate the source; a WAL file whose -shm is missing can need a writable
// open to recover, so fall back (with a warning) instead of failing.
function openInspect(file, { warnFallback = true } = {}) {
  let db;
  try { db = new DatabaseSync(file, { readOnly: true }); }
  catch (e) {
    if (warnFallback) console.error(`note: read-only open failed (${e.message}); opening read-write`);
    db = new DatabaseSync(file);
  }
  try { db.exec('PRAGMA busy_timeout=30000'); } catch {}
  return db;
}
function inspect(file) {
  if (!fs.existsSync(file)) die(`no such file: ${file}`);
  if (!fs.statSync(file).isFile()) die(`not a file: ${file}`);
  const db = openInspect(file);
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all().map(r => Object.values(r)[0]);
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    const tables = {};
    for (const { name } of db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all())
      tables[name] = db.prepare(`SELECT COUNT(*) n FROM "${String(name).replace(/"/g, '""')}"`).get().n;
    const userCols = 'users' in tables
      ? db.prepare('PRAGMA table_info(users)').all().map(c => c.name) : [];
    const userVersion = db.prepare('PRAGMA user_version').get().user_version;
    return { integrity, fkViolations: fk.length, tables, userVersion, userCols };
  } finally { db.close(); }
}
function assertHealthy(file, info) {
  if (info.integrity.length !== 1 || info.integrity[0] !== 'ok')
    die(`${file} failed integrity_check: ${info.integrity.slice(0, 5).join('; ')}`);
  if (info.fkViolations) die(`${file} has ${info.fkViolations} foreign-key violations`);
  const missing = CORE_TABLES.filter(t => !(t in info.tables));
  if (missing.length)
    die(`${file} is not an Ayanfe database (missing tables: ${missing.join(', ')})`);
  for (const c of ['id', 'email', 'pass'])
    if (!info.userCols.includes(c))
      die(`${file} is not an Ayanfe database (users.${c} missing)`);
  if (info.userVersion > SUPPORTED_USER_VERSION)
    die(`${file} has schema version ${info.userVersion}, newer than this code supports ` +
      `(${SUPPORTED_USER_VERSION}); deploy the newer code before restoring it`);
}

function cmdBackup(args) {
  if (args.keep !== undefined && !/^[1-9]\d*$/.test(args.keep))
    die(`--keep must be a positive integer, got "${args.keep}" (refusing to silently skip pruning)`);
  const src = path.resolve(args.db || defaultDbFile());
  if (!fs.existsSync(src)) die(`database not found: ${src} (set --db, DB_FILE or DATA_DIR)`);
  if (!fs.statSync(src).isFile()) die(`database path is not a file: ${src}`);
  const outDir = path.resolve(args.out || path.join(APP_DIR, 'backups'));
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  // Millisecond stamp + pid: cron and a manual run in the same second used
  // to collide and one backup simply never happened.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace(/Z$/, '') + `-${process.pid}Z`;
  const dest = path.join(outDir, `ayanfe-backup-${stamp}.db`);
  if (fs.existsSync(dest)) die(`refusing to overwrite existing backup: ${dest}`);
  const tmp = dest + '.tmp';
  fs.rmSync(tmp, { force: true });
  // Pre-create owner-only: VACUUM INTO accepts an existing EMPTY file, so
  // the snapshot is never world-readable even for the seconds it is written.
  fs.writeFileSync(tmp, '', { mode: 0o600 });
  // VACUUM INTO = consistent snapshot incl. WAL, safe while the app runs.
  const db = openInspect(src);
  try { db.exec(`VACUUM INTO ${sqlQuote(tmp)}`); }
  finally { db.close(); }
  try {
    fs.chmodSync(tmp, 0o600);
    const info = inspect(tmp);
    assertHealthy(tmp, info);
    fsyncFile(tmp);
    fs.renameSync(tmp, dest);
    fsyncDir(outDir);
    let appVersion = null;
    try { appVersion = require(path.join(APP_DIR, 'package.json')).version; } catch {}
    const manifest = { kind: 'ayanfe-backup', createdAt: new Date().toISOString(),
      source: path.basename(src), file: path.basename(dest), appVersion,
      bytes: fs.statSync(dest).size, sha256: sha256File(dest),
      userVersion: info.userVersion, tables: info.tables };
    fs.writeFileSync(dest + '.json', JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
    fsyncFile(dest + '.json'); fsyncDir(outDir);
    console.log(`backup ok: ${dest}`);
    console.log(`  ${manifest.bytes} bytes, sha256 ${manifest.sha256.slice(0, 16)}…, ` +
      `users=${info.tables.users} couples=${info.tables.couples} ` +
      `letters=${info.tables.letters ?? 0} games=${info.tables.ludo_games ?? 0}`);
    console.log('  contains password hashes + private letters: store encrypted, off-box.');
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  // A crashed backup leaves a full DB copy in *.db.tmp — sweep those too,
  // or they outlive the 35-day retention promise invisibly.
  for (const f of fs.readdirSync(outDir))
    if (/^ayanfe-backup-.*\.db\.tmp$/.test(f)) {
      fs.rmSync(path.join(outDir, f), { force: true });
      console.log(`  removed stale partial backup ${f}`);
    }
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
    // A manifest that lost its hash/size (tamper or truncation) used to
    // verify clean because the checks were conditional on the fields.
    if (m.kind !== 'ayanfe-backup' || !/^[0-9a-f]{64}$/.test(m.sha256 || '') ||
        !Number.isInteger(m.bytes) || m.bytes <= 0)
      die(`manifest is incomplete (kind/sha256/bytes) — refusing to trust it: ${manifestPath}`);
    if (m.file && m.file !== path.basename(file))
      die(`manifest describes ${m.file}, not ${path.basename(file)} — wrong manifest beside backup`);
    if (m.sha256 !== sha256File(file))
      die(`sha256 mismatch vs manifest — backup is corrupt or tampered: ${file}`);
    if (m.bytes !== fs.statSync(file).size)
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
  const real = p => { try { return fs.realpathSync(p); } catch { return p; } };
  if (real(src) === real(target)) die('backup and target are the same file');
  if (fs.existsSync(target) && !fs.statSync(target).isFile())
    die(`target exists and is not a file: ${target}`);
  const { info } = verifyBackup(src); // never restore an unverified file
  if (fs.existsSync(target) && !args.force)
    die(`target exists: ${target}\n  Stop the app, then re-run with --force to replace it.`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + '.restore-' + process.pid;
  fs.copyFileSync(src, tmp);
  fs.chmodSync(tmp, 0o600);
  if (!args['keep-sessions']) {
    // A restore must not resurrect session/reset tokens — or unused invite
    // codes, which are bearer credentials to join someone's couple — from
    // backup time.
    const db = new DatabaseSync(tmp);
    try {
      for (const t of ['sessions', 'password_resets'])
        if (t in info.tables) db.exec(`DELETE FROM ${t}`);
      if ('invites' in info.tables) db.exec('DELETE FROM invites WHERE used_by IS NULL');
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
  fsyncDir(path.dirname(target)); // the rename itself must survive a crash
  console.log(`restore ok: ${src} -> ${target}`);
  console.log(`  users=${info.tables.users} couples=${info.tables.couples}` +
    (args['keep-sessions'] ? ' (sessions kept)' : ' (sessions + reset tokens cleared; everyone logs in again)'));
  console.log('  Start the app and check /healthz, then log in as a test couple.');
}

const cmd = process.argv[2];
const args = parseArgs(cmd, process.argv.slice(3));
try {
  if (cmd === 'backup') {
    if (args._.length) die(`backup takes no positional arguments (got: ${args._.join(' ')})`);
    cmdBackup(args);
  } else if (cmd === 'verify') {
    if (args._.length !== 1) die('usage: backup.js verify <backup.db>');
    cmdVerify(args);
  } else if (cmd === 'restore') {
    if (args._.length !== 1) die('usage: backup.js restore <backup.db> [--to <file>] [--force]');
    cmdRestore(args);
  }
  else {
    console.log('usage:\n  node scripts/backup.js backup [--db <file>] [--out <dir>] [--keep N]\n' +
      '  node scripts/backup.js verify <backup.db>\n' +
      '  node scripts/backup.js restore <backup.db> [--to <file>] [--force] [--keep-sessions]');
    process.exit(cmd ? 1 : 0);
  }
} catch (e) { die(e.message); }
