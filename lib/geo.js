// Location dataset + search/resolve for the country -> state -> city picker.
//
// Data: ../data-geo/*.json, built by ../scripts/build-geo.js from the
// GeoNames geographical database (https://www.geonames.org/), licensed
// CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Attribution:
// "Location data © GeoNames contributors, CC BY 4.0". See data-geo/README.md.
//
// Coverage: every country/territory in GeoNames countryInfo (minus two
// dissolved states, AN/CS — see DEFUNCT below), every admin1 state/region,
// all cities15000 places (pop >= 15,000 + capitals) plus Nigerian populated
// places pop >= 5,000 / state capitals.
// Coordinates/time zone come from the dataset only — never invented, and
// client-supplied coordinates are never trusted (see server parseLocation).
const countriesData = require('../data-geo/countries.json');
const { states: stateRows } = require('../data-geo/states.json');
const { cities: cityRows } = require('../data-geo/cities.json');

const META = countriesData.meta;
// Normalise for matching: strip diacritics (São->sao, Zürich->zurich),
// apostrophes/periods (N'Djamena->ndjamena, St. John's->saint johns) and
// expand the abbreviations people actually type (St->Saint, Ft->Fort).
// Applied identically to dataset names (once, at load) and to queries.
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe')
  .replace(/ø/g, 'o').replace(/đ/g, 'd').replace(/ł/g, 'l').replace(/þ/g, 'th')
  .replace(/['’ʼ`.]/g, '').replace(/[-_/]/g, ' ')
  .replace(/\bst\b/g, 'saint').replace(/\bft\b/g, 'fort')
  .replace(/\s+/g, ' ').trim();

// Common names people type that differ from the GeoNames country name.
// Keys are norm()ed. Used by findCountry AND searchCountries (round-3
// audit: search used to ignore these, so "UAE"/"Holland"/"England" found
// nothing and "America" found American Samoa).
const COUNTRY_ALIASES = {
  'uae': 'AE', 'united arab emirates': 'AE', 'emirates': 'AE',
  'usa': 'US', 'united states of america': 'US', 'america': 'US',
  'uk': 'GB', 'great britain': 'GB', 'britain': 'GB', 'england': 'GB',
  'scotland': 'GB', 'wales': 'GB', 'holland': 'NL', 'south korea': 'KR', 'korea': 'KR',
  'north korea': 'KP', 'russia': 'RU', 'iran': 'IR', 'vietnam': 'VN', 'laos': 'LA',
  'syria': 'SY', 'bolivia': 'BO', 'venezuela': 'VE', 'tanzania': 'TZ', 'moldova': 'MD',
  'brunei': 'BN', 'palestine': 'PS', 'ivory coast': 'CI', 'cote divoire': 'CI',
  'cape verde': 'CV', 'czech republic': 'CZ', 'swaziland': 'SZ', 'macedonia': 'MK',
  'east timor': 'TL', 'vatican': 'VA', 'micronesia': 'FM', 'turkiye': 'TR',
  'drc': 'CD', 'dr congo': 'CD', 'congo drc': 'CD', 'democratic republic of congo': 'CD',
  'republic of congo': 'CG', 'congo republic': 'CG', 'saudi': 'SA', 'ksa': 'SA',
  'south africa': 'ZA', 'new zealand': 'NZ', 'trinidad': 'TT',
};
// Dissolved states GeoNames still lists; offering them in the picker is a
// dead end (0 states, 0 cities). AN dissolved 2010, CS dissolved 2006.
const DEFUNCT = new Set(['AN', 'CS']);
// City names people type that differ from the dataset spelling, keyed
// "CC:norm(alias)" -> norm(canonical). Used by resolveCity and by search
// (the alias is attached to the canonical city so global search finds it).
const CITY_ALIASES = {
  'NG:ife': 'ile ife', 'NG:benin': 'benin city', 'NG:ogbomosho': 'ogbomoso',
  'NG:sagamu': 'shagamu', 'NG:oshogbo': 'osogbo', 'NG:ph': 'port harcourt',
  'NG:abuja fct': 'abuja', 'MN:ulaanbaatar': 'ulan bator', 'MM:naypyidaw': 'nay pyi taw',
  'IN:bombay': 'mumbai', 'IN:calcutta': 'kolkata', 'IN:madras': 'chennai',
  'IN:bangalore': 'bengaluru', 'IN:cochin': 'kochi', 'BD:dacca': 'dhaka',
  'CN:peking': 'beijing', 'VN:saigon': 'ho chi minh city', 'MM:rangoon': 'yangon',
  'UA:kiev': 'kyiv', 'DE:munchen': 'munich', 'DE:cologne': 'koln',
  'AT:wien': 'vienna', 'CZ:praha': 'prague', 'PL:warszawa': 'warsaw',
  'PT:lisboa': 'lisbon', 'IT:roma': 'rome', 'GR:athina': 'athens',
  'DK:kobenhavn': 'copenhagen', 'BE:bruxelles': 'brussels', 'NL:den haag': 'the hague',
  'MX:ciudad de mexico': 'mexico city', 'US:new york': 'new york city',
  'US:nyc': 'new york city', 'GB:edinburg': 'edinburgh',
};

const countries = countriesData.countries
  .filter(([code]) => !DEFUNCT.has(code))
  .map(([code, iso3, name, capital, currency, continent]) =>
    ({ code, iso3, name: String(name).trim(), capital: capital ? String(capital).trim() : capital,
       currency, continent, cityCount: 0, stateCount: 0, _names: null }));
const countryByCode = new Map(countries.map(c => [c.code, c]));
const countryByName = new Map();
for (const c of countries) {
  countryByName.set(norm(c.name), c); countryByName.set(norm(c.iso3), c);
  const aliases = Object.keys(COUNTRY_ALIASES).filter(k => COUNTRY_ALIASES[k] === c.code);
  c._names = [norm(c.name), norm(c.iso3), c.code.toLowerCase(), ...aliases];
}

const states = stateRows.map(([countryCode, code, name]) =>
  ({ countryCode, code, name, cityCount: 0,
     _names: [norm(name), ...(countryCode === 'NG' && name === 'Federal Capital Territory' ? ['fct'] : [])] }));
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
  // 87 dataset rows carry an admin1 code with no matching state row (e.g.
  // Aruba "00", Egypt "00"). Keep stateCode null for those instead of a
  // dangling code, so state checks/filtering behave consistently.
  return { id, city: name, name, countryCode, country: country ? country.name : countryCode,
    stateCode: state ? stateCode : null, state: state ? state.name : null,
    region: state ? state.name : null, lat, lon, tz,
    currency: country ? country.currency : null, population: pop,
    capital: capital === 1 ? 'national' : capital === 2 ? 'state' : null,
    _names: [norm(name)] };
});
const cityById = new Map(cities.map(c => [c.id, c]));
const citiesByCountry = new Map();
for (const c of cities) {
  if (!citiesByCountry.has(c.countryCode)) citiesByCountry.set(c.countryCode, []);
  citiesByCountry.get(c.countryCode).push(c);
}
// Attach city aliases to their canonical city for search ranking.
for (const [key, canonical] of Object.entries(CITY_ALIASES)) {
  const [cc, alias] = [key.slice(0, 2), key.slice(3)];
  const hit = (citiesByCountry.get(cc) || []).find(c => c._names[0] === canonical);
  if (hit && !hit._names.includes(alias)) hit._names.push(alias);
}
const stripPrivate = o => { const { _names, ...rest } = o; return rest; };
const publicCity = stripPrivate;

