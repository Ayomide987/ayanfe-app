// Location dataset + search/resolve for the country -> state -> city picker.
//
// Data: ../data-geo/*.json, built by ../scripts/build-geo.js from the
// GeoNames geographical database (https://www.geonames.org/), licensed
// CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Attribution:
// "Location data © GeoNames contributors, CC BY 4.0". See data-geo/README.md.
//
// Coverage: every country/territory in GeoNames countryInfo, every
// admin1 state/region, all cities15000 places (pop >= 15,000 + capitals)
// plus Nigerian populated places pop >= 5,000 / state capitals.
// Coordinates/time zone come from the dataset only — never invented, and
// client-supplied coordinates are never trusted (see server parseLocation).
const countriesData = require('../data-geo/countries.json');
const { states: stateRows } = require('../data-geo/states.json');
const { cities: cityRows } = require('../data-geo/cities.json');

const META = countriesData.meta;
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();

// Common names people type that differ from the GeoNames country name.
const COUNTRY_ALIASES = {
  'uae': 'AE', 'united arab emirates': 'AE', 'usa': 'US', 'united states of america': 'US',
  'america': 'US', 'uk': 'GB', 'great britain': 'GB', 'britain': 'GB', 'england': 'GB',
  'scotland': 'GB', 'wales': 'GB', 'holland': 'NL', 'south korea': 'KR', 'korea': 'KR',
  'north korea': 'KP', 'russia': 'RU', 'iran': 'IR', 'vietnam': 'VN', 'laos': 'LA',
  'syria': 'SY', 'bolivia': 'BO', 'venezuela': 'VE', 'tanzania': 'TZ', 'moldova': 'MD',
  'brunei': 'BN', 'palestine': 'PS', 'ivory coast': 'CI', 'cape verde': 'CV',
  'czech republic': 'CZ', 'swaziland': 'SZ', 'macedonia': 'MK', 'east timor': 'TL',
  'fct': 'NG', 'vatican': 'VA', 'micronesia': 'FM',
};

const countries = countriesData.countries.map(([code, iso3, name, capital, currency, continent]) =>
  ({ code, iso3, name, capital, currency, continent, cityCount: 0, stateCount: 0 }));
const countryByCode = new Map(countries.map(c => [c.code, c]));
const countryByName = new Map();
for (const c of countries) { countryByName.set(norm(c.name), c); countryByName.set(norm(c.iso3), c); }

const states = stateRows.map(([countryCode, code, name]) =>
  ({ countryCode, code, name, cityCount: 0 }));
const stateByKey = new Map(states.map(s => [s.countryCode + '.' + s.code, s]));
const statesByCountry = new Map();
for (const s of states) {
  if (!statesByCountry.has(s.countryCode)) statesByCountry.set(s.countryCode, []);
  statesByCountry.get(s.countryCode).push(s);
  const c = countryByCode.get(s.countryCode); if (c) c.stateCount++;
}

const cities = cityRows.map(([id, name, countryCode, stateCode, lat, lon, tz, pop, capital]) => {
  const country = countryByCode.get(countryCode);
  const state = stateByKey.get(countryCode + '.' + stateCode) || null;
  if (country) country.cityCount++;
  if (state) state.cityCount++;
  return { id, city: name, name, countryCode, country: country ? country.name : countryCode,
    stateCode: stateCode || null, state: state ? state.name : null,
    region: state ? state.name : null, lat, lon, tz,
    currency: country ? country.currency : null, population: pop,
    capital: capital === 1 ? 'national' : capital === 2 ? 'state' : null, _n: norm(name) };
});
const cityById = new Map(cities.map(c => [c.id, c]));
const citiesByCountry = new Map();
for (const c of cities) {
  if (!citiesByCountry.has(c.countryCode)) citiesByCountry.set(c.countryCode, []);
  citiesByCountry.get(c.countryCode).push(c);
}
const publicCity = c => { const { _n, ...rest } = c; return rest; };

// Ranked search-as-you-type: exact > prefix > word-prefix > substring,
// then population. `q` may be empty (returns biggest places first).
function rank(list, q, nameOf, popOf = () => 0) {
  const nq = norm(q);
  if (!nq) return [...list].sort((a, b) => popOf(b) - popOf(a));
  const scored = [];
  for (const item of list) {
    const n = norm(nameOf(item));
    let score = -1;
    if (n === nq) score = 0;
    else if (n.startsWith(nq)) score = 1;
    else if (n.split(' ').some(w => w.startsWith(nq))) score = 2;
    else if (n.includes(nq)) score = 3;
    if (score >= 0) scored.push([score, -popOf(item), item]);
  }
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
}
const clampLimit = (v, dflt = 30, max = 100) =>
  Math.min(max, Math.max(1, parseInt(v, 10) || dflt));

