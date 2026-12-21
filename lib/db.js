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
  db.exec(`CREATE TABLE IF NOT EXISTS memories(id INTEGER PRIMARY KEY, couple_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'game', title TEXT NOT NULL, body TEXT, game_id INTEGER,
    created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  const gcols = db.prepare('PRAGMA table_info(ludo_games)').all().map(c => c.name);
  for (const [col,def] of [['stake','TEXT'],['status',"TEXT DEFAULT 'playing'"],['winner_id','INTEGER'],
      ['score','TEXT'],['moments',"TEXT DEFAULT '[]'"],['finished_at','TEXT'],['rematch_of','INTEGER'],
      ['rematch_by','INTEGER'],['rematch_stake','TEXT'],['rematch_loser_first','INTEGER DEFAULT 1']])
    if (!gcols.includes(col)) db.exec(`ALTER TABLE ludo_games ADD COLUMN ${col} ${def}`);
  return db;
}
module.exports = { openDb };