// Ranked search-as-you-type: exact > prefix > word-prefix > substring,
// then population. `q` may be empty (returns biggest places first).
// Names are pre-normalised at load (_names) — the old version re-normalised
// all 34,514 city names on every query (~80-190 ms/op under load).
function rank(list, q, popOf = () => 0, limit = Infinity) {
  const nq = norm(q);
  if (!nq) return [...list].sort((a, b) => popOf(b) - popOf(a)).slice(0, limit);
  const wordQ = ' ' + nq;
  const scored = [];
  for (const item of list) {
    let score = -1;
    for (const n of item._names) {
      let s = -1;
      if (n === nq) s = 0;
      else if (n.startsWith(nq)) s = 1;
      else if (n.includes(wordQ)) s = 2; // a word starts with the query
      else if (n.includes(nq)) s = 3;
      if (s >= 0 && (score < 0 || s < score)) score = s;
      if (score === 0) break;
    }
    if (score >= 0) scored.push([score, -popOf(item), item]);
  }
  const byRank = (a, b) => a[0] - b[0] || a[1] - b[1];
  if (scored.length <= limit) return scored.sort(byRank).map(x => x[2]);
  // Bounded top-K (binary heap, worst kept item on top): a 1-letter query
  // matches most of the 34,514 cities, and sorting all of them to show 30
  // was the slowest picker path. Exact same ordering as the full sort.
  const heap = [];
  const worse = (a, b) => byRank(a, b) > 0;
  for (const entry of scored) {
    if (heap.length < limit) {
      heap.push(entry);
      for (let i = heap.length - 1; i > 0;) {
        const p = (i - 1) >> 1;
        if (!worse(heap[i], heap[p])) break;
        [heap[i], heap[p]] = [heap[p], heap[i]]; i = p;
      }
    } else if (byRank(entry, heap[0]) < 0) {
      heap[0] = entry;
      for (let i = 0;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < heap.length && worse(heap[l], heap[m])) m = l;
        if (r < heap.length && worse(heap[r], heap[m])) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]]; i = m;
      }
    }
  }
  return heap.sort(byRank).map(x => x[2]);
}
const clampLimit = (v, dflt = 30, max = 100) =>
  Math.min(max, Math.max(1, parseInt(v, 10) || dflt));

