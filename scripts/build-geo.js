// Build the embedded location dataset in ../data-geo/ from GeoNames dumps.
//
// Source & licence: GeoNames geographical database, https://www.geonames.org/
// licensed under Creative Commons Attribution 4.0 (CC BY 4.0):
// https://creativecommons.org/licenses/by/4.0/  — attribution in
// data-geo/README.md, app README and lib/geo.js. Facts (place names,
// coordinates, time zones) are factual data; we ship a filtered extract.
//
// Inputs (download + unzip first, see data-geo/README.md):
//   countryInfo.txt, admin1CodesASCII.txt, cities15000.txt, NG.txt
// Usage: node scripts/build-geo.js [dir-with-txt-files]   (default /tmp/geo)
//
// Selection:
//   - countries: every row of countryInfo (ISO 3166 codes, capital, currency)
//   - states/regions: every admin1 row (Nigeria names normalised, FCT expanded)
//   - cities: all of cities15000 (population >= 15,000, plus capitals)
//     PLUS extra Nigerian populated places from NG.txt with population
//     >= 5,000 or state-capital status, so Nigeria is covered town-deep.
const fs = require('fs'), path = require('path');
const SRC = process.argv[2] || '/tmp/geo';
// Output dir overridable so tests/drills never overwrite the shipped
// dataset: node scripts/build-geo.js <src> <out>
const OUT = process.argv[3] || process.env.GEO_OUT || path.join(__dirname, '..', 'data-geo');
const read = f => {
  const p = path.join(SRC, f);
  if (!fs.existsSync(p)) {
    console.error(`build-geo: missing input ${p} — download the GeoNames dumps first (data-geo/README.md "Rebuild")`);
    process.exit(1);
  }
  return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean);
};

// --- countries: [code, iso3, name, capital, currency, continent] ---
// AN (Netherlands Antilles, dissolved 2010) and CS (Serbia and Montenegro,
// dissolved 2006) still appear in GeoNames countryInfo with no towns;
// shipping them makes the picker offer two dead-end "countries".
const DEFUNCT = new Set(['AN', 'CS']);
const countries = read('countryInfo.txt').filter(l => !l.startsWith('#')).map(l => {
  const c = l.split('\t');
  return [c[0], c[1], (c[4] || '').trim(), (c[5] || '').trim() || null, c[10] || null, c[8] || null];
}).filter(c => !DEFUNCT.has(c[0])).sort((a, b) => a[2].localeCompare(b[2]));

// --- states/regions: [countryCode, admin1Code, name] ---
// Nigeria: GeoNames mixes "Lagos" / "Rivers State" / "FCT"; normalise to the
// plain state name people type, with the FCT spelled out.
const NG_NAMES = { '11': 'Federal Capital Territory' };
const states = read('admin1CodesASCII.txt').map(l => {
  const [code, name] = l.split('\t');
  const [cc, adm] = code.split('.');
  let n = name;
  if (cc === 'NG') n = NG_NAMES[adm] || name.replace(/ State$/, '');
  return [cc, adm, n];
}).filter(s => !DEFUNCT.has(s[0])) // dissolved countries' regions are picker dead ends too
  .sort((a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]));

// --- cities: [geonameId, name, countryCode, admin1Code, lat, lon, tz, pop, capital]
// capital: 1 = national capital (PPLC), 2 = state/region capital (PPLA), 0 = other
const cityRow = l => {
  const c = l.split('\t');
  return [+c[0], c[1], c[8], c[10] || '', +(+c[4]).toFixed(4), +(+c[5]).toFixed(4),
    c[17], +c[14] || 0, c[7] === 'PPLC' ? 1 : c[7] === 'PPLA' ? 2 : 0];
};
const byId = new Map();
for (const l of read('cities15000.txt')) { const r = cityRow(l); byId.set(r[0], r); }
let ngExtra = 0;
for (const l of read('NG.txt')) {
  const c = l.split('\t');
  if (!/^PPL/.test(c[7])) continue;
  if ((+c[14] || 0) < 5000 && c[7] !== 'PPLA' && c[7] !== 'PPLC') continue;
  const r = cityRow(l);
  if (!byId.has(r[0])) { byId.set(r[0], r); ngExtra++; }
}
const cities = [...byId.values()].filter(c => !DEFUNCT.has(c[2])).sort((a, b) =>
  a[2].localeCompare(b[2]) || b[7] - a[7] || a[1].localeCompare(b[1]));

