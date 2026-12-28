// Data layer. Production: Postgres (Supabase) via DATABASE_URL + pg pool.
// Local/tests: SQLite via Node's built-in node:sqlite, same async interface
// (openDatabase below). openDb() is the raw synchronous SQLite opener kept
// for backup/migration tooling and schema tests.
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs'), path = require('path');
const SCHEMA_VERSION = 7; // v7: couple_games (cards + words) + memories.game_ref // keep in sync with scripts/backup.js
function openDb(file) {
  let db;
  try {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  // busy_timeout: a second process (deploy overlap, backup, seed) waits for
  // the write lock instead of failing requests with SQLITE_BUSY. Schema +
  // migrations run in one IMMEDIATE transaction so concurrent boots
  // serialize instead of racing ALTER TABLE into duplicate-column crashes.
  // synchronous=NORMAL (WAL default): a power cut can lose the last commits
  // but never corrupts; backups are the recovery story (README "Deploy").
  db.exec('PRAGMA busy_timeout=5000;');
  // Refuse a database from a NEWER schema (deploy rollback / restored
  // future backup): migrating it with old code silently downgraded
  // user_version and could corrupt data the new code wrote. Checked
  // BEFORE journal_mode=WAL so a refused file is left byte-untouched.
  const uv = db.prepare('PRAGMA user_version').get().user_version;
  if (uv > SCHEMA_VERSION) throw new Error(
    `database schema version ${uv} is newer than this code supports (${SCHEMA_VERSION}); ` +
    'deploy the newer code or restore an older backup — refusing to open');
  // Same for incompatible pre-existing objects (full check repeats inside
  // the migration transaction below).
  for (const { name, type } of db.prepare(
      "SELECT name,type FROM sqlite_master WHERE type!='table' AND name IN ('users','couples','invites','sessions'," +
      "'daily_answers','goals','goal_checkins','weekly_reviews','date_plans','letters','letter_answers'," +
      "'ludo_games','care_settings','care_logs','premium_gifts','contributions','memories'," +
      "'password_resets','push_subscriptions','reports','blocks','email_preferences','email_log','founding_couples','admin_notifications','support_requests','couple_games')").all())
    throw new Error(`existing ${type} named "${name}" blocks the Ayanfe schema; rename/drop it or restore a real backup`);
  const preUsers = db.prepare('PRAGMA table_info(users)').all();
  if (preUsers.length && !preUsers.some(c => c.name === 'id'))
    throw new Error('existing users table has no id column — not an Ayanfe database (or a pre-release schema); restore a real backup');
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
  PRAGMA journal_size_limit=67108864; PRAGMA cache_size=-8000; PRAGMA temp_store=MEMORY;`);
  db.exec(`BEGIN IMMEDIATE;
  CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
    pass TEXT NOT NULL, city TEXT, country TEXT, tz TEXT DEFAULT 'Africa/Lagos', lat REAL, lon REAL,
    special_name TEXT, couple_id INTEGER, premium_until TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS couples(id INTEGER PRIMARY KEY AUTOINCREMENT, start_date TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS invites(code TEXT PRIMARY KEY, from_user INTEGER NOT NULL, used_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, csrf TEXT NOT NULL, expires TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS daily_answers(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    day TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, UNIQUE(couple_id,user_id,day));
  CREATE TABLE IF NOT EXISTS goals(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER NOT NULL, category TEXT, title TEXT NOT NULL,
    target TEXT, created_by INTEGER, done INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS goal_checkins(id INTEGER PRIMARY KEY AUTOINCREMENT, goal_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    progress INTEGER NOT NULL, note TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS weekly_reviews(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    grateful TEXT, hard TEXT, hopeful TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS date_plans(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER NOT NULL, title TEXT NOT NULL, place TEXT,
    when_at TEXT, budget REAL, currency TEXT DEFAULT 'NGN', note TEXT, created_by INTEGER);
  CREATE TABLE IF NOT EXISTS letters(id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, creator_id INTEGER NOT NULL,
    template TEXT, title TEXT NOT NULL, intro TEXT, body TEXT, questions TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS letter_answers(id INTEGER PRIMARY KEY AUTOINCREMENT, letter_id INTEGER NOT NULL, answers TEXT NOT NULL,
    from_name TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS ludo_games(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER NOT NULL, p0 INTEGER NOT NULL, p1 INTEGER NOT NULL,
    state TEXT NOT NULL, taunts TEXT DEFAULT '[]', updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS couple_games(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER NOT NULL,
    kind TEXT NOT NULL, p0 INTEGER NOT NULL, p1 INTEGER NOT NULL, state TEXT NOT NULL,
    taunts TEXT DEFAULT '[]', stake TEXT, status TEXT DEFAULT 'playing', winner_id INTEGER,
    score TEXT, moments TEXT DEFAULT '[]', finished_at TEXT, rematch_of INTEGER,
    rematch_by INTEGER, rematch_stake TEXT, rematch_loser_first INTEGER DEFAULT 1,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS care_settings(user_id INTEGER PRIMARY KEY, sharing TEXT DEFAULT 'private', cycle_len INTEGER DEFAULT 28, period_len INTEGER DEFAULT 5);
  CREATE TABLE IF NOT EXISTS care_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, start_date TEXT NOT NULL, note TEXT);
  CREATE TABLE IF NOT EXISTS premium_gifts(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER, kind TEXT NOT NULL DEFAULT 'gift',
    payer_id INTEGER, recipient_id INTEGER, plan TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT DEFAULT 'NGN',
    message TEXT, reveal TEXT DEFAULT 'surprise', renewal TEXT DEFAULT 'payer',
    status TEXT NOT NULL DEFAULT 'pending_payment', provider TEXT, provider_ref TEXT, gateway_ref TEXT,
    starts_at TEXT, expires_at TEXT, seen_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, paid_at TEXT, refunded_at TEXT);
  CREATE TABLE IF NOT EXISTS contributions(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER NOT NULL, payer_id INTEGER NOT NULL,
    kind TEXT NOT NULL, ref_id INTEGER NOT NULL, amount REAL NOT NULL, currency TEXT DEFAULT 'NGN', note TEXT,
    status TEXT NOT NULL DEFAULT 'pledged', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS founding_couples(couple_id INTEGER PRIMARY KEY,
    rank INTEGER NOT NULL UNIQUE, gift_id INTEGER UNIQUE, payer_id INTEGER,
    lock_amount INTEGER NOT NULL DEFAULT 10000, lock_currency TEXT NOT NULL DEFAULT 'NGN',
    status TEXT NOT NULL DEFAULT 'active', awarded_at TEXT DEFAULT CURRENT_TIMESTAMP,
    lock_lost_at TEXT, roll_call_opt_in INTEGER NOT NULL DEFAULT 0,
    roll_call_name TEXT, roll_call_updated_by INTEGER);`);
  // Schema sanity: an incompatible pre-existing object (a VIEW named users,
  // a users table with no id, a legacy NOT NULL column with no default)
  // used to boot "fine" then 500 per-request. Fail at boot, naming the
  // problem, while the transaction can still roll back untouched.
  for (const { name, type } of db.prepare(
      "SELECT name,type FROM sqlite_master WHERE name IN ('users','couples','invites','sessions'," +
      "'daily_answers','goals','goal_checkins','weekly_reviews','date_plans','letters','letter_answers'," +
      "'ludo_games','care_settings','care_logs','premium_gifts','contributions','memories'," +
      "'password_resets','push_subscriptions','reports','blocks','email_preferences','email_log','founding_couples','admin_notifications','support_requests','couple_games')").all())
    if (type !== 'table') throw new Error(`existing ${type} named "${name}" blocks the Ayanfe schema; rename/drop it or restore a real backup`);
  if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'id'))
    throw new Error('existing users table has no id column — not an Ayanfe database (or a pre-release schema); restore a real backup');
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
  db.exec(`CREATE TABLE IF NOT EXISTS admin_notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL, dedupe_key TEXT NOT NULL UNIQUE, summary TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}', email_status TEXT NOT NULL DEFAULT 'pending',
    read_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS support_requests(id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER, category TEXT NOT NULL DEFAULT 'general', subject TEXT NOT NULL,
    message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  db.exec(`CREATE TABLE IF NOT EXISTS memories(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'game', title TEXT NOT NULL, body TEXT, game_id INTEGER,
    created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
  const memCols = db.prepare('PRAGMA table_info(memories)').all().map(c => c.name);
  if (!memCols.includes('game_ref')) db.exec('ALTER TABLE memories ADD COLUMN game_ref TEXT');
  try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_memories_game_ref
    ON memories(game_ref) WHERE game_ref IS NOT NULL`); }
  catch (e) { console.error('[ayanfe] memories game_ref index skipped:', e.message); }
  db.exec(`CREATE TABLE IF NOT EXISTS password_resets(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
    expires TEXT NOT NULL, used_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS push_subscriptions(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
    endpoint TEXT NOT NULL, keys_json TEXT, platform TEXT DEFAULT 'web',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,endpoint))`);
  if (!cols.includes('age_confirmed_at')) db.exec('ALTER TABLE users ADD COLUMN age_confirmed_at TEXT');
  // Safety: in-app reports (stored server-side for review) + blocks.
  // A block row is directional (blocker -> blocked) but reconnect checks
  // test BOTH directions, so neither side can re-pair with the other.
  db.exec(`CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id INTEGER, reported_user_id INTEGER, couple_id INTEGER,
    target_type TEXT NOT NULL DEFAULT 'partner', reason TEXT NOT NULL,
    details TEXT, status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS blocks(blocker_id INTEGER NOT NULL,
    blocked_id INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(blocker_id,blocked_id))`);
  // Email automation (lib/email-automation.js): per-user consent by
  // category + a dedupe/send log. Defaults are NDPA/GDPR-safe: lifecycle
  // OFF until explicit opt-in, nudges ON (core-product reminders, one-click
  // unsubscribe), care OFF until explicit consent. Transactional mail is
  // not stored here — it always sends (account/payment service mail).
  // email_log stores NO recipient address or body, only kind/category/
  // dedupe key/status, so the log itself is not a privacy liability.
  db.exec(`CREATE TABLE IF NOT EXISTS email_preferences(user_id INTEGER PRIMARY KEY,
    lifecycle INTEGER NOT NULL DEFAULT 0, nudges INTEGER NOT NULL DEFAULT 1,
    care INTEGER NOT NULL DEFAULT 0, lifecycle_consent_at TEXT,
    care_consent_at TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS email_log(id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER, kind TEXT NOT NULL, category TEXT NOT NULL,
    dedupe_key TEXT, status TEXT NOT NULL DEFAULT 'sending',
    provider TEXT, error TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    sent_at TEXT)`);
  // No double-send: a dedupe key can be claimed once while 'sending' or
  // 'sent'. A 'failed' row frees the key so the next scheduler run retries.
  try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_email_log_dedupe
    ON email_log(dedupe_key) WHERE dedupe_key IS NOT NULL AND status IN ('sending','sent')`); }
  catch (e) { console.error('[ayanfe] email_log dedupe index skipped:', e.message); }
  // contributions.couple_id must be nullable so unlink can detach pledge
  // records from a dissolved couple without deleting the payer's history.
  const contrib = db.prepare('PRAGMA table_info(contributions)').all()
    .find(c => c.name === 'couple_id');
  if (contrib && contrib.notnull) {
    // Column-filtered copy (like premium_gifts below): a minimal old table
    // missing currency/note/status/created_at used to crash boot here with
    // "no such column" before the generic migration could add them.
    const have = ['id','couple_id','payer_id','kind','ref_id','amount','currency','note','status','created_at']
      .filter(c => db.prepare('PRAGMA table_info(contributions)').all().some(x => x.name === c));
    db.exec(`
    DROP TABLE IF EXISTS contributions_new;
    CREATE TABLE contributions_new(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER, payer_id INTEGER NOT NULL,
      kind TEXT NOT NULL, ref_id INTEGER NOT NULL, amount REAL NOT NULL, currency TEXT DEFAULT 'NGN',
      note TEXT, status TEXT NOT NULL DEFAULT 'pledged', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO contributions_new(${have.join(',')}) SELECT ${have.join(',')} FROM contributions;
    DROP TABLE contributions; ALTER TABLE contributions_new RENAME TO contributions;`);
  }
  const icols = db.prepare('PRAGMA table_info(invites)').all().map(c => c.name);
  if (!icols.includes('expires_at')) db.exec('ALTER TABLE invites ADD COLUMN expires_at TEXT');
  const gcols = db.prepare('PRAGMA table_info(ludo_games)').all().map(c => c.name);
  for (const [col,def] of [['stake','TEXT'],['status',"TEXT DEFAULT 'playing'"],['winner_id','INTEGER'],
      ['score','TEXT'],['moments',"TEXT DEFAULT '[]'"],['finished_at','TEXT'],['rematch_of','INTEGER'],
      ['rematch_by','INTEGER'],['rematch_stake','TEXT'],['rematch_loser_first','INTEGER DEFAULT 1']])
    if (!gcols.includes(col)) db.exec(`ALTER TABLE ludo_games ADD COLUMN ${col} ${def}`);
  const lcols = db.prepare('PRAGMA table_info(letters)').all().map(c => c.name);
  if (!lcols.includes('closed_at')) db.exec('ALTER TABLE letters ADD COLUMN closed_at TEXT');
  // Squad: gateway_ref (Squad's own ref, needed to initiate refunds) and
  // refunded_at (revocation stamp) — added before their unique index below.
  const pgcols = db.prepare('PRAGMA table_info(premium_gifts)').all().map(c => c.name);
  for (const col of ['gateway_ref', 'refunded_at'])
    if (!pgcols.includes(col)) db.exec(`ALTER TABLE premium_gifts ADD COLUMN ${col} TEXT`);
  // A provider reference can activate at most one gift; a finished game can
  // be saved as a memory at most once. Guarded: legacy duplicates must not
  // stop boot (server-side checks still enforce both).
  try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_gifts_provider_ref
    ON premium_gifts(provider_ref) WHERE provider_ref IS NOT NULL`); }
  catch (e) { console.error('[ayanfe] provider_ref unique index skipped:', e.message); }
  try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_gifts_gateway_ref
    ON premium_gifts(gateway_ref) WHERE gateway_ref IS NOT NULL`); }
  catch (e) { console.error('[ayanfe] gateway_ref unique index skipped:', e.message); }
  try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_memories_game
    ON memories(game_id) WHERE game_id IS NOT NULL`); }
  catch (e) { console.error('[ayanfe] memories unique index skipped:', e.message); }
  // One care log per user per start date, enforced by the DB not just the
  // check-then-insert in the handler. Guarded for legacy duplicates.
  try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_care_logs_user_day
    ON care_logs(user_id,start_date)`); }
  catch (e) { console.error('[ayanfe] care_logs unique index skipped:', e.message); }

  // premium_gifts.payer_id must be nullable: account deletion anonymises
  // the payment ledger instead of deleting financial records.
  const giftPayer = db.prepare('PRAGMA table_info(premium_gifts)').all()
    .find(c => c.name === 'payer_id');
  if (giftPayer && giftPayer.notnull) {
    const gcols2 = db.prepare('PRAGMA table_info(premium_gifts)').all().map(c=>c.name);
    const want = ['id','couple_id','kind','payer_id','recipient_id','plan','amount','currency','message','reveal','renewal','status','provider','provider_ref','gateway_ref','starts_at','expires_at','seen_at','created_at','paid_at','refunded_at'];
    const have = want.filter(c=>gcols2.includes(c));
    db.exec(`DROP TABLE IF EXISTS premium_gifts_new;
      CREATE TABLE premium_gifts_new(id INTEGER PRIMARY KEY AUTOINCREMENT, couple_id INTEGER, kind TEXT NOT NULL DEFAULT 'gift',
        payer_id INTEGER, recipient_id INTEGER, plan TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT DEFAULT 'NGN',
        message TEXT, reveal TEXT DEFAULT 'surprise', renewal TEXT DEFAULT 'payer',
        status TEXT NOT NULL DEFAULT 'pending_payment', provider TEXT, provider_ref TEXT, gateway_ref TEXT,
        starts_at TEXT, expires_at TEXT, seen_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, paid_at TEXT, refunded_at TEXT);
      INSERT INTO premium_gifts_new(${have.join(',')}) SELECT ${have.join(',')} FROM premium_gifts;
      DROP TABLE premium_gifts; ALTER TABLE premium_gifts_new RENAME TO premium_gifts;`);
  }
  // Retention purge on boot: expired sessions/invites/resets, reports >24mo.
  try { db.exec(`DELETE FROM sessions WHERE expires < datetime('now');
    DELETE FROM invites WHERE used_by IS NULL AND created_at < datetime('now','-7 days');
    DELETE FROM invites WHERE used_by IS NOT NULL AND created_at < datetime('now','-30 days');
    DELETE FROM password_resets WHERE expires < datetime('now') OR used_at IS NOT NULL;
    DELETE FROM reports WHERE created_at < datetime('now','-24 months');
    DELETE FROM email_log WHERE created_at < datetime('now','-24 months');
    DELETE FROM admin_notifications WHERE created_at < datetime('now','-24 months');`); }
  catch (e) { console.error('[ayanfe] retention purge skipped:', e.message); }
  // Generic column migration: any table that exists from an older schema
  // but lacks a column in today's schema gets it added (with a safe
  // default), instead of booting fine then 500ing per-endpoint.
  const SCHEMA_COLS = {
    users:[['email',"TEXT DEFAULT ''"],['name',"TEXT DEFAULT ''"],['pass',"TEXT DEFAULT ''"],['city','TEXT'],['country','TEXT'],['tz',"TEXT DEFAULT 'Africa/Lagos'"],['lat','REAL'],['lon','REAL'],['special_name','TEXT'],['couple_id','INTEGER'],['premium_until','TEXT'],['created_at','TEXT'],['region','TEXT'],['currency',"TEXT DEFAULT 'NGN'"],['country_code','TEXT'],['state','TEXT'],['geo_id','INTEGER'],['location_source','TEXT'],['age_confirmed_at','TEXT']],
    couples:[['start_date','TEXT'],['created_at','TEXT']],
    invites:[['from_user','INTEGER'],['used_by','INTEGER'],['created_at','TEXT'],['expires_at','TEXT']],
    sessions:[['user_id','INTEGER'],['csrf',"TEXT DEFAULT ''"],['expires',"TEXT DEFAULT ''"]],
    daily_answers:[['couple_id','INTEGER'],['user_id','INTEGER'],['day',"TEXT DEFAULT ''"],['question',"TEXT DEFAULT ''"],['answer',"TEXT DEFAULT ''"]],
    goals:[['couple_id','INTEGER'],['category','TEXT'],['title',"TEXT DEFAULT ''"],['target','TEXT'],['created_by','INTEGER'],['done','INTEGER DEFAULT 0'],['created_at','TEXT']],
    goal_checkins:[['goal_id','INTEGER'],['user_id','INTEGER'],['progress','INTEGER DEFAULT 0'],['note','TEXT'],['created_at','TEXT']],
    weekly_reviews:[['couple_id','INTEGER'],['user_id','INTEGER'],['grateful','TEXT'],['hard','TEXT'],['hopeful','TEXT'],['created_at','TEXT']],
    date_plans:[['couple_id','INTEGER'],['title',"TEXT DEFAULT ''"],['place','TEXT'],['when_at','TEXT'],['budget','REAL'],['currency',"TEXT DEFAULT 'NGN'"],['note','TEXT'],['created_by','INTEGER']],
    letters:[['slug',"TEXT DEFAULT ''"],['creator_id','INTEGER'],['template','TEXT'],['title',"TEXT DEFAULT ''"],['intro','TEXT'],['body','TEXT'],['questions',"TEXT DEFAULT '[]'"],['created_at','TEXT'],['closed_at','TEXT']],
    letter_answers:[['letter_id','INTEGER'],['answers',"TEXT DEFAULT '[]'"],['from_name','TEXT'],['created_at','TEXT']],
    ludo_games:[['couple_id','INTEGER'],['p0','INTEGER'],['p1','INTEGER'],['state',"TEXT DEFAULT '{}'"],['taunts',"TEXT DEFAULT '[]'"],['updated_at','TEXT'],['stake','TEXT'],['status',"TEXT DEFAULT 'playing'"],['winner_id','INTEGER'],['score','TEXT'],['moments',"TEXT DEFAULT '[]'"],['finished_at','TEXT'],['rematch_of','INTEGER'],['rematch_by','INTEGER'],['rematch_stake','TEXT'],['rematch_loser_first','INTEGER DEFAULT 1']],
    care_settings:[['sharing',"TEXT DEFAULT 'private'"],['cycle_len','INTEGER DEFAULT 28'],['period_len','INTEGER DEFAULT 5'],['consent_at','TEXT']],
    care_logs:[['user_id','INTEGER'],['start_date',"TEXT DEFAULT ''"],['note','TEXT']],
    premium_gifts:[['couple_id','INTEGER'],['kind',"TEXT DEFAULT 'gift'"],['payer_id','INTEGER'],['recipient_id','INTEGER'],['plan',"TEXT DEFAULT 'monthly'"],['amount','INTEGER DEFAULT 0'],['currency',"TEXT DEFAULT 'NGN'"],['message','TEXT'],['reveal',"TEXT DEFAULT 'surprise'"],['renewal',"TEXT DEFAULT 'payer'"],['status',"TEXT DEFAULT 'pending_payment'"],['provider','TEXT'],['provider_ref','TEXT'],['gateway_ref','TEXT'],['starts_at','TEXT'],['expires_at','TEXT'],['seen_at','TEXT'],['created_at','TEXT'],['paid_at','TEXT'],['refunded_at','TEXT']],
    contributions:[['couple_id','INTEGER'],['payer_id','INTEGER'],['kind',"TEXT DEFAULT ''"],['ref_id','INTEGER'],['amount','REAL DEFAULT 0'],['currency',"TEXT DEFAULT 'NGN'"],['note','TEXT'],['status',"TEXT DEFAULT 'pledged'"],['created_at','TEXT']],
    memories:[['couple_id','INTEGER'],['kind',"TEXT DEFAULT 'game'"],['title',"TEXT DEFAULT ''"],['body','TEXT'],['game_id','INTEGER'],['game_ref','TEXT'],['created_by','INTEGER'],['created_at','TEXT']],
    couple_games:[['couple_id','INTEGER'],['kind',"TEXT DEFAULT ''"],['p0','INTEGER'],['p1','INTEGER'],['state',"TEXT DEFAULT '{}'"],['taunts',"TEXT DEFAULT '[]'"],['stake','TEXT'],['status',"TEXT DEFAULT 'playing'"],['winner_id','INTEGER'],['score','TEXT'],['moments',"TEXT DEFAULT '[]'"],['finished_at','TEXT'],['rematch_of','INTEGER'],['rematch_by','INTEGER'],['rematch_stake','TEXT'],['rematch_loser_first','INTEGER DEFAULT 1'],['updated_at','TEXT']],
    password_resets:[['user_id','INTEGER'],['expires',"TEXT DEFAULT ''"],['used_at','TEXT'],['created_at','TEXT']],
    push_subscriptions:[['user_id','INTEGER'],['endpoint',"TEXT DEFAULT ''"],['keys_json','TEXT'],['platform',"TEXT DEFAULT 'web'"],['created_at','TEXT']],
    reports:[['reporter_id','INTEGER'],['reported_user_id','INTEGER'],['couple_id','INTEGER'],['target_type',"TEXT DEFAULT 'partner'"],['target_ref','TEXT'],['reason',"TEXT DEFAULT ''"],['details','TEXT'],['status',"TEXT DEFAULT 'open'"],['created_at','TEXT']],
    blocks:[['created_at','TEXT']],
    email_preferences:[['lifecycle','INTEGER DEFAULT 0'],['nudges','INTEGER DEFAULT 1'],['care','INTEGER DEFAULT 0'],['lifecycle_consent_at','TEXT'],['care_consent_at','TEXT'],['updated_at','TEXT']],
    email_log:[['user_id','INTEGER'],['kind',"TEXT DEFAULT ''"],['category',"TEXT DEFAULT ''"],['dedupe_key','TEXT'],['status',"TEXT DEFAULT 'sending'"],['provider','TEXT'],['error','TEXT'],['created_at','TEXT'],['sent_at','TEXT']],
    admin_notifications:[['event_type',"TEXT DEFAULT ''"],['dedupe_key',"TEXT DEFAULT ''"],['summary',"TEXT DEFAULT ''"],['metadata_json',"TEXT DEFAULT '{}'"],['email_status',"TEXT DEFAULT 'pending'"],['read_at','TEXT'],['created_at','TEXT']],
    support_requests:[['user_id','INTEGER'],['category',"TEXT DEFAULT 'general'"],['subject',"TEXT DEFAULT ''"],['message',"TEXT DEFAULT ''"],['status',"TEXT DEFAULT 'open'"],['created_at','TEXT']],
    founding_couples:[['rank','INTEGER'],['gift_id','INTEGER'],['payer_id','INTEGER'],['lock_amount','INTEGER DEFAULT 10000'],['lock_currency',"TEXT DEFAULT 'NGN'"],['status',"TEXT DEFAULT 'active'"],['awarded_at','TEXT'],['lock_lost_at','TEXT'],['roll_call_opt_in','INTEGER DEFAULT 0'],['roll_call_name','TEXT'],['roll_call_updated_by','INTEGER']],
  };
  for (const [table, cols2] of Object.entries(SCHEMA_COLS)) {
    const existing = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    if (!existing.length) continue;
    for (const [col, def] of cols2)
      if (!existing.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  }
  // Unknown NOT NULL columns (legacy schema) break every insert into that
  // table; name them at boot instead of 500ing per-request forever.
  const PK_COLS = { invites: ['code'], sessions: ['token_hash'], care_settings: ['user_id'], founding_couples: ['couple_id'],
    password_resets: ['token_hash'], blocks: ['blocker_id', 'blocked_id'],
    email_preferences: ['user_id'] };
  for (const [table, cols2] of Object.entries(SCHEMA_COLS)) {
    const known = new Set([...cols2.map(c => c[0]), 'id', ...(PK_COLS[table] || [])]);
    for (const c of db.prepare(`PRAGMA table_info(${table})`).all())
      if (!known.has(c.name) && c.notnull && c.dflt_value === null && !c.pk)
        throw new Error(`existing ${table}.${c.name} is NOT NULL with no default and not in the current schema; ` +
          'every insert would fail — give it a default, drop it, or restore a real backup');
  }
  // Backfill fixes: migrated users must not all become NGN/picker.
  // Round-4: this used to re-UPDATE every geo user on every boot with a
  // linear 34k-city scan + fresh prepare per row (6.7 s at 10k users,
  // ~a minute at 100k — inside the boot write transaction). Map lookup,
  // one prepare, write only rows whose currency actually differs, and
  // never override a manual location's chosen currency.
  try {
    const Geo2 = require('./geo');
    const curByGeo = new Map(Geo2.cities.filter(c => c.currency).map(c => [c.id, c.currency]));
    const updCur = db.prepare('UPDATE users SET currency=? WHERE id=?');
    for (const r of db.prepare(
        "SELECT id,geo_id,currency FROM users WHERE geo_id IS NOT NULL AND (location_source IS NULL OR location_source='picker')").all()) {
      const cur = curByGeo.get(r.geo_id);
      if (cur && cur !== r.currency) updCur.run(cur, r.id);
    }
  } catch (e) { console.error('[ayanfe] currency backfill skipped:', e.message); }
  db.exec(`UPDATE users SET location_source='manual' WHERE lat IS NULL AND city IS NOT NULL AND geo_id IS NULL;
    UPDATE users SET location_source='picker' WHERE lat IS NOT NULL AND (location_source IS NULL OR location_source='');
    PRAGMA user_version=${SCHEMA_VERSION};`);

  // Lookup indexes for every couple/user-scoped query (partnerOf, streak,
  // goals, gifts, export...). Without them each is a full table scan.
  db.exec(`CREATE INDEX IF NOT EXISTS idx_users_couple ON users(couple_id);
  CREATE INDEX IF NOT EXISTS idx_invites_from ON invites(from_user);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_daily_couple_day ON daily_answers(couple_id,day);
  CREATE INDEX IF NOT EXISTS idx_goals_couple ON goals(couple_id);
  CREATE INDEX IF NOT EXISTS idx_checkins_goal ON goal_checkins(goal_id);
  CREATE INDEX IF NOT EXISTS idx_checkins_user ON goal_checkins(user_id,created_at);
  CREATE INDEX IF NOT EXISTS idx_reviews_couple ON weekly_reviews(couple_id,created_at);
  CREATE INDEX IF NOT EXISTS idx_dates_couple ON date_plans(couple_id);
  CREATE INDEX IF NOT EXISTS idx_letters_creator ON letters(creator_id);
  CREATE INDEX IF NOT EXISTS idx_letter_answers_letter ON letter_answers(letter_id);
  CREATE INDEX IF NOT EXISTS idx_ludo_couple ON ludo_games(couple_id,id);
  CREATE INDEX IF NOT EXISTS idx_couple_games_couple ON couple_games(couple_id,kind,id);
  CREATE INDEX IF NOT EXISTS idx_gifts_payer ON premium_gifts(payer_id);
  CREATE INDEX IF NOT EXISTS idx_gifts_recipient ON premium_gifts(recipient_id);
  CREATE INDEX IF NOT EXISTS idx_gifts_couple ON premium_gifts(couple_id,status);
  CREATE INDEX IF NOT EXISTS idx_contrib_couple ON contributions(couple_id);
  CREATE INDEX IF NOT EXISTS idx_contrib_payer ON contributions(payer_id);
  CREATE INDEX IF NOT EXISTS idx_memories_couple ON memories(couple_id);
  CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets(user_id);
  CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id);
  CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_id);
  CREATE INDEX IF NOT EXISTS idx_daily_user ON daily_answers(user_id);
  CREATE INDEX IF NOT EXISTS idx_reviews_user ON weekly_reviews(user_id);
  CREATE INDEX IF NOT EXISTS idx_reports_reported ON reports(reported_user_id);
  CREATE INDEX IF NOT EXISTS idx_reports_status_created ON reports(status,created_at);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires);
  CREATE INDEX IF NOT EXISTS idx_invites_created ON invites(created_at);
  CREATE INDEX IF NOT EXISTS idx_resets_expires ON password_resets(expires);
  CREATE INDEX IF NOT EXISTS idx_contrib_ref ON contributions(couple_id,kind,ref_id);
  CREATE INDEX IF NOT EXISTS idx_gifts_payer_status ON premium_gifts(payer_id,status);
  CREATE INDEX IF NOT EXISTS idx_email_log_user_kind ON email_log(user_id,kind,created_at);
  CREATE INDEX IF NOT EXISTS idx_email_log_created ON email_log(created_at);
  CREATE INDEX IF NOT EXISTS idx_founding_gift ON founding_couples(gift_id);
  CREATE INDEX IF NOT EXISTS idx_admin_notifications_created ON admin_notifications(created_at);
  CREATE INDEX IF NOT EXISTS idx_support_status_created ON support_requests(status,created_at);`);
  db.exec('COMMIT;');
  } catch (e) {
    // Roll back + close so a failed migration never leaves the file locked
    // by a half-open transaction, and say plainly what to do next. The
    // original file is untouched (single transaction).
    if (db) { try { db.exec('ROLLBACK;'); } catch {} try { db.close(); } catch {} }
    throw new Error(`[ayanfe] cannot open database ${file}: ${e.message} ` +
      '(no data was changed; check DATA_DIR/DB_FILE, disk space and permissions, ' +
      'or restore a verified backup with scripts/backup.js)');
  }
  // The DB holds password hashes, letters and care data: owner-only, like
  // backups. Best-effort (some filesystems ignore modes).
  if (file !== ':memory:')
    for (const s of ['', '-wal', '-shm'])
      try { fs.chmodSync(file + s, 0o600); } catch {}
  return db;
}

// ---------- async data layer (Postgres in production, SQLite fallback) ----------
// App code uses ONLY this interface: db.prepare(sql).get/all/run(...params),
// db.exec(sql), db.tx(async fn), db.close(). SQL is written once in the
// SQLite dialect; the Postgres path translates the few differences.
const { AsyncLocalStorage } = require('async_hooks');
const txContext = new AsyncLocalStorage();
const ID_TABLES = new Set(['users','couples','daily_answers','goals','goal_checkins',
  'weekly_reviews','date_plans','letters','letter_answers','ludo_games','care_logs',
  'premium_gifts','contributions','admin_notifications','support_requests','memories','couple_games',
  'push_subscriptions','reports','email_log']);

// Translate SQLite-dialect SQL to Postgres. Handles exactly the constructs
// this codebase uses (audited): ? placeholders, INSERT OR IGNORE, IFNULL,
// CURRENT_TIMESTAMP, datetime('now', '<modifier>'), datetime(<col>),
// date(<col>)=date('now'), rowid, excluded.* (already PG-compatible).
function translateSql(sql) {
  let s = String(sql);
  s = s.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i, 'INSERT INTO');
  const orIgnore = /\bINSERT\s+INTO\b/i.test(s) && s !== String(sql);
  s = s.replace(/\bIFNULL\s*\(/gi, 'COALESCE(');
  s = s.replace(/\bCURRENT_TIMESTAMP\b/gi, 'ayanfe_now()');
  s = s.replace(/\bdatetime\(\s*'now'\s*,\s*'([+-]?\d+)\s+(second|minute|hour|day|month|year)s?'\s*\)/gi,
    (m, n, unit) => `to_char((now() AT TIME ZONE 'utc') + interval '${n} ${unit}s', 'YYYY-MM-DD HH24:MI:SS')`);
  s = s.replace(/\bdatetime\(\s*'now'\s*\)/gi, 'ayanfe_now()');
  // datetime(<text col>) parsed SQLite timestamps; our text format already
  // compares correctly, but normalise ISO 'T...Z' values some rows carry.
  s = s.replace(/\bdatetime\(\s*([A-Za-z_][\w.]*)\s*\)/gi,
    "replace(replace($1,'T',' '),'Z','')");
  s = s.replace(/\bdate\(\s*'now'\s*\)/gi, 'left(ayanfe_now(),10)');
  s = s.replace(/\bdate\(\s*([A-Za-z_][\w.]*)\s*\)/gi, 'left($1,10)');
  s = s.replace(/\browid\b/gi, 'ctid');
  if (orIgnore && !/\bON\s+CONFLICT\b/i.test(s))
    s = s.replace(/;?\s*$/, ' ON CONFLICT DO NOTHING');
  // ? -> $n, skipping single-quoted literals.
  let out = '', n = 0, inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "'") { if (inStr && s[i + 1] === "'") { out += "''"; i++; continue; } inStr = !inStr; out += ch; continue; }
    if (ch === '?' && !inStr) { out += '$' + (++n); continue; }
    out += ch;
  }
  return out;
}
function pgParams(params) {
  return params.map(v => v === undefined ? null
    : typeof v === 'boolean' ? (v ? 1 : 0)
    : typeof v === 'bigint' ? Number(v) : v);
}

function wrapSqlite(raw) {
  // Serialize all access (SQLite is one connection; async callers must not
  // interleave inside another caller's transaction). Calls made from inside
  // db.tx run directly — the tx unit already holds the queue.
  let queue = Promise.resolve();
  const enqueue = fn => {
    if (txContext.getStore()?.db === api) return fn();
    const run = queue.then(fn, fn);
    queue = run.then(() => {}, () => {});
    return run;
  };
  const api = {
    kind: 'sqlite', raw,
    prepare(sql) {
      const stmt = raw.prepare(sql);
      return {
        get: (...p) => enqueue(() => stmt.get(...p)),
        all: (...p) => enqueue(() => stmt.all(...p)),
        run: (...p) => enqueue(() => {
          const r = stmt.run(...p);
          return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
        }),
      };
    },
    exec: sql => enqueue(() => { raw.exec(sql); }),
    async tx(fn) {
      if (txContext.getStore()?.db === api) return fn();
      return enqueue(() => txContext.run({ db: api }, async () => {
        raw.exec('BEGIN IMMEDIATE');
        try { const r = await fn(); raw.exec('COMMIT'); return r; }
        catch (e) { try { raw.exec('ROLLBACK'); } catch {} throw e; }
      }));
    },
    async close() { try { raw.close(); } catch {} },
  };
  return api;
}

function openPostgres(url) {
  const { Pool, types } = require('pg');
  types.setTypeParser(20, v => parseInt(v, 10)); // int8 COUNT(*) -> number
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url);
  const pool = new Pool({
    connectionString: url,
    max: parseInt(process.env.PG_POOL_MAX, 10) || 5,
    idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000,
    query_timeout: 20000,
    ssl: local || /sslmode=disable/.test(url) ? false : { rejectUnauthorized: false },
  });
  pool.on('error', e => console.error('[ayanfe] postgres pool error:', e.message));
  const query = (sql, params) => {
    const client = txContext.getStore()?.db === api ? txContext.getStore().client : null;
    return (client || pool).query(sql, params);
  };
  const api = {
    kind: 'postgres', pool,
    prepare(sql) {
      const text = translateSql(sql);
      const insertTable = (text.match(/^\s*INSERT\s+INTO\s+([A-Za-z_]\w*)/i) || [])[1];
      const returning = insertTable && ID_TABLES.has(insertTable) &&
        !/\bRETURNING\b/i.test(text)
        ? text.replace(/;?\s*$/, ' RETURNING id') : text;
      return {
        async get(...p) { const r = await query(text, pgParams(p)); return r.rows[0]; },
        async all(...p) { const r = await query(text, pgParams(p)); return r.rows; },
        async run(...p) {
          const r = await query(returning, pgParams(p));
          return { changes: r.rowCount ?? 0,
            lastInsertRowid: r.rows[0]?.id ?? null };
        },
      };
    },
    async exec(sql) { await query(translateSql(sql)); },
    async tx(fn) {
      if (txContext.getStore()?.db === api) return fn();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const r = await txContext.run({ db: api, client }, fn);
        await client.query('COMMIT');
        return r;
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch {}
        throw e;
      } finally { client.release(); }
    },
    async close() { await pool.end(); },
    // Idempotent schema + retention purge, same rules as SQLite boot.
    async init() {
      const schema = fs.readFileSync(path.join(__dirname, 'schema-postgres.sql'), 'utf8');
      await pool.query(schema);
      await pool.query(`DELETE FROM sessions WHERE expires < ayanfe_now();
        DELETE FROM invites WHERE used_by IS NULL AND created_at < to_char((now() AT TIME ZONE 'utc') - interval '7 days','YYYY-MM-DD HH24:MI:SS');
        DELETE FROM invites WHERE used_by IS NOT NULL AND created_at < to_char((now() AT TIME ZONE 'utc') - interval '30 days','YYYY-MM-DD HH24:MI:SS');
        DELETE FROM password_resets WHERE expires < ayanfe_now() OR used_at IS NOT NULL;
        DELETE FROM reports WHERE created_at < to_char((now() AT TIME ZONE 'utc') - interval '24 months','YYYY-MM-DD HH24:MI:SS');
        DELETE FROM email_log WHERE created_at < to_char((now() AT TIME ZONE 'utc') - interval '24 months','YYYY-MM-DD HH24:MI:SS');
        DELETE FROM admin_notifications WHERE created_at < to_char((now() AT TIME ZONE 'utc') - interval '24 months','YYYY-MM-DD HH24:MI:SS')`);
    },
  };
  return api;
}

// Production: DATABASE_URL (Supabase pooled connection string) -> Postgres.
// Local/tests: SQLite file via the existing synchronous openDb, wrapped.
function openDatabase({ databaseUrl = process.env.DATABASE_URL, file } = {}) {
  if (databaseUrl) {
    const db = openPostgres(databaseUrl);
    db.ready = db.init();
    return db;
  }
  const db = wrapSqlite(openDb(file || ':memory:'));
  db.ready = Promise.resolve();
  return db;
}
module.exports = { openDb, openDatabase, wrapSqlite, openPostgres, translateSql, SCHEMA_VERSION };