function findCountry(input) {
  if (input == null || typeof input !== 'string') return null;
  const s = String(input).trim();
  if (!s) return null;
  return countryByCode.get(s.toUpperCase()) || countryByName.get(norm(s)) ||
    countryByCode.get(COUNTRY_ALIASES[norm(s)] || '') || null;
}
function searchCountries(q, limit) {
  return rank(countries, q, c => c.cityCount, clampLimit(limit, 30, 300)).map(stripPrivate);
}
function searchStates(countryInput, q, limit) {
  const country = findCountry(countryInput);
  if (!country) return null;
  return { country: stripPrivate(country),
    states: rank(statesByCountry.get(country.code) || [], q, s => s.cityCount,
      clampLimit(limit, 60, 300)).map(stripPrivate) };
}
function findState(countryCode, input) {
  if (!input || typeof input !== 'string') return null;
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
    if (!state) return { country: stripPrivate(country), state: null, invalidState: true, cities: [] };
    list = list.filter(c => c.stateCode === state.code);
  }
  return { country: stripPrivate(country), state: state ? stripPrivate(state) : null,
    cities: rank(list, q, c => c.population, clampLimit(limit)).map(publicCity) };
}
// Global city search (any country) — for "just type your city" shortcuts.
function searchCitiesGlobal(q, limit) {
  if (!norm(q)) return [];
  return rank(cities, q, c => c.population, clampLimit(limit)).map(publicCity);
}
// Exact picker resolution. Returns {city} | {error} — ambiguous same-name
// cities need a state; unknown places are rejected, never guessed.
function resolveCity({ id, city, country: countryInput, state: stateInput } = {}) {
  if (id != null && id !== '') {
    // Strict id: an integer (or its decimal string). true/[123]/123.5 must
    // not silently coerce to a real place.
    const valid = (typeof id === 'number' && Number.isInteger(id)) ||
      (typeof id === 'string' && /^\d+$/.test(id.trim()));
    const c = valid ? cityById.get(+id) : null;
    if (!c) return { error: 'That place is not in our location list — pick again or type it manually.' };
    if (countryInput && findCountry(countryInput)?.code !== c.countryCode)
      return { error: 'That city does not belong to the country you picked.' };
    // A city with no admin1 state in the dataset (e.g. Oranjestad, Aruba)
    // cannot contradict the picked state; only a known different state can.
    if (stateInput && c.stateCode && findState(c.countryCode, stateInput)?.code !== c.stateCode)
      return { error: 'That city does not belong to the state/region you picked.' };
    return { city: publicCity(c) };
  }
  const country = findCountry(countryInput);
  if (!country) return { error: 'Pick your country first, then your state and city.' };
  if (typeof city !== 'string' || !city.trim())
    return { error: 'Pick your city from the list, or type your location manually.' };
  const wanted = CITY_ALIASES[country.code + ':' + norm(city)] || norm(city);
  let list = (citiesByCountry.get(country.code) || []).filter(c => c._names[0] === wanted);
  if (!list.length)
    return { error: `We could not find "${String(city || '').slice(0, 60)}" in ${country.name}. Pick from the list, or type your location manually.` };
  if (stateInput) {
    const state = findState(country.code, stateInput);
    if (!state) return { error: `That state/region is not in ${country.name}.` };
    const inState = list.filter(c => c.stateCode === state.code);
    list = inState.length ? inState : list.filter(c => c.stateCode === null);
    if (!list.length)
      return { error: `We could not find that city in ${state.name}, ${country.name}. Pick from the list, or type it manually.` };
  }
  if (list.length > 1)
    return { error: stateInput
      ? `There is more than one ${list[0].city} in that state/region — pick yours from the list so we place you right.`
      : `There is more than one ${list[0].city} in ${country.name} — pick your state/region so we place you right.` };
  return { city: publicCity(list[0]) };
}
// Legacy 32-city picker sent only {city:'London'}. Keep those exact places
// working (same city/country as before) without keeping the list as primary.
// Values are [countryCode, canonical dataset name] — "New York" is
// "New York City" in the dataset and used to fail resolution outright.
const LEGACY = { lagos: ['NG', 'Lagos'], ibadan: ['NG', 'Ibadan'], abuja: ['NG', 'Abuja'],
  accra: ['GH', 'Accra'], nairobi: ['KE', 'Nairobi'], johannesburg: ['ZA', 'Johannesburg'],
  london: ['GB', 'London'], manchester: ['GB', 'Manchester'], dublin: ['IE', 'Dublin'],
  paris: ['FR', 'Paris'], berlin: ['DE', 'Berlin'], amsterdam: ['NL', 'Amsterdam'],
  madrid: ['ES', 'Madrid'], lisbon: ['PT', 'Lisbon'], toronto: ['CA', 'Toronto'],
  vancouver: ['CA', 'Vancouver'], 'new york': ['US', 'New York City'],
  houston: ['US', 'Houston'], atlanta: ['US', 'Atlanta'], 'los angeles': ['US', 'Los Angeles'],
  chicago: ['US', 'Chicago'], 'sao paulo': ['BR', 'São Paulo'],
  'mexico city': ['MX', 'Mexico City'], mumbai: ['IN', 'Mumbai'], delhi: ['IN', 'Delhi'],
  karachi: ['PK', 'Karachi'], dhaka: ['BD', 'Dhaka'], manila: ['PH', 'Manila'],
  jakarta: ['ID', 'Jakarta'], dubai: ['AE', 'Dubai'], sydney: ['AU', 'Sydney'],
  kingston: ['JM', 'Kingston'] };
function resolveLegacyCity(city) {
  if (typeof city !== 'string') return null;
  const hit = LEGACY[norm(city)];
  if (!hit) return null;
  const r = resolveCity({ city: hit[1], country: hit[0] });
  return r.city || null;
}
// Great-circle distance. Null unless BOTH ends have real, in-range
// coordinates (NaN / out-of-range used to return a plausible-looking lie).
function distanceKm(a, b) {
  const ok = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lon) &&
    Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
  if (!ok(a) || !ok(b)) return null;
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