const meta = {
  source: 'GeoNames geographical database (https://www.geonames.org/)',
  licence: 'CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)',
  built: new Date().toISOString().slice(0, 10),
  selection: 'cities15000 (pop >= 15,000 + capitals) + Nigerian populated places pop >= 5,000 / state capitals',
  counts: { countries: countries.length, states: states.length, cities: cities.length,
    nigeriaStates: states.filter(s => s[0] === 'NG').length,
    nigeriaCities: cities.filter(c => c[2] === 'NG').length, nigeriaExtraBeyondCities15000: ngExtra },
};
// Sanity gate: never overwrite a good dataset with a truncated/wrong dump.
// (Round-3 audit: the old script wrote whatever it parsed, unchecked.)
const ngStates = states.filter(s => s[0] === 'NG');
const ngCapitals = cities.filter(c => c[2] === 'NG' && c[8] >= 1);
const problems = [];
if (countries.length < 240) problems.push(`only ${countries.length} countries`);
if (cities.length < 30000) problems.push(`only ${cities.length} cities`);
if (ngStates.length !== 37) problems.push(`Nigeria has ${ngStates.length} states+FCT, expected 37`);
if (meta.counts.nigeriaCities < 400) problems.push(`only ${meta.counts.nigeriaCities} Nigerian towns`);
if (ngCapitals.length < 37) problems.push(`only ${ngCapitals.length} Nigerian capital-flagged cities`);
if (new Set(cities.map(c => c[0])).size !== cities.length) problems.push('duplicate city ids');
if (cities.some(c => !(c[4] >= -90 && c[4] <= 90 && c[5] >= -180 && c[5] <= 180) || !c[6]))
  problems.push('cities with out-of-range coordinates or missing time zone');
// Round-4 referential/validity gate: a shifted column or partial dump used
// to pass the count checks and ship a picker with dangling countries,
// invalid time zones (crashes Intl in the client) or bogus currencies.
const countryCodes = new Set(countries.map(c => c[0]));
if (countryCodes.size !== countries.length) problems.push('duplicate country codes');
if (countries.some(c => !/^[A-Z]{2}$/.test(c[0]) || !c[2])) problems.push('countries with bad code or empty name');
const validCurrencies = new Set(Intl.supportedValuesOf('currency'));
if (countries.some(c => c[4] && !validCurrencies.has(c[4])))
  problems.push('countries with invalid currency: ' +
    countries.filter(c => c[4] && !validCurrencies.has(c[4])).map(c => c[0] + '=' + c[4]).join(','));
if (states.some(s => !countryCodes.has(s[0]))) problems.push('states referencing unknown countries');
if (new Set(states.map(s => s[0] + '.' + s[1])).size !== states.length) problems.push('duplicate state keys');
if (states.some(s => !s[1] || !String(s[2] || '').trim())) problems.push('states with empty code/name');
if (cities.some(c => !countryCodes.has(c[2]))) problems.push('cities referencing unknown countries');
if (cities.some(c => !Number.isInteger(c[0]) || c[0] <= 0 || !c[1] ||
    /[\x00-\x1f\x7f]/.test(c[1]) || !Number.isInteger(c[7]) || c[7] < 0 || ![0, 1, 2].includes(c[8])))
  problems.push('cities with bad id/name/population/capital flag');
const tzOk = new Map();
for (const c of cities) {
  if (!tzOk.has(c[6])) {
    try { new Intl.DateTimeFormat('en', { timeZone: c[6] }); tzOk.set(c[6], true); }
    catch { tzOk.set(c[6], false); }
  }
  if (!tzOk.get(c[6])) { problems.push(`invalid time zone ${c[6]} (e.g. ${c[1]})`); break; }
}
const ngStatesWithCapital = new Set(cities.filter(c => c[2] === 'NG' && c[8] >= 1).map(c => c[3]));
if (ngStatesWithCapital.size < 37)
  problems.push(`only ${ngStatesWithCapital.size}/37 Nigerian states+FCT have a capital-flagged city`);
if (problems.length) {
  console.error('build-geo: refusing to write dataset:\n - ' + problems.join('\n - '));
  process.exit(1);
}
// Write all three to tmp + fsync first, then rename all: a crash mid-write
// must not leave a mixed-version dataset (new countries, old cities).
fs.mkdirSync(OUT, { recursive: true });
const staged = [['countries.json', { meta, countries }],
  ['states.json', { states }], ['cities.json', { cities }]]
  .map(([file, data]) => {
    const tmp = path.join(OUT, file + '.tmp');
    fs.writeFileSync(tmp, JSON.stringify(data));
    const fd = fs.openSync(tmp, 'r'); fs.fsyncSync(fd); fs.closeSync(fd);
    return [tmp, path.join(OUT, file)];
  });
for (const [tmp, dest] of staged) fs.renameSync(tmp, dest);
console.log(meta);
for (const f of ['countries.json', 'states.json', 'cities.json'])
  console.log(f, Math.round(fs.statSync(path.join(OUT, f)).size / 1024) + ' KB');
