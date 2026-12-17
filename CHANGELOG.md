# Changelog

All notable changes to **Sky Scope** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.0.0] - 2026-12-17

### Upgrading from 1.0.0

- **The API key moved to the server.** Rename `VITE_OPEN_WEATHER_API_KEY` to `OPEN_WEATHER_API_KEY` in Vercel (and `.env`): only the `/api/openweather` proxy reads it, and the old variable is no longer used. Revoke the 1.0.0 key, since it shipped in the public bundle.
- **Production needs Upstash Redis.** Connect it in Vercel (Storage → Marketplace → Upstash), which sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Without it the proxy answers `503` in production instead of running without a shared daily cap.
- **Node 24** (`engines` and `.nvmrc`).
- Optional: `ALERT_WEBHOOK_URL` for alerts, and the limits listed in `.env.example`.

### Added

- **CSP violation reports** — the CSP names `POST /api/csp-report` (`report-to` with `Reporting-Endpoints`, plus `report-uri` for older browsers). Violations are logged as `"event":"csp_violation"` without query strings; browser-extension noise is dropped.
- **Mobile E2E** — the Playwright suite also runs on an iPhone 15 (WebKit) and a Pixel 7.
- **Favicon and meta tags** — an SVG favicon (no more `/favicon.ico` 404 on every visit), a `meta description`, and `theme-color` for light and dark.
- **Alerts** — with `ALERT_WEBHOOK_URL` (Discord or Slack webhook), the proxy sends a chat message when the day reaches 80% of the One Call cap, when the cap is used up and when Redis fails, and `/api/client-error` when a browser reports an error. Fixed texts only, at most one per kind every 10 minutes per instance.
- **Release in error reports** — frontend reports carry the deploy's short commit, and the build writes hidden source maps to decode their stacks.
- **Daily API cap** — the `/api/openweather` proxy sends at most 1000 calls per UTC day to OpenWeather (`OPEN_WEATHER_DAILY_LIMIT`), answering `429` after that. The counter uses Upstash Redis when configured so it holds across serverless instances.
- **CDN caching** — successful proxy responses are cached for 10 minutes at the Vercel edge.
- **Tests** — Vitest suite for the API client, session cache, geolocation, UI and the `/api/openweather` proxy (daily limit, Redis counter, cache headers), with `fetch` and Redis mocked.
- **Test coverage** — 100% of statements, branches, functions and lines across `src/` and `api/`; CI fails below 95%.
- **CI** — GitHub Actions workflow running lint, typecheck, tests and build on pull requests and `main`.
- **Dependabot auto-merge** — Dependabot PRs with only patch updates get auto-merge (squash) turned on and merge once the required checks pass; minor and major updates still wait for review.
- **Per-IP limit** — the proxy allows 20 requests per minute and 200 per UTC day per client IP (`OPEN_WEATHER_IP_LIMIT_PER_MINUTE`, `OPEN_WEATHER_IP_LIMIT_PER_DAY`), so one client can't use up the shared quota.
- **Parameter validation** — the proxy checks each endpoint's parameters, forwards only those, and rejects cross-site browser requests.
- **Proxy logs** — one JSON log line per request and a warning at 80% of the daily cap.
- **Timeouts** — 5 s for OpenWeather and 2 s for Redis in the proxy, 10 s in the browser.

- **Accessibility** — status messages, errors and a one-line weather summary are announced to screen readers (`role="status"`); the search is a labelled `role="search"` form; the page has a `<main>` landmark and an `<h1>`; keyboard focus is always visible; transitions respect `prefers-reduced-motion`; the high-contrast themes follow `prefers-contrast: more`.
- **Accessibility checks** — `eslint-plugin-jsx-a11y` in lint and axe-core tests on the main states of the page.

- **Security headers** — `vercel.json` adds a strict Content-Security-Policy, `Permissions-Policy`, `Referrer-Policy`, `X-Content-Type-Options`, `Cross-Origin-Opener-Policy` and HSTS, and a one-year immutable cache for hashed build assets.

- **Weather condition** — the temperature card shows the condition in Portuguese (e.g. "Céu limpo").

- **Choose between places with the same name** — when a search matches several places (e.g. Santa Maria), the app lists them and the user picks one, instead of silently taking the first.
- **"Usar minha localização" button** — the browser only asks for the location after this press. If permission was already granted, the local weather still loads on its own.

- **Frontend error reporting** — uncaught errors, unhandled rejections and render errors go to `POST /api/client-error`, which logs them as `"event":"client_error"` JSON lines (same-origin only, 16 KB, 10 per IP per minute; at most 5 per page load).
- **Error boundary** — a render error shows a message with a "Recarregar" button instead of a blank page.
- **Vercel Web Analytics and Speed Insights** — cookieless page views and Core Web Vitals (enable them in the Vercel project).

