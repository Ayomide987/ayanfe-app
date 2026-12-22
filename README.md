# Ayanfe — MVP v1 web app / PWA

*Àyànfẹ́ — the one I specifically chose to love.* A private home for exactly two
people, anywhere: daily question, goals, dates, shareable love letters, real
two-phone Ludo, and period care she controls. Built from `../CONCEPT.md`.
**Deploy-ready for testing (Alonge approved logo + test deploy, 21 Dec 2026).**
Not deployed yet, no hosting bought, no payments faked. See Deploy below.

## Run it locally (2 minutes)

Requires Node ≥ 22 (uses built-in `node:sqlite` — **zero dependencies, no
`npm install`**).

```bash
cd ~/workspace/ayanfe-couples-app/app
npm run seed     # demo couple: Tunde (Lagos) + Amara (Toronto)
npm start        # http://localhost:4173
npm test         # 49 tests: Ludo + HTTP couple flow + gift webhook + location + audit + round-2 regressions
```

**Demo logins (local only):**
- `tunde@ayanfe.local` / `ayanfe1234` (Lagos)
- `amara@ayanfe.local` / `ayanfe1234` (Toronto)

Open one in a normal window and the other in a private/incognito window (or a
second browser/phone on the same network) to feel the two-phone flows: answer
today's question on both sides to unlock the reveal, roll Ludo on one side and
watch the other update within ~3 seconds. To start fresh, delete `data/`.

## What's built and working

- **Auth** — register/login (18+ confirmation must be exactly `true`),
  scrypt-hashed passwords, httpOnly session cookies (hashed at rest, 30 days),
  CSRF double-submit on every mutation, login/register rate limits, dummy-hash
  timing for unknown emails, SameSite=Lax, Secure cookies + HSTS in
  production, API responses `Cache-Control: no-store`.
- **Couple connect** — invite code (one partner only, enforced both ways),
  special names, relationship start date → days together, each partner's
  city/state/country/timezone from the location picker below, dual clock,
  haversine distance ("8,932 km apart. Still us." for Lagos–Toronto).
- **Today** — daily question from a bank of **64** specific questions, dealt
  as a seeded permutation cycle per couple (no repeats until the bank is
  exhausted, then a fresh cycle); both must answer before either sees the
  other's answer, and answers seal once both are in; streak counts
  consecutive both-answered days.
- **Goals** — all 10 categories (devotion optional, finance, career, health,
  home, family, communication, learning, travel, wedding prep), 14 templates,
  both-partner progress check-ins, mark done, weekly review
  (grateful / hard / hopeful, one per week per couple). Free tier: 3 active goals; Premium gate returns
  an honest 402 beyond that.
- **Dates** — plan a date (place, when, budget + currency, countdown in days),
  date-jar ideas (15, long-distance friendly).
- **Letters (viral loop)** — 5 templates (I miss you / I'm sorry / Happy
  birthday / Will you be mine? / Just because) + your own words + custom
  questions. Public wax-seal page at `/l/:slug` opens **without an account**,
  answers post back (capped per letter), creator sees them in the Letters
  tab and can close (`POST /api/letters/:id/close`, link returns 410) or
  delete (`DELETE /api/letters/:id`) a letter. OpenGraph tags for WhatsApp
  previews. Copy-link button included.
- **Ludo, romantic** — real rules, server-authoritative, dice rolled on the
  server: 2 players × 4 pieces, 6 to leave base, capture to base, safe squares
  (starts + stars), home column, exact roll to finish, extra turn on
  6/capture/home, three consecutive sixes forfeit the turn. Both accounts play
  from different browsers; the board polls every 3 s. House rules in
  `lib/ludo.js`, unit-tested. On top: **romantic lines** (preset categories —
  capture/flirty/sweet/teasing/encouragement/winning/losing — tap to send,
  plus free text; generic taunt chat removed), **romantic stakes** chosen
  before play ("winner chooses our next date"), **game library** (finished
  games saved with winner/score/stake/captures, win counts, win streaks, best
  moments), **rematch** (ask → partner accepts, loser goes first; no new
  game mid-game, and after a finish the rematch flow is the only way back
  in), winner
  celebration letter with floating hearts, and **save to Memories**
  (`memories` table, `/api/memories`).
