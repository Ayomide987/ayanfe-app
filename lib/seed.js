// Demo couple seed (Tunde Lagos + Amara Toronto). Idempotent.
// Used by `npm run seed` and, only when SEED_DEMO=1, on server first boot.
const crypto = require('crypto');
const C = require('./content');
function seedDemo(db) {
  if (db.prepare("SELECT id FROM users WHERE email='tunde@ayanfe.local'").get()) return false;
  const hash = p => { const s = crypto.randomBytes(16).toString('hex');
    return s + ':' + crypto.scryptSync(p, s, 64).toString('hex'); };
  const mk = (name, email, city, special) => { const c = C.CITIES.find(x => x.city === city);
    return db.prepare('INSERT INTO users(email,name,pass,city,country,tz,lat,lon,special_name) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(email, name, hash('ayanfe1234'), c.city, c.country, c.tz, c.lat, c.lon, special).lastInsertRowid; };
  const t = mk('Tunde', 'tunde@ayanfe.local', 'Lagos', 'My Chosen One');
  const a = mk('Amara', 'amara@ayanfe.local', 'Toronto', 'Àyànfẹ́ mi');
  const cid = db.prepare("INSERT INTO couples(start_date) VALUES('2024-02-14')").run().lastInsertRowid;
  db.prepare('UPDATE users SET couple_id=? WHERE id IN (?,?)').run(cid, t, a);
  db.prepare('INSERT INTO goals(couple_id,category,title,target,created_by) VALUES(?,?,?,?,?)')
    .run(cid, 'travel', 'Close the distance: Toronto trip', 'December', t);
  return true;
}
module.exports = { seedDemo };