function findCountry(input) {
  if (!input) return null;
  const s = String(input).trim();
  return countryByCode.get(s.toUpperCase()) || countryByName.get(norm(s)) ||
    countryByCode.get(COUNTRY_ALIASES[norm(s)] || '') || null;
}
function searchCountries(q, limit) {
  return rank(countries, q, c => c.name, c => c.cityCount).slice(0, clampLimit(limit, 30, 300));
}
function searchStates(countryInput, q, limit) {
  const country = findCountry(countryInput);
  if (!country) return null;
  return { country, states: rank(statesByCountry.get(country.code) || [], q, s => s.name, s => s.cityCount)
    .slice(0, clampLimit(limit, 60, 300)) };
}
function findState(countryCode, input) {
  if (!input) return null;
  const list = statesByCountry.get(countryCode) || [];
  const s = String(input).trim();
  return list.find(x => x.code === s || x.code === s.toUpperCase()) ||
    list.find(x => norm(x.name) === norm(s)) ||
    list.find(x => norm(x.name) === norm(s).replace(/ state$/, '')) ||
    (countryCode === 'NG' && norm(s) === 'fct'
      ? list.find(x => x.name === 'Federal Capital Territory') : null) || null;
}
// Cities in a country, optionally narrowed to a state/region, search-as-you-type.
function searchCities({ country: countryInput, state: stateInput, q = '', limit } = {}) {
  const country = findCountry(countryInput);
  if (!country) return null;
  let list = citiesByCountry.get(country.code) || [];
  let state = null;
  if (stateInput) {
    state = findState(country.code, stateInput);
    if (!state) return { country, state: null, invalidState: true, cities: [] };
    list = list.filter(c => c.stateCode === state.code);
  }
  return { country, state, cities: rank(list, q, c => c.city, c => c.population)
    .slice(0, clampLimit(limit)).map(publicCity) };
}
// Global city search (any country) — for "just type your city" shortcuts.
function searchCitiesGlobal(q, limit) {
  if (!norm(q)) return [];
  return rank(cities, q, c => c.city, c => c.population).slice(0, clampLimit(limit)).map(publicCity);
}
// Exact picker resolution. Returns {city} | {error} — ambiguous same-name
// cities need a state; unknown places are rejected, never guessed.
function resolveCity({ id, city, country: countryInput, state: stateInput } = {}) {
  if (id != null && id !== '') {
    const c = cityById.get(+id);
    if (!c) return { error: 'That place is not in our location list — pick again or type it manually.' };
    if (countryInput && findCountry(countryInput)?.code !== c.countryCode)
      return { error: 'That city does not belong to the country you picked.' };
    if (stateInput && findState(c.countryCode, stateInput)?.code !== c.stateCode)
      return { error: 'That city does not belong to the state/region you picked.' };
    return { city: publicCity(c) };
  }
  const country = findCountry(countryInput);
  if (!country) return { error: 'Pick your country first, then your state and city.' };
  const CITY_ALIASES = { 'NG:ife': 'ile ife', 'NG:benin': 'benin city', 'NG:ogbomosho': 'ogbomoso' };
  const wanted = CITY_ALIASES[country.code + ':' + norm(city)] || norm(city);
  let list = (citiesByCountry.get(country.code) || []).filter(c => norm(c.city) === wanted);
  if (!list.length)
    return { error: `We could not find "${String(city || '').slice(0, 60)}" in ${country.name}. Pick from the list, or type your location manually.` };
  if (stateInput) {
    const state = findState(country.code, stateInput);
    if (!state) return { error: `That state/region is not in ${country.name}.` };
    list = list.filter(c => c.stateCode === state.code);
    if (!list.length)
      return { error: `We could not find that city in ${state.name}, ${country.name}. Pick from the list, or type it manually.` };
  }
  if (list.length > 1)
    return { error: `There is more than one ${list[0].city} in ${country.name} — pick your state/region so we place you right.` };
  return { city: publicCity(list[0]) };
}
// Legacy 32-city picker sent only {city:'London'}. Keep those exact places
// working (same city/country as before) without keeping the list as primary.
const LEGACY = { lagos: 'NG', ibadan: 'NG', abuja: 'NG', accra: 'GH', nairobi: 'KE',
  johannesburg: 'ZA', london: 'GB', manchester: 'GB', dublin: 'IE', paris: 'FR', berlin: 'DE',
  amsterdam: 'NL', madrid: 'ES', lisbon: 'PT', toronto: 'CA', vancouver: 'CA', 'new york': 'US',
  houston: 'US', atlanta: 'US', 'los angeles': 'US', chicago: 'US', 'sao paulo': 'BR',
  'mexico city': 'MX', mumbai: 'IN', delhi: 'IN', karachi: 'PK', dhaka: 'BD', manila: 'PH',
  jakarta: 'ID', dubai: 'AE', sydney: 'AU', kingston: 'JM' };
function resolveLegacyCity(city) {
  const cc = LEGACY[norm(city)];
  if (!cc) return null;
  const r = resolveCity({ city, country: cc });
  return r.city || null;
}
// Great-circle distance. Null unless BOTH ends have real coordinates.
function distanceKm(a, b) {
  if (!a || !b || a.lat == null || a.lon == null || b.lat == null || b.lon == null) return null;
  const R = 6371, d = x => x * Math.PI / 180;
  const h = Math.sin(d(b.lat - a.lat) / 2) ** 2 +
    Math.cos(d(a.lat)) * Math.cos(d(b.lat)) * Math.sin(d(b.lon - a.lon) / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(Math.min(1, h))));
}
const counts = { countries: countries.length, states: states.length, cities: cities.length,
  nigeriaStates: (statesByCountry.get('NG') || []).length,
  nigeriaCities: (citiesByCountry.get('NG') || []).length };

module.exports = { META, counts, countries, states, cities, findCountry, findState,
  searchCountries, searchStates, searchCities, searchCitiesGlobal,
  resolveCity, resolveLegacyCity, distanceKm, publicCity };