- **Care** — log period start, cycle/period length, next-3 predictions
  labelled *"estimate only, not medical/contraception advice"*. Sharing is
  **private by default**; she chooses nothing / next date only / date +
  gentle partner reminders. Partner endpoint enforces it server-side.
- **Premium + pay for your partner** — ₦1,000/month, ₦10,000/year, "one pays,
  both unlock" (premium state is couple-wide). Checkout offers **Pay for us**
  or **Gift Premium to [partner's special name]** with gift message, surprise
  letter reveal (hidden from the recipient — existence included — until
  payment activates it; quiet pending gifts hide their message too) or quiet
  unlock, exact expiry, and renewal owner (payer / none / partner only if
  the partner personally accepts takeover on an active gift — payer cannot
  assign it, partner is never charged for a gift, pay-for-us renewal stays
  with the payer). Cancel: pending cancels now, active runs to expiry with
  renewal stopped. **Premium belongs to the payer**: partner coverage comes
  from the active gift tied to the current couple, so on unlink/delete the
  payer keeps solo Premium, the ex loses it, and a new partner never
  inherits an ex's payment; renewals stack, never downgrade. **Squad is
  stubbed cleanly**: checkout saves a `pending_payment` gift and returns
  `501 not configured` until `SQUAD_SECRET_KEY` exists — nothing charged, no
  fake Premium. The webhook verifies HMAC over the **raw body** and only
  activates on an exact success event with the exact kobo amount, NGN
  currency, matching metadata (when present) and a fresh provider
  reference; dissolved couples never activate (payload shape to re-verify
  in Squad sandbox). Store builds must use Play Billing / Apple IAP in-app;
  gift checkout is web/Squad inside store rules.
- **Cover this date / goal money** — pledge an amount (≥1, in the date's
  currency) toward a planned date or shared goal (`POST /api/contributions`);
  only the payer can mark it settled, and settled cannot revert. Honest
  tracking only: Ayanfe holds no money in v1, the pledge is recorded and
  partners settle directly.
- **Location picker (country → state/region → city)** — signup and profile
  pick country first, then state/region, then city, search-as-you-type over
  an embedded dataset: **252 countries/territories, 3,803 states/regions,
  34,514 cities/towns**, including **Nigeria complete — all 36 states + FCT,
  every state capital and 485 towns** (5–24 per state). Each place carries
  coordinates, IANA time zone and currency; distance is the real haversine
  km between the two chosen places. Data: GeoNames
  (https://www.geonames.org/), **CC BY 4.0** — attribution in
  `data-geo/README.md`, `lib/geo.js` and `/api/geo/meta`; rebuild with
  `scripts/build-geo.js`. API for the native app: `GET /api/geo/countries?q=`,
  `/api/geo/states?country=NG&q=`, `/api/geo/cities?country=NG&state=Oyo&q=`,
  `/api/geo/search?q=`, `/api/geo/meta` (public, cacheable). Signup/profile
  accept `{geoId}` or `{countryCode, state, city}`; unknown/ambiguous places
  are rejected, client-supplied coordinates are ignored, and a picked place
  owns its time zone/currency (client overrides are ignored).
- **Manual location (fallback)** — anywhere not listed: free-text city,
  optional state/region, country, IANA time zone and currency (validated
  server-side). Dual clocks/dates/budgets use it; distance km shows only
  when both partners have known coordinates, otherwise it is hidden with an
  honest note — never estimated. Legacy `{city:'Lagos'}` clients still work.
- **PWA** — manifest, icon, service worker caching only the app shell (API and
  letters always hit the network), mobile-first plum/burgundy + cream + gold,
  Cormorant Garamond + Outfit.
- **Privacy** — export my data (JSON download; gifts redacted through the
  same view as the Premium tab, partner-shared check-ins/reviews/pledges
  included, no raw push endpoints), delete account, unlink partner (typed
  confirmations; outstanding invites and pending couple payments die with
  the couple), city-level location only, no GPS.

## Honestly stubbed / not yet

- **Payments**: Squad checkout + webhook fulfilment need real keys and sandbox
  verification against Squad's docs (amounts in kobo noted in code). Until
  then Premium cannot be bought — by design.
- **Postgres**: SQLite locally (file in `data/`). All SQL is standard and
  isolated in `lib/db.js`; for production, swap that module for a `pg`-backed
  one with the same schema and set `DATABASE_URL`. The server warns if
  `DATABASE_URL` is set while still on SQLite.
- **Email (password reset)**: flow is live — `POST /api/password/forgot`
  (generic response, no enumeration, rate-limited) creates a hashed,
  1-hour, single-use token — repeat requests never invalidate a live token,
  and links are built only from `APP_ORIGIN` (never Host/forwarded headers;
  unset/invalid `APP_ORIGIN` = nothing sent, logged). `POST
  /api/password/reset` sets the new
  password and kills all sessions; UI has Forgot password + `/?reset=`
  landing. Sending needs a provider: set `EMAIL_PROVIDER=resend|brevo`
  + key + `EMAIL_FROM` (verified domain) — until then nothing is sent
  and the server logs so honestly (`lib/mailer.js`). Invites stay
  code/link sharing, which fits WhatsApp.
- **Push**: subscription storage is live (`/api/push/subscribe`,
  `/api/push/config`, service-worker push handler, discreet copy).
  Sending is FCM-ready (`lib/push.js`): set `FCM_PROJECT_ID` +
  `FCM_ACCESS_TOKEN` from the Firebase project in launch week; web
  needs `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` and the RFC 8291
  web-push sender still to wire. Until then `sendToUser` returns
  `{configured:false, sent:0}` — never faked.
- **Realtime**: Ludo uses 3-second polling (feels live, survives bad network);
  websockets are a later upgrade.
- **Content depth**: 64 questions, 15 date ideas — seeds to grow,
  per concept (native-written per culture later).
- No admin panel, no analytics, no weather/places APIs (concept v2+).

## Environment variables

| Var | Purpose | Default |
|---|---|---|
| `PORT` | HTTP port (Render sets this) | `4173` |
| `HOST` | Bind address | `0.0.0.0` |
| `DATA_DIR` | Directory for the SQLite file | `./data` |
| `DB_FILE` | SQLite file path (overrides `DATA_DIR`) | `$DATA_DIR/ayanfe.db` |
| `SEED_DEMO` | `1` = seed demo couple on first boot (testing only) | — |
| `DATABASE_URL` | Postgres (production swap, see above) | — |
| `NODE_ENV` | `production` → Secure cookies + HSTS | — |
| `TRUST_PROXY` | `1` = trust `x-forwarded-for`/`-proto` for IP/cookies (only behind your own proxy) | — |
| `SQUAD_SECRET_KEY` | Squad checkout (stub until set) | — |
| `SQUAD_WEBHOOK_SECRET` | Squad webhook HMAC | — |
| `APP_ORIGIN` | **Required** https origin for password-reset links (http only for localhost); unset = reset mail not sent | — |
| `EMAIL_PROVIDER` | `resend` or `brevo` (password-reset mail) | — |
| `RESEND_API_KEY` / `BREVO_API_KEY` | Email provider key | — |
| `EMAIL_FROM` | Verified sender address | — |
| `FCM_PROJECT_ID` / `FCM_ACCESS_TOKEN` | Firebase push sending | — |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Web push keys | — |

## Deploy

Health checks: `GET /healthz` and `GET /api/health` (both ping the DB).

### Render free — TESTING ONLY (fastest link to share)
1. Push this `app/` folder to a GitHub repo (e.g. `ayanfe-app`), root = this folder.
   Never commit `data/`, `*.db*` or `.env` (already in `.gitignore`).
2. Render dashboard → **New → Blueprint** → connect the repo. `render.yaml`
   creates web service `ayanfe-app`: Node 22, build `true` (zero deps),
   start `node server.js`, health check `/healthz`, env `NODE_ENV=production`,
   `DATA_DIR=/tmp/ayanfe-data`, `SEED_DEMO=1`.
   (Manual alternative: New Web Service → runtime Node → build command empty →
   start `node server.js` → add the same env vars. Do not set `PORT`; Render does.)
3. Open `https://ayanfe-app.onrender.com/healthz`, then the root URL.
   Demo logins above work because `SEED_DEMO=1`.
4. **Honest warning:** Render free disk is ephemeral and the service sleeps
   after inactivity (slow first load). SQLite accounts/letters/games can
   **vanish on redeploy or restart**. Perfect for Alonge + testers to play;
   never put real couples' data on it. Set `SEED_DEMO=0` before any real user.

### VPS — real couples (recommended)
Docker (simplest, persistent volume):
```bash
docker build -t ayanfe .
docker run -d --name ayanfe --restart unless-stopped \
  -e NODE_ENV=production -e SEED_DEMO=0 \
  -v ayanfe-data:/data -p 4173:4173 ayanfe
curl localhost:4173/healthz
```
Put Caddy/Nginx with HTTPS in front (required for PWA install + Secure
cookies; the app also trusts `x-forwarded-proto: https`). Back up the
`/data` volume nightly and test a restore. Or without Docker: Node 22 +
systemd/pm2, `DATA_DIR=/var/lib/ayanfe`, same reverse proxy.
Later: Postgres swap (`lib/db.js`) when couples outgrow one SQLite file.

**Before public launch:** Squad keys + sandbox test, domain/trademark/CAC
checks, password-reset email, privacy policy + NDPA/GDPR basics, 18+ gate
copy review, backups tested, `SEED_DEMO=0`.

## Architecture

```
server.js          HTTP server, API routes, public letter page (no framework)
lib/db.js          SQLite schema (Postgres-ready)
lib/ludo.js        Pure Ludo rules engine (unit-tested)
lib/content.js     Questions, templates, date jar (legacy 32 cities, deprecated)
lib/geo.js         Location picker: search/resolve/distance over data-geo/
data-geo/          Embedded GeoNames extract (CC BY 4.0) + README
scripts/build-geo.js  Rebuild data-geo/ from GeoNames dumps
public/            PWA shell: index.html, app.js (vanilla SPA), styles.css,
                   manifest.webmanifest, sw.js, icon.svg
seed.js            Demo couple (lib/seed.js shared with SEED_DEMO boot seed)
render.yaml        Render Blueprint (free-tier testing)
Dockerfile         VPS image, /data volume, healthcheck
test/              ludo + api (full HTTP flow) + gift-webhook + games + location
                   + audit (full functional audit, see ../launch/FUNCTIONAL-AUDIT.md)
```

## Test results (22 Dec 2026, after round-2 audit fixes)

```
ℹ tests 49 · pass 49 · fail 0
```
(40 before + 9 round-2 regression tests in `test/audit.test.js`: reset-link
host poisoning/token invalidation, webhook raw-body/exact-success/kobo/
metadata/unique-ref, premium payer-ownership across unlink/delete/new
partner, gift seen/renewal status + export redaction, invite revocation +
oracle counting, letter close/delete/caps, Ludo rematch-only flow, sealed
daily answers, contribution/care/goal/review rules, push SSRF + creation
caps, geo limits, no-store/HSTS, picker tz/currency ownership.)

Also verified live by curl: seed → login → `/api/me` (Lagos–Toronto,
8,926 km, 1,041 days together) → today's question → letter created, public
page opened and answered without an account → premium checkout honest `501`
→ Ludo game created and rolled a 6 with legal moves returned.
