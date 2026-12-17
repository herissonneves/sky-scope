# Sky Scope

A small weather web app built with **TypeScript**, **Vite**, and **React 19**. It shows **current conditions for your location** (when you press "Usar minha localização", or on load if you already allowed it) or for a **city you search for**. The UI displays temperature, feels-like, humidity, and wind, with clear loading and error states.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite)](https://vitejs.dev/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)

---

## Overview

**Sky Scope** uses the [OpenWeatherMap](https://openweathermap.org/) **Geocoding API 1.0** (forward and reverse), **One Call API 3.0** (current conditions; other blocks excluded via query params), and the browser **Geolocation API** for optional GPS-based lookup.

The UI uses **CSS Modules** and global **design tokens** (light/dark and contrast variants) under `src/styles/variables/`.

### Highlights

- **Local weather** — the browser asks for the location only after you press "Usar minha localização"; if you already granted permission, the app loads it on its own. It reverse-geocodes a place label and fetches the current weather (same cards as search)
- **City search** — forward geocoding; when several places share the name (e.g. Santa Maria), you choose one from a list
- **Session-scoped caching** — successful API JSON is stored in `sessionStorage` with a TTL to cut duplicate calls (not used for mock responses)
- **Accessible** — screen readers hear progress, errors and a weather summary; labelled search landmark; visible keyboard focus; follows the system's light/dark, high-contrast and reduced-motion settings (checked with `eslint-plugin-jsx-a11y` and axe-core tests)
- **Optional mock mode** — no key or network required for local demos (see [`src/mocks/README.md`](src/mocks/README.md))

---

## Tech stack

| Area                | Choice                                                                   |
| ------------------- | ------------------------------------------------------------------------ |
| Runtime / bundler   | Vite 8                                                                   |
| Language            | TypeScript 5.9                                                           |
| UI                  | React 19 + CSS Modules                                                   |
| Theming             | CSS custom properties (Material-style tokens)                            |
| Weather & geocoding | OpenWeatherMap (Geocoding 1.0 + One Call 3.0)                            |
| Package manager     | pnpm 12                                                                  |
| Lint / format       | ESLint 9 (flat config), TypeScript ESLint, React / React Hooks, Prettier |
| Tests               | Vitest + jsdom + Testing Library; Playwright + axe-core (E2E)            |
| CI                  | GitHub Actions (lint, format, typecheck, tests, build, audit, E2E)       |

---

## Prerequisites

- **Node.js** 24 (what CI and Vercel use, pinned in `engines` and `.nvmrc`, so `nvm use` or `fnm use` picks it; 20.19+ also works locally)
- **pnpm** 10+ (recommended; the repo pins a `packageManager` field in `package.json`)
- An OpenWeatherMap **API key** when not using mocks ([create an account](https://openweathermap.org/api))

---

## Setup

```bash
git clone https://github.com/herissonneves/sky-scope.git
cd sky-scope
pnpm install
```

### Environment variables

Copy `.env.example` to `.env` and set:

| Variable                                | Description                                                                                                           |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `OPEN_WEATHER_API_KEY`                  | OpenWeatherMap API key, read only on the server by the `/api/openweather` proxy (not required when mocks are enabled) |
| `VITE_USE_MOCK_API`                     | Set to `true` to use built-in mock responses instead of the network                                                   |
| `OPEN_WEATHER_DAILY_LIMIT`              | Optional. Max One Call requests the proxy sends to OpenWeather per UTC day (default `1000`)                           |
| `OPEN_WEATHER_IP_LIMIT_PER_MINUTE`      | Optional. Max proxy requests per client IP per minute (default `20`)                                                  |
| `OPEN_WEATHER_IP_LIMIT_PER_DAY`         | Optional. Max proxy requests per client IP per UTC day (default `60`)                                                 |
| `CLIENT_ERROR_LIMIT_PER_MINUTE`         | Optional. Max frontend error reports accepted per client IP per minute (default `10`)                                 |
| `CSP_REPORT_LIMIT_PER_MINUTE`           | Optional. Max CSP violation reports accepted per client IP per minute (default `10`)                                  |
| `REPORT_ALERT_THRESHOLD`                | Optional. Frontend error (or CSP) reports, from all clients, that trigger an alert within the window (default `5`)    |
| `REPORT_ALERT_WINDOW_MINUTES`           | Optional. Length of that alert window in minutes (default `10`)                                                       |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | Required in production, optional locally. Upstash Redis REST credentials that make the limits global                  |
| `ALERT_WEBHOOK_URL`                     | Optional. Discord or Slack incoming-webhook URL that receives operational alerts (see **Alerts** below)               |

```env
OPEN_WEATHER_API_KEY=your_key_here
VITE_USE_MOCK_API=false
```

> **Why no `VITE_` prefix:** `VITE_*` variables are embedded in the public JavaScript bundle. The browser calls `/api/openweather` instead, and that function (`api/openweather.ts`) adds the key on the server. During `pnpm dev`, Vite serves the same function, so no extra tooling is needed.

### Deploy (Vercel)

1. Import the repository in Vercel (the Vite preset is detected automatically).
2. In **Settings → Environment Variables**, add `OPEN_WEATHER_API_KEY`.
3. Deploy. `api/openweather.ts` becomes a Vercel Function at `/api/openweather`.

The proxy protects the OpenWeather quota in layers:

- **Validation.** Only the three endpoints the app uses are allowed, and each has its own parameter rules (city name up to 100 characters, `limit` 1 to 5, valid latitude and longitude). Anything else is dropped or answered with `400`. Requests that a browser marks as coming from another site get `403`.
- **Rounded coordinates.** Latitude and longitude are rounded to 2 decimals (about 1 km) in the browser and again in the proxy, so the exact position never leaves the device and nearby users share cache entries.
- **Per-IP limit.** Each client IP can make 20 requests per minute and 60 per UTC day, about 30 lookups (`429` after that, with `code: "client_minute"` or `"client_day"`), so a few clients can't use up the quota for everyone. IPv6 clients are counted by their /64 prefix, since one user can switch addresses inside it at will. A request blocked here never counts against the daily cap.
- **Daily cap.** At most **1000 One Call requests per UTC day** reach OpenWeather (`429` with `code: "daily_quota"` after that). Geocoding has its own free quota and is only covered by the per-IP limit.
- **CDN cache.** Successful responses carry `Cache-Control`: 10 minutes for current weather and 24 hours for geocoding, so the Vercel CDN answers repeated lookups without spending calls.
- **Timeouts.** OpenWeather gets 5 seconds and Redis 2 seconds; the browser gives up after 10 seconds.
- **OpenWeather errors.** An error status from OpenWeather (or no answer at all) reaches the browser as `502` with `code: "upstream_error"`, never with OpenWeather's own status or body; the page says the weather service is unavailable. The original status goes to the log as `upstreamStatus`.

Serverless instances don't share memory, so for hard global limits connect a free **Upstash Redis** database (Vercel → Storage → Marketplace → Upstash). Vercel adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`, and the proxy uses them for the counters automatically. All of a request's counters take a single Redis round trip (one Lua script). Without Redis each instance counts on its own, which is fine for `pnpm dev` and preview deployments; in production (`VERCEL_ENV=production`) the proxy refuses calls with `503` and logs why, so a missing Redis never silently lifts the cap. If Redis is configured but unreachable, slow, or answers something unexpected, the proxy refuses calls (`503`) instead of risking going over the limit.

**Frontend monitoring.** Uncaught errors, unhandled promise rejections and React render errors (caught by an `ErrorBoundary` that shows a "Recarregar" button instead of a blank page) are sent to `POST /api/client-error`, which writes one JSON line with `"event":"client_error"` to the same Vercel function logs as the proxy. It accepts same-origin requests only, bodies up to 16 KB (a larger `Content-Length` is refused before the body is read) and 10 reports per IP per minute (`CLIENT_ERROR_LIMIT_PER_MINUTE`); the browser sends at most 5 per page load, with the page path but never the query string. Page views and Core Web Vitals use **Vercel Web Analytics** and **Speed Insights** (cookieless, served from `/_vercel/…` on this origin, so the CSP needs no change): turn both on in the Vercel project (**Analytics** and **Speed Insights** tabs) for the data to show up.

**CSP violations.** The CSP sends violation reports to `POST /api/csp-report`: through the Reporting API (`report-to csp-endpoint`, with `Reporting-Endpoints: csp-endpoint="/api/csp-report"`) in browsers that support it, and `report-uri` in the others. Each violation is logged as `"event":"csp_violation"` (directive, blocked URL and source without query strings), violations caused by browser extensions are dropped, and the endpoint has the same limits as `/api/client-error` (`CSP_REPORT_LIMIT_PER_MINUTE`).

**Security headers.** `vercel.json` sends a strict Content-Security-Policy (scripts, styles, fonts and requests only from the site itself, no inline scripts, no framing), plus `Permissions-Policy` (location only for this site), `Referrer-Policy`, `X-Content-Type-Options`, `Cross-Origin-Opener-Policy` and HSTS. The theme script lives in `public/theme.js` for that reason, and Roboto is self-hosted through `@fontsource/roboto` instead of Google Fonts. Because of the CSP, the Vercel toolbar does not load on preview deployments.

**Logs.** Every request writes one JSON line with `"event":"openweather_proxy"` (endpoint, status, upstream status, daily count, duration) to the Vercel function logs; server-side failures go to the error log with their cause. When the daily count reaches 80% of the cap, the proxy logs `"event":"openweather_quota_warning"`.

**Alerts.** The Vercel Hobby plan keeps function logs only briefly, so the events that need a person also go to a chat: set `ALERT_WEBHOOK_URL` to a Discord channel webhook (channel settings → Integrations → Webhooks) or a Slack incoming webhook. You get a message when the day reaches 80% of the One Call cap, when the cap is used up, when Redis fails (the proxy is answering `503`), when OpenWeather answers `401`, `403`, `429` or `5xx` (revoked key, inactive One Call subscription, OpenWeather's own limit or an outage), and when frontend errors or CSP violations pile up (`REPORT_ALERT_THRESHOLD` reports within `REPORT_ALERT_WINDOW_MINUTES`, 5 in 10 minutes by default, counted across all clients, so one odd browser or a forged report doesn't ping anyone). Each kind is sent at most once every 10 minutes per instance, alerts never contain text sent by browsers, and every alert is also logged as `"event":"alert"`.

**Error reports and builds.** Each frontend report carries `release`, the short commit of the deploy (from `VERCEL_GIT_COMMIT_SHA`, `dev` locally). The build writes source maps next to the bundle (`dist/assets/*.js.map`, not linked from the code), so a minified stack from a report can be decoded against the map of that commit.

One Call 3.0 is billed per call, so as a second safeguard also set a **daily call limit** in your [OpenWeather billing plan](https://home.openweathermap.org/subscriptions).

---

## Scripts

```bash
pnpm dev          # dev server (default: http://localhost:5173)
pnpm build        # production build → dist/
pnpm preview      # serve the production build locally (with the vercel.json headers and the api/ functions)
pnpm lint         # ESLint
pnpm lint:fix     # ESLint with --fix
pnpm format       # Prettier (write)
pnpm format:check # Prettier (check only, as in CI)
pnpm typecheck    # tsc for the app (src/) and for the proxy, tests and configs
pnpm test         # Vitest, single run
pnpm test:watch   # Vitest in watch mode
pnpm test:coverage # Vitest with a v8 coverage report (coverage/)
pnpm test:e2e     # Playwright: builds in mock mode and tests it in desktop Chrome, iPhone (WebKit) and Pixel 7
```

App tests sit next to the code they cover (`src/**/*.test.ts(x)`). The proxy tests live in
`tests/api/` rather than `api/`, because Vercel turns every file under `api/` into a function.
They mock `fetch`, so OpenWeather and Upstash Redis are never called and no secrets are needed.
The end-to-end tests in `e2e/` build the app in mock mode (no API key needed), serve it with
`vite preview` under the same security headers as `vercel.json`, and drive it in Chromium: city
search, choosing between places with the same name, the location button, axe accessibility checks,
no CSP violations, and error reporting. The first run needs the browser:
`pnpm exec playwright install chromium`.

The CI workflow (`.github/workflows/ci.yml`) runs lint, Prettier, typecheck, unit tests with coverage, build
and `pnpm audit --prod` in one job and the E2E tests in another, on every pull request and on
pushes to `main`. Dependabot (`.github/dependabot.yml`) opens weekly update PRs for npm packages
(minor and patch grouped, releases younger than 3 days skipped) and GitHub Actions.

---

## Features (current)

| Feature                | Notes                                                                                                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GPS weather**        | `navigator.geolocation` without high accuracy (city level is enough), 10s timeout, 5-minute `maximumAge`; coordinates cached briefly in `sessionStorage` before calling the weather stack |
| **Reverse geocode**    | Place name for map coordinates via OpenWeather reverse endpoint (cached like other API JSON)                                                                                              |
| **City search**        | Forward geocode (distinct places, repeats removed) → the user picks one if there are several → One Call; prefers `local_names.pt` for the label when present                              |
| **Current conditions** | °C and Portuguese descriptions from the API (`units=metric&lang=pt_br`, set by the proxy); wind m/s → km/h                                                                                |
| **Client cache**       | `sessionStorage` TTL (default 10 minutes) for geocode, reverse geocode, and One Call payloads when not in mock mode                                                                       |
| **Mocks**              | Fixtures + simulated latency; see [`src/mocks/README.md`](src/mocks/README.md)                                                                                                            |

---

## Roadmap (ideas)

- Hourly or multi-day sections if the API surface expands
- Optional `units=metric` on API calls and a UI toggle (°C / °F)
- Persist cache preferences (e.g. TTL) via env or settings

---

## Project structure

```text
sky-scope/
├── index.html
├── vite.config.ts
├── eslint.config.js
├── tsconfig.json              # References the two below (used by editors and typed lint)
├── tsconfig.app.json          # Browser code in src/
├── tsconfig.node.json         # Functions, tests and config files (Node)
├── api/
│   ├── openweather.ts          # Vercel Function: OpenWeather proxy (holds the API key)
│   ├── client-error.ts         # Vercel Function: logs errors reported by the browser
│   ├── csp-report.ts           # Vercel Function: logs CSP violation reports
│   └── _lib/rateLimit.ts       # Shared counters (Upstash Redis or in-memory), client IP, env limits
├── public/
│   └── theme.js                # Sets the light/dark/high-contrast theme before first paint
└── src/
    ├── main.tsx                # React bootstrap
    ├── App.tsx                 # Root component
    ├── vite-env.d.ts
    ├── components/             # Presentational React components + *.module.css
    ├── hooks/
    │   ├── useWeather.ts       # Page state: location, city search and choice, status
    │   └── weatherMessages.ts  # Typed errors → Portuguese messages
    ├── lib/
    │   ├── weatherApi.ts       # Geocode, reverse geocode, One Call, city/coords flows
    │   ├── geolocation.ts      # Browser Geolocation + short-lived session cache
    │   ├── formatWeather.ts    # API payload → strings shown on the page
    │   ├── errors.ts           # Typed errors thrown by the weather client
    │   ├── types.ts            # API-aligned TypeScript types
    │   ├── cache/              # sessionStorage TTL helpers + cache key builders
    │   └── openWeather/        # Config, URL builders, fetch helper
    ├── mocks/                  # Mock API responses (optional)
    └── styles/
        ├── global.css
        └── variables/          # Theme token layers
```

---

## Contributing

1. Fork the repository
2. Create a branch (`git checkout -b feature/your-feature`)
3. Commit with clear messages (Conventional Commits are welcome)
4. Push and open a Pull Request

---

## License

This project is licensed under the **MIT License** — see [`LICENSE`](LICENSE).

---

## Author

- GitHub: [@herissonneves](https://github.com/herissonneves)
- LinkedIn: [Herisson Neves](https://linkedin.com/in/herissonneves)

---

## Acknowledgements

- [OpenWeatherMap](https://openweathermap.org/) for weather and geocoding APIs
- [Vite](https://vitejs.dev/) for the dev and build toolchain
- [React](https://react.dev/) for the UI layer

Built by Herisson Neves.