- **End-to-end tests** — Playwright tests in `e2e/` against the production build in mock mode, under the `vercel.json` headers (search, same-name places, location button, axe, CSP, error reporting); a separate CI job runs them.
- **Dependency hygiene** — Dependabot for npm and GitHub Actions; `pnpm audit --prod` in CI.

### Changed

- **Report alerts** — frontend errors (and CSP violations) only alert once `REPORT_ALERT_THRESHOLD` reports (default 5) arrive within `REPORT_ALERT_WINDOW_MINUTES` (default 10), counted in Redis across all clients, instead of on every report. Report bodies over 16 KB are refused from `Content-Length` before being read, and cut off while streaming otherwise.
- **Cancelled lookups** — each search, choice or location lookup gets its own `AbortSignal`, passed down to every request (combined with the 10 s timeout through `AbortSignal.any`); starting another action aborts the one before, and so does leaving the page.
- **Stricter types and lint** — TypeScript runs with `noUncheckedIndexedAccess` and `verbatimModuleSyntax`, and ESLint uses typescript-eslint's `recommendedTypeChecked` rules (floating promises, unsafe `any`, ...) in `src/` and `api/` through the project service. `tsconfig.json` now only references `tsconfig.app.json` (browser) and `tsconfig.node.json` (functions, tests, config), so editors and the linter find the right settings for every file. Array lookups in the IPv6 parsing and the rate-limit result no longer assume an index exists.
- **Repository hygiene** — GitHub Actions are pinned by commit SHA (with the version in a comment; Dependabot keeps both up to date), `.nvmrc` pins Node 24 for local use and CI, `.env.*` files other than `.env.example` are git-ignored, and `/theme.js` is cached for an hour (`stale-while-revalidate` for a day) instead of being revalidated on every visit.
- **OpenWeather errors** — the proxy no longer passes OpenWeather's error status and body to the browser: it answers `502` with `code: "upstream_error"` and logs the original status, and the page shows "O serviço de clima está indisponível no momento". A `429` from OpenWeather used to read as "Aguarde um minuto". `401`, `403`, `429` and `5xx` from OpenWeather also send the new `upstream_error` alert.
- **Dependencies** — Vite 8, `@vitejs/plugin-react` 6 and React 19.3; `@types/node` stays on 24 to match the runtime. Dependabot skips ESLint 10 and TypeScript 7 until the ESLint plugins and typescript-eslint support them. The bundle grew from 67 to 75 KB gzip, all of it from React 19.3.
- `vite.config.ts` imports the functions in `api/` with their `.ts` extension, as Vite's native config loader (planned as the default in a later major) requires; the build no longer prints a warning about it.
- The daily cap now counts only One Call requests (the billed API); geocoding is covered by the per-IP limit.
- Coordinates are rounded to 2 decimals (about 1 km) in the browser and the proxy, for privacy and better CDN cache hits.
- Geocoding responses are cached for 24 hours at the edge.
- The search stays usable while the location loads; a city the user searches for wins over the location. During a search the field stays focused and editable (it used to be disabled, which dropped keyboard focus), and a second submit is ignored.
- Focus and hover styles of the search are plain CSS (`:focus-visible`, `:focus-within`, `:hover`) instead of React state.
- Roboto is self-hosted (`@fontsource/roboto`, Latin subset, weights 400/500/700) instead of loaded from Google Fonts: no third-party request, no render-blocking external CSS.
- The theme script moved from an inline `<script>` to `public/theme.js`, so the CSP can forbid inline scripts.
- **UI architecture** — page state and orchestration moved to a `useWeather` hook; formatting to the pure `formatWeather`; components only render. Cards render only when there is weather (no more `visible` props or `display: none`), and no component imports another component's CSS module.
- **Typed errors** — the weather client throws `CityNotFoundError`, `DailyQuotaError`, `RateLimitedError`, `WeatherTimeoutError` and `UpstreamError`; the UI maps them to Portuguese messages in one place (`src/hooks/weatherMessages.ts`) instead of matching error text.
- One Call is requested with `units=metric&lang=pt_br` (set by the proxy), so the client no longer converts Kelvin. The `sessionStorage` cache moved to `v2` so old Kelvin payloads are not reused.
- Geolocation no longer asks for high accuracy (faster, less battery; city level is enough).
- The counters, client IP and env-limit helpers of the proxy moved to `api/_lib/rateLimit.ts`, shared with `/api/client-error`. The invalid-limit log event is now `config_error`.
- `pnpm dev` serves every function in `api/` (not only the proxy) and forwards request bodies.
- TypeScript uses `moduleResolution: "Bundler"` and `noEmit` (the Vite setup), the unused `@` path alias is gone, and ESLint's import rules now also cover `api/`, `tests/`, `e2e/` and the config files.
- `typescript-eslint` moved to `devDependencies`; the unused `ts-node` was removed; `package.json` is `private` with a description.
- Coverage only counts `.ts`/`.tsx` files (it used to try to parse `src/mocks/README.md`).
- `pnpm preview` serves the `api/` functions and the production security headers.
- The browser tells apart the daily cap from the per-client limits.
- **Per-client limit** — IPv6 clients are counted by their /64 prefix (one user can switch addresses inside it at will), and IPv4-mapped IPv6 addresses count as the IPv4 address. The default daily limit per client dropped from 200 to 60 requests (`OPEN_WEATHER_IP_LIMIT_PER_DAY`), so a handful of clients can no longer use up the 1000-a-day cap.
- `package.json` pins Node 24 in `engines` (Vercel follows it; CI already used 24), and the README no longer says Node 18 works.
- The unused medium-contrast themes were removed; the high-contrast ones (`prefers-contrast: more`) stay.
- City searches are normalised (NFC, trimmed, collapsed spaces, lower case) in the browser and the proxy, so different spellings share one CDN and session cache entry.
- The proxy's `429` carries a `code` (`daily_quota`, `client_minute` or `client_day`), which the browser reads instead of matching the message text.
- **One Redis round trip** — all of a request's counters (per minute, per day, and the One Call daily cap) are counted by one Lua script, which stops at the first counter over its limit, so a request blocked per client never spends the shared cap.

