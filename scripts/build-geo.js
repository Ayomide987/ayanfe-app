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
const OUT = path.join(__dirname, '..', 'data-geo');
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8').split('\n').filter(Boolean);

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
}).sort((a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]));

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
const cities = [...byId.values()].sort((a, b) =>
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
if (problems.length) {
  console.error('build-geo: refusing to write dataset:\n - ' + problems.join('\n - '));
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
for (const [file, data] of [['countries.json', { meta, countries }],
    ['states.json', { states }], ['cities.json', { cities }]]) {
  const tmp = path.join(OUT, file + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, path.join(OUT, file)); // atomic: no half-written dataset
}
console.log(meta);
for (const f of ['countries.json', 'states.json', 'cities.json'])
  console.log(f, Math.round(fs.statSync(path.join(OUT, f)).size / 1024) + ' KB');
