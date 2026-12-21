# Location dataset — country → state/region → city

Embedded dataset for the Ayanfe location picker (signup + profile + native
app via `/api/geo/*`). Loaded by `../lib/geo.js`; no runtime network calls,
zero dependencies.

## Source & licence

**GeoNames geographical database** — https://www.geonames.org/
Licensed under **Creative Commons Attribution 4.0 (CC BY 4.0)** —
https://creativecommons.org/licenses/by/4.0/

Attribution: *Location data © GeoNames contributors, CC BY 4.0.*
This attribution is kept here, in `lib/geo.js`, in the app README and in the
`/api/geo/meta` + `/api/meta` responses. The files here are a filtered,
reformatted extract (place names, admin divisions, coordinates, time zones,
currencies — factual data), not a wholesale copy of the GeoNames database.

## Coverage (built 2026-12-21)

| | Count |
|---|---|
| Countries / territories | 252 (every GeoNames `countryInfo` row; 8 are uninhabited/defunct with no listed towns — manual entry covers them) |
| States / regions (admin1) | 3,803 |
| Cities / towns | 34,514 |
| Nigeria states + FCT | 37 (36 states + Federal Capital Territory) |
| Nigeria cities / towns | 485 — every state capital (incl. Ikeja, Ado-Ekiti, Birnin Kebbi, Dutse, Damaturu) plus major towns in every state (5–24 per state) |

Selection: all of GeoNames `cities15000` (population ≥ 15,000, plus national
capitals) **plus** Nigerian populated places from the `NG` dump with
population ≥ 5,000 or state-capital status (213 extra Nigerian towns beyond
`cities15000`). Every city row carries coordinates, IANA time zone and
population; currency comes from its country.

Known limits, honestly: towns under ~15,000 outside Nigeria (and under
~5,000 inside Nigeria) are not listed — manual entry is the fallback and
always available. Some states/regions worldwide have no listed city yet
(the API returns `cityCount` so clients can say so). Population figures are
GeoNames estimates and are only used to rank search results.

## Files

- `countries.json` — `{meta, countries: [[code, iso3, name, capital, currency, continent]]}`
- `states.json` — `{states: [[countryCode, admin1Code, name]]}` (Nigeria names normalised: "Rivers", not "Rivers State"; FCT spelled out)
- `cities.json` — `{cities: [[geonameId, name, countryCode, admin1Code, lat, lon, tz, population, capitalFlag]]}` (`capitalFlag`: 1 national, 2 state/region, 0 other)

## Rebuild

```bash
mkdir -p /tmp/geo && cd /tmp/geo
curl -O https://download.geonames.org/export/dump/countryInfo.txt
curl -O https://download.geonames.org/export/dump/admin1CodesASCII.txt
curl -O https://download.geonames.org/export/dump/cities15000.zip
curl -O https://download.geonames.org/export/dump/NG.zip
unzip -o cities15000.zip && unzip -o NG.zip
cd ~/workspace/ayanfe-couples-app/app
node scripts/build-geo.js /tmp/geo
npm test   # location tests assert coverage, capitals, distance, invalids
```