### Fixed

- **Per-client daily limit message** — a client that used up its 60 requests of the day was told to "aguardar um minuto", but stayed blocked until 00:00 UTC. The proxy's `429` now says which limit ran out (`client_minute` or `client_day`, besides `daily_quota`), and both daily messages give the reset time in the user's local time ("a partir das 21:00" in Brasília) instead of "amanhã".
- Location weather no longer fails when only the place name (reverse geocoding) fails; it shows under "Localização atual".
- Choosing between same-name places no longer drops keyboard focus on `<body>`: it moves to the result's heading, or back to the search field on error.
- In production the proxy no longer falls back to per-instance in-memory counters when Upstash Redis is not configured (that silently lifted the daily cap); it answers `503` and logs `Upstash Redis is not configured`.
- The rate limiter now fails closed when Redis answers `200` with an error per command, or when `OPEN_WEATHER_DAILY_LIMIT` is not a valid number (it previously let every call through).
- The dev proxy in `vite.config.ts` no longer leaves a request hanging when the function throws, and forwards response headers.

## [1.0.0] - 2026-03-28

First stable release of the portfolio weather app.

### Added

- **City search** — OpenWeatherMap Geocoding API 1.0 (`direct`) plus One Call API 3.0 for current conditions (temperature, feels-like, humidity, wind).
- **GPS / local weather** — Browser Geolocation API on load (high accuracy, 10s timeout, 5-minute `maximumAge`); reverse geocoding for a human-readable place label; same UI as manual search.
- **Client-side caching** — `sessionStorage` TTL cache (default 10 minutes) for forward geocode, reverse geocode, and One Call JSON when not using mocks; separate short-lived cache for raw GPS coordinates.
- **Mock mode** — `VITE_USE_MOCK_API` for offline / keyless development; typed fixtures and simulated latency ([`src/mocks/README.md`](src/mocks/README.md)).
- **UI** — React 19, CSS Modules, Material-style theme tokens (light/dark and contrast variants under `src/styles/variables/`).
- **Tooling** — Vite 7, TypeScript 5.9, ESLint 9 (flat config) with React and React Hooks, Prettier, pnpm.

### Changed

- Migrated the UI from imperative DOM factories to React components while keeping existing CSS Module structure.
- Modular OpenWeather client: `config`, URL builders, shared JSON fetch helper, and documented API-aligned types.

### Fixed

- Search control: icon button stacked above the input so clicks are not swallowed by the text field.
- Weather panels: removed conflicting `display` rules between layout modifiers and component CSS so temperature and detail cards show after a successful fetch.

### Documentation

- Root [`README.md`](README.md) in English (stack, env vars, features, project layout).
- Mocks README in English; [`index.html`](index.html) uses `lang="pt-BR"` and `dir="ltr"` to match Portuguese UI copy.

[Unreleased]: https://github.com/herissonneves/sky-scope/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/herissonneves/sky-scope/compare/v1.0.0...v2.0.0
[1.0.0]: https://github.com/herissonneves/sky-scope/releases/tag/v1.0.0
