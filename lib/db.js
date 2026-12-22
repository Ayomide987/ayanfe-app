// SQLite via Node's built-in node:sqlite (zero dependencies).
// Postgres-ready: all SQL is standard and isolated here; set DATABASE_URL in
// production and swap this module for a pg-backed implementation with the
// same schema (see README "Deploy"). Locally SQLite is the fallback/default.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs'), path = require('path');
function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    pass TEXT NOT NULL, city TEXT, country TEXT, tz TEXT DEFAULT 'Africa/Lagos', lat REAL, lon REAL,
    special_name TEXT, couple_id INTEGER, premium_until TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS couples(id INTEGER PRIMARY KEY, start_date TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS invites(code TEXT PRIMARY KEY, from_user INTEGER NOT NULL, used_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, csrf TEXT NOT NULL, expires TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS daily_answers(id INTEGER PRIMARY KEY, couple_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    day TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, UNIQUE(couple_id,user_id,day));
  CREATE TABLE IF NOT EXISTS goals(id INTEGER PRIMARY KEY, couple_id INTEGER NOT NULL, category TEXT, title TEXT NOT NULL,
    target TEXT, created_by INTEGER, done INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS goal_checkins(id INTEGER PRIMARY KEY, goal_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    progress INTEGER NOT NULL, note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS weekly_reviews(id INTEGER PRIMARY KEY, couple_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    grateful TEXT, hard TEXT, hopeful TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS date_plans(id INTEGER PRIMARY KEY, couple_id INTEGER NOT NULL, title TEXT NOT NULL, place TEXT,
    when_at TEXT, budget REAL, currency TEXT DEFAULT 'NGN', note TEXT, created_by INTEGER);
  CREATE TABLE IF NOT EXISTS letters(id INTEGER PRIMARY KEY, slug TEXT UNIQUE NOT NULL, creator_id INTEGER NOT NULL,
    template TEXT, title TEXT NOT NULL, intro TEXT, body TEXT, questions TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS letter_answers(id INTEGER PRIMARY KEY, letter_id INTEGER NOT NULL, answers TEXT NOT NULL,
    from_name TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS ludo_games(id INTEGER PRIMARY KEY, couple_id INTEGER NOT NULL, p0 INTEGER NOT NULL, p1 INTEGER NOT NULL,
    state TEXT NOT NULL, taunts TEXT DEFAULT '[]', updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS care_settings(user_id INTEGER PRIMARY KEY, sharing TEXT DEFAULT 'private', cycle_len INTEGER DEFAULT 28, period_len INTEGER DEFAULT 5);
  CREATE TABLE IF NOT EXISTS care_logs(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, start_date TEXT NOT NULL, note TEXT);
  CREATE TABLE IF NOT EXISTS premium_gifts(id INTEGER PRIMARY KEY, couple_id INTEGER, kind TEXT NOT NULL DEFAULT 'gift',
    payer_id INTEGER NOT NULL, recipient_id INTEGER, plan TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT DEFAULT 'NGN',
    message TEXT, reveal TEXT DEFAULT 'surprise', renewal TEXT DEFAULT 'payer',
    status TEXT NOT NULL DEFAULT 'pending_payment', provider TEXT, provider_ref TEXT,
    starts_at TEXT, expires_at TEXT, seen_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, paid_at TEXT);
  CREATE TABLE IF NOT EXISTS contributions(id INTEGER PRIMARY KEY, couple_id INTEGER NOT NULL, payer_id INTEGER NOT NULL,
    kind TEXT NOT NULL, ref_id INTEGER NOT NULL, amount REAL NOT NULL, currency TEXT DEFAULT 'NGN', note TEXT,
    status TEXT NOT NULL DEFAULT 'pledged', created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
  // migrations for existing databases (manual location)
  const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  if (!cols.includes('region')) db.exec('ALTER TABLE users ADD COLUMN region TEXT');
  if (!cols.includes('currency')) db.exec("ALTER TABLE users ADD COLUMN currency TEXT DEFAULT 'NGN'");
  // country -> state -> city picker (lib/geo.js): country code, state,
  // dataset id and how the place was chosen. city/region/country/tz/currency
  // and lat/lon already exist; region is kept in sync with state.
  for (const [col, def] of [['country_code', 'TEXT'], ['state', 'TEXT'],
      ['geo_id', 'INTEGER'], ['location_source', "TEXT DEFAULT 'picker'"]])
    if (!cols.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def}`);
  // Backfill existing rows from the dataset where the stored city+country
  // match exactly one known place. Only fills gaps: a user's own tz/currency
  // and any manual entry (no coordinates) are never overwritten. Manual rows
  // are recognisable by city set + lat NULL + no geo_id after first run, so
  // only rows that already have coordinates (old listed cities) or a country
  // code still missing AND coordinates present are touched.
  try {
    const Geo = require('./geo');
    const rows = db.prepare(
      'SELECT id,city,country,region,lat,lon FROM users WHERE country_code IS NULL AND city IS NOT NULL AND lat IS NOT NULL').all();
    const upd = db.prepare(`UPDATE users SET country_code=?,state=?,geo_id=?,
      region=COALESCE(region,?) WHERE id=?`);
    for (const r of rows) {
      const res = Geo.resolveCity({ city: r.city, country: r.country, state: r.region || undefined });
      let c = res.city || Geo.resolveCity({ city: r.city, country: r.country }).city || null;
      if (!c) { const legacy = Geo.resolveLegacyCity(r.city);
        if (legacy && Geo.findCountry(r.country)?.code === legacy.countryCode) c = legacy; }
      if (c) upd.run(c.countryCode, c.state, c.id, c.state, r.id);
    }
  } catch (e) { console.error('[ayanfe] location backfill skipped:', e.message); }
  db.exec(`CREATE TABLE IF NOT EXISTS memories(id INTEGER PRIMARY KEY, couple_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'game', title TEXT NOT NULL, body TEXT, game_id INTEGER,
    created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  db.exec(`CREATE TABLE IF NOT EXISTS password_resets(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    expires TEXT NOT NULL, used_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS push_subscriptions(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL,
    endpoint TEXT NOT NULL, keys_json TEXT, platform TEXT DEFAULT 'web',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,endpoint))`);
  if (!cols.includes('age_confirmed_at')) db.exec('ALTER TABLE users ADD COLUMN age_confirmed_at TEXT');
  // Safety: in-app reports (stored server-side for review) + blocks.
  // A block row is directional (blocker -> blocked) but reconnect checks
  // test BOTH directions, so neither side can re-pair with the other.
  db.exec(`CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,
    reporter_id INTEGER, reported_user_id INTEGER, couple_id INTEGER,
    target_type TEXT NOT NULL DEFAULT 'partner', reason TEXT NOT NULL,
    details TEXT, status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS blocks(blocker_id INTEGER NOT NULL,
    blocked_id INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(blocker_id,blocked_id))`);
  // contributions.couple_id must be nullable so unlink can detach pledge
  // records from a dissolved couple without deleting the payer's history.
  const contrib = db.prepare('PRAGMA table_info(contributions)').all()
    .find(c => c.name === 'couple_id');
  if (contrib && contrib.notnull) db.exec(`
    CREATE TABLE contributions_new(id INTEGER PRIMARY KEY, couple_id INTEGER, payer_id INTEGER NOT NULL,
      kind TEXT NOT NULL, ref_id INTEGER NOT NULL, amount REAL NOT NULL, currency TEXT DEFAULT 'NGN',
      note TEXT, status TEXT NOT NULL DEFAULT 'pledged', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO contributions_new SELECT * FROM contributions;
    DROP TABLE contributions; ALTER TABLE contributions_new RENAME TO contributions;`);
  const icols = db.prepare('PRAGMA table_info(invites)').all().map(c => c.name);
  if (!icols.includes('expires_at')) db.exec('ALTER TABLE invites ADD COLUMN expires_at TEXT');
  const gcols = db.prepare('PRAGMA table_info(ludo_games)').all().map(c => c.name);
  for (const [col,def] of [['stake','TEXT'],['status',"TEXT DEFAULT 'playing'"],['winner_id','INTEGER'],
      ['score','TEXT'],['moments',"TEXT DEFAULT '[]'"],['finished_at','TEXT'],['rematch_of','INTEGER'],
      ['rematch_by','INTEGER'],['rematch_stake','TEXT'],['rematch_loser_first','INTEGER DEFAULT 1']])
    if (!gcols.includes(col)) db.exec(`ALTER TABLE ludo_games ADD COLUMN ${col} ${def}`);
  const lcols = db.prepare('PRAGMA table_info(letters)').all().map(c => c.name);
  if (!lcols.includes('closed_at')) db.exec('ALTER TABLE letters ADD COLUMN closed_at TEXT');
  // A provider reference can activate at most one gift; a finished game can
  // be saved as a memory at most once. Guarded: legacy duplicates must not
  // stop boot (server-side checks still enforce both).
  try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_gifts_provider_ref
    ON premium_gifts(provider_ref) WHERE provider_ref IS NOT NULL`); }
  catch (e) { console.error('[ayanfe] provider_ref unique index skipped:', e.message); }
  try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_memories_game
    ON memories(game_id) WHERE game_id IS NOT NULL`); }
  catch (e) { console.error('[ayanfe] memories unique index skipped:', e.message); }
  return db;
}
module.exports = { openDb };
