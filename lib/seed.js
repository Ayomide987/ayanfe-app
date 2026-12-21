// Demo couple seed (Tunde Lagos + Amara Toronto). Idempotent.
// Used by `npm run seed` and, only when SEED_DEMO=1, on server first boot.
// Places resolve through the real country -> state -> city dataset (lib/geo.js).
const crypto = require('crypto');
const Geo = require('./geo');
function seedDemo(db) {
  if (db.prepare("SELECT id FROM users WHERE email='tunde@ayanfe.local'").get()) return false;
  const hash = p => { const s = crypto.randomBytes(16).toString('hex');
    return s + ':' + crypto.scryptSync(p, s, 64).toString('hex'); };
  const mk = (name, email, city, country, special) => {
    const c = Geo.resolveCity({ city, country }).city;
    return db.prepare(`INSERT INTO users(email,name,pass,city,region,state,country,country_code,
        tz,lat,lon,currency,geo_id,location_source,special_name)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(email, name, hash('ayanfe1234'), c.city, c.state, c.state, c.country, c.countryCode,
        c.tz, c.lat, c.lon, c.currency, c.id, 'picker', special).lastInsertRowid; };
  const t = mk('Tunde', 'tunde@ayanfe.local', 'Lagos', 'NG', 'My Chosen One');
  const a = mk('Amara', 'amara@ayanfe.local', 'Toronto', 'CA', 'Àyànfẹ́ mi');
  const cid = db.prepare("INSERT INTO couples(start_date) VALUES('2024-02-14')").run().lastInsertRowid;
  db.prepare('UPDATE users SET couple_id=? WHERE id IN (?,?)').run(cid, t, a);
  db.prepare('INSERT INTO goals(couple_id,category,title,target,created_by) VALUES(?,?,?,?,?)')
    .run(cid, 'travel', 'Close the distance: Toronto trip', 'December', t);
  return true;
}
module.exports = { seedDemo };
