// Local demo seed. Run: npm run seed (safe to re-run; skips if demo exists)
const path = require('path');
const { openDb } = require('./lib/db');
const { seedDemo } = require('./lib/seed');
const file = process.env.DB_FILE ||
  path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'ayanfe.db');
const db = openDb(file);
console.log(seedDemo(db)
  ? 'Seeded demo couple:\n  tunde@ayanfe.local / ayanfe1234 (Lagos)\n  amara@ayanfe.local / ayanfe1234 (Toronto)'
  : 'Demo users already exist.');
