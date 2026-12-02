# Performance Audit Report — The Haat of Art

**Audit date:** 2026-11-27
**Environment:** Local Next.js development server on `localhost:3000`, isolated Next.js production server on `127.0.0.1:3001`, Express API on `localhost:4000`, local MySQL. This is not a deployed production load test.

## Summary

The measured homepage JSON endpoints are generally quick when warm (15–59 ms in this sample). The largest measured media source sent to the Next optimizer is the 2,401,791-byte homepage hero PNG. Next's image optimizer already serves WebP, but `sizes="100vw"` caused desktop browsers to select a wider variant than the responsive hero media needs. The hero now declares its actual breakpoint widths.

The homepage's twelve independent server-side data requests are already started concurrently. One public about-data helper explicitly opted out of Next's 30-second data cache; that opt-out is removed. On mobile, eight home queries were polling every 30 seconds, while the app shell separately fetched `/site-settings` under a different query key. Public data now refreshes when stale/on focus or by pull-to-refresh, and the settings bootstrap shares the home query.

No evidence from the sampled warm API timings supports adding database indexes or enabling Redis solely for speed. Redis is not configured in this local environment, so the existing public-cache middleware reports bypasses.

## Phase 3 — deployed verification status: BLOCKED / PENDING

The candidate public URL `https://thehaatofart.com/` was opened in a normal browser and fetched. It currently serves a WordPress-style homepage with `/wp-content/uploads/` assets; it is not confirmed as this repository's deployed Next.js application. `DEPLOYMENT.md` documents only a placeholder Vercel URL, and the active Next.js deployment URL has not been confirmed.

To avoid attributing another site's performance to this project, no deployed page/API/image samples or browser Web Vitals/network measurements were recorded for that candidate. Deployed document/API/image timings, cold/warm distributions, LCP, INP, CLS, TTFB, transferred bytes, failed requests, and duplicate requests remain **pending**, not passed or failed. The Phase 2 production-build timings below are local-only and are not deployed results. Resume this phase only after the exact active Next.js URL is supplied.

### Android device validation checklist — pending

No Android device was available for measurements. When one is available:

1. Compare the installed app's package ID with the mobile app configuration and verify it is the development build with its required native modules.
2. Preserve app and emulator data. Do not wipe storage, resize the emulator data partition, or clear app data.
3. Time a cold launch to screen-ready; record initial API request count, status and duration, plus image load duration and transferred bytes. Do not record tokens or other credentials.
4. Navigate away and back to the same screen; record whether data is reused and whether duplicate requests occur.
5. Test pull-to-refresh and background/foreground focus refresh, then record the resulting requests and completion times.
6. Leave authentication, session, notification, and background-task behavior unchanged.

## Phase 2 — Production-mode and origin validation

### Hero image origin and derivatives

The source is a 1,774 × 887 PNG (2,401,791 bytes) stored in the existing MySQL `homepage_media` row. In this repeat measurement, Express sent the complete original in 11.6 ms median and 32.4 ms maximum across five requests. The earlier approximately 3.3-second API result was not reproducible against the current local backend; these measurements do not identify the cause of that historical or deployed delay.

The fresh production image cache generated the existing Next Image WebP derivative at `w=828` in 317.5 ms on its first request, then served the same 56,124-byte result in 3.3–5.1 ms. The response had `Vary: Accept` and `Cache-Control: public, max-age=14400, must-revalidate`. The origin media endpoint remains `image/png` with `public, max-age=300`; media metadata versions its URL with `updated_at`. Thus the website already gets a right-sized, cached WebP derivative without changing the source or converting it per request.

I also compared a one-off 828px Sharp encode at quality 75: WebP was 56,124 bytes / 104 ms, while AVIF was 72,757 bytes / 777 ms for this particular source. AVIF was about 30% larger and 7.5× slower here, so enabling it would not be a measured optimization. No backend image route, storage schema, dependency, or cache policy was changed. Immutable caching was not added to the mutable media endpoint; the current versioned query string is not a content hash.

| Image path | Five samples (ms) | Median | Empirical p95* | Bytes |
|---|---|---:|---:|---:|
| Express `/api/homepage/media/hero` (original PNG) | 11.1, 11.3, 32.2, 11.6, 32.4 | 11.6 | 32.4 | 2,401,791 |
| Production Next `/_next/image` (first cache miss, then warm) | 317.5, 5.1, 3.3, 3.3, 3.6 | 3.6 | 317.5 | 56,124 WebP |

The 2.4 MB source remains a potential transfer cost for direct API clients such as the mobile app. The local measurements do not establish that it caused the prior delay; a deployed network trace and mobile measurement are still needed before adding persistent derivative storage or changing the API.

### Clean production build and page timings

A clean Next.js 16.4.6 Turbopack build succeeded in a separate temporary workspace, leaving the active development server and its `.next` cache untouched. Compilation took 13.1 s, TypeScript validation 20.7 s, and all 66 static-generation steps completed. The production server ran locally on port 3001 against the existing local Express backend on port 4000. This is a local production-mode check, not a deployed production baseline.

| Page | Five response samples (ms) | First request | Warm median | Warm p95* | HTML bytes (first / warm) |
|---|---|---:|---:|---:|---:|
| `/` | 352.3, 40.2, 34.9, 37.9, 33.6 | 352.3 | 34.9 | 40.2 | 182,925 / 181,350 |
| `/exhibitions` | 74.2, 27.2, 26.1, 22.0, 32.2 | 74.2 | 26.1 | 32.2 | 104,221 / 103,467 |

The exhibitions page's first request followed the homepage samples, so shared backend/fetch caches were already warm. These five-sample local results cannot be compared causally with the earlier development-mode samples; no deployed production baseline was available.

Separate five-sample API timings from the same local backend:

| Endpoint | Samples (ms) | Median | Empirical p95* | Response bytes |
|---|---|---:|---:|---:|
| `/api/events` | 3.2, 2.7, 3.0, 2.7, 4.9 | 3.0 | 4.9 | 4,703 |
| `/api/exhibitions/stalls` | 2.3, 25.5, 2.4, 2.4, 2.4 | 2.4 | 25.5 | 1,466 |
| `/api/bookings/exhibit-info` | 3.1, 4.3, 2.7, 3.6, 2.8 | 3.1 | 4.3 | 1,178 |
| `/api/about` | 8.3, 6.9, 4.7, 10.6, 5.6 | 6.9 | 10.6 | 11,398 |

Times are serial `curl` wall times; `p95*` is the maximum of five observations (and of four warm page observations), not a statistically reliable production percentile.

### Android validation status

The Android SDK and ADB are present, but ADB found no connected device. The available `Pixel_7` emulator could not boot because only 1.87 GB was free on C: while its AVD data partition is configured for 6 GB. I did not shrink or delete user emulator data, clear caches, or build/install an app under that disk constraint. Therefore Android initial request counts, screen-ready/image times, navigation reuse, pull-to-refresh, and focus refresh remain unmeasured—not passed. No mobile environment variables or authentication, session, or notification code were changed.

### Backend test-suite stall

The full test command had been left alive after its assertions passed because test workers imported the shared MySQL pool but did not close it. The mobile-session unit test imports `mobile-session.ts` (and therefore the pool) even though its test uses a fake connection and performs no database query; several other test files similarly import pool-backed modules. A test-only `after` hook now calls `pool.end()` in those files. The previously hanging standalone test exits, and the complete backend command now finishes.

The latest full run reports 78 tests: 75 passed, 0 failed, and 3 explicitly skipped because they require an explicitly configured loopback MySQL integration-test database. Those integration cases were not run and are not counted as passed.

## Measurement method and baseline

- The provided development log reports `GET /` at **8.1 s total**, including **5.7 s Next.js compilation** and **2.2 s application code**. Compilation must not be treated as recurring API latency.
- The provided subsequent request is **1,211 ms total**: 120 ms Next.js, 15 ms proxy, and **1,076 ms application code**.
- I timed three serial requests per API route and report the median. These are local response timings, not production percentiles.
- Homepage request timings below are full response durations measured from PowerShell. They are not Next's internal `application-code` timer.
- Image response sizes were measured from the local Next image optimizer with WebP accepted. The browser check used a 1024 CSS-pixel viewport at DPR 1.25.
- Mobile request counts are derived from query definitions; no bootable Android device/emulator was available to measure screen-ready time or on-device networking.

### Homepage API timings

| Endpoint | Before median | After median | Response bytes |
|---|---:|---:|---:|
| `/api/events` | 39 ms | 45 ms | 4,703 |
| `/api/homepage` | 25 ms | 28 ms | 640 |
| `/api/homepage/media` | 37 ms | 41 ms | 4,206 |
| `/api/homepage/media/hero` | 2,685 ms | 3,310 ms | 2,401,791 |
| `/api/content` | 33 ms | 39 ms | 3,699 |
| `/api/homepage/exhibitions` | 22 ms | 29 ms | 336 |
| `/api/artists` | 50 ms | 52 ms | 14,408 |
| `/api/guests` | 24 ms | 27 ms | 2,868 |
| `/api/site-settings/homepage` | 26 ms | 27 ms | 2,800 |
| `/api/highlights` | 24 ms | 27 ms | 548 |
| `/api/invited-guests?page=home` | 25 ms | 29 ms | 1,671 |
| `/api/about` | 40 ms | 44 ms | 11,398 |
| `/api/media-partners?page=home` | 41 ms | 40 ms | 4,684 |

The hero route timing varies with transfer and connection state; the source bytes did not change. The remaining warm public endpoints were between 15 and 59 ms in the individual samples.

### Homepage response and image delivery

| Measurement | Before | After |
|---|---:|---:|
| Local development homepage full-response sample | 892, 591, 666 ms (median 666 ms) | 700, 538, 543 ms (median 543 ms) |
| Rendered homepage HTML body | 200,097 bytes | 199,280 bytes |
| Hero image `sizes` | `100vw` | `(max-width: 700px) 100vw, (max-width: 900px) 58vw, 59vw` |
| Same hero WebP optimizer output at `w=1920` | 173,128 bytes | Not selected at the checked viewport |
| Same hero WebP optimizer output at `w=828` | 56,124 bytes | 56,124 bytes |

At the checked viewport, the browser selected `w=828` after the change; the encoded body was 53,356 bytes for the active slide (a different hero slide than the direct same-asset comparison). For the same source image, the measured `w=828` output is about **68% smaller** than `w=1920`. The 666→543 ms homepage sample is observational only: it is a short, non-controlled development measurement and must not be attributed to the caching change. The HTML size is effectively unchanged.

The optimizer's other measured outputs for the same PNG source were 15,344 bytes at `w=384` and 173,128 bytes at `w=1920`. The original media API still returns the 2.4 MB PNG to the Next optimizer when it needs to create a derivative; its response was `image/png` with `public, max-age=300`.

### Database, pool, and cache observations

- `/health` took about **2.1 s** on a cold request and **28–47 ms** on warm repeats. That is evidence of cold connection/first-use overhead, not proof that SQL execution is slow.
- `/ready` reported the database available, Redis not configured, and zero active connections at the sampled instant; current queue depth/wait was not exposed.
- Process-lifetime pool counters were sampled at 518 queries / 5.68 ms average / 403.26 ms max before the edits and 845 / 4.58 ms / 403.26 ms later. These cumulative counters are not a controlled before/after comparison. The slow-query counter was 1; enqueue count was 3 then 7, and is cumulative rather than current queue depth.
- Redis cache hits were 0 and bypasses were 69 then 88 because Redis was not configured. Warm public endpoint times remained low in this local sample.
- No production database `EXPLAIN` was run and no index was added. The artist directory query includes a correlated artwork-count subquery; its 14.4 KB response and 31–59 ms sampled response time do not yet justify a speculative rewrite.

## Verified findings and implemented changes

1. **Responsive hero image width was overstated.** The hero media is 59% of the viewport on wide layouts, 58% at tablet widths, and full-width on mobile. Both the visible and delayed-next-slide images now use those widths. Existing Next image optimization serves WebP; the design and carousel behavior are unchanged.
2. **Public about data bypassed server data caching.** `getPublishedAbout()` used `cache: 'no-store'` despite being public data with a 30-second freshness cadence. It now uses the shared public `revalidate: 30` behavior. This is safe for user-specific data because the endpoint returns published public content.
3. **Mobile home repeatedly polled every dataset.** Its eight public queries had 30-second polling timers. Those timers were removed; public query data uses the 30-second shared stale time and focus refresh now refetches only active stale queries. Pull-to-refresh remains unchanged.
4. **Mobile settings made a duplicate initial request.** `SiteThemeBootstrap` and the home screen fetched `/site-settings` under separate query keys. They now share the home settings key and cached response. The shared header/media and theme observers retain their periodic refresh, without forcing a fresh fetch on every header mount.
5. **No verified SQL/index bottleneck.** Warm homepage API requests are low-latency, with a single outlier for the image body. The backend already has request/query timing and pool/cache reporting in the current worktree; no backend behavior, credentials, or database schema were changed for this audit.

## Mobile request budget

The home screen has eight distinct public data resources: events, artist profiles, homepage settings, homepage media, hero slides, site content, blogs, and global site settings. Before the change, the root theme bootstrap separately fetched the same global settings endpoint, for **nine distinct initial GETs**. Sharing the query key reduces that to **eight**. The media header already shares the homepage media key.

The home screen's eight recurring 30-second polling timers were removed. Focus refresh now targets only active stale home queries; explicit pull-to-refresh still refetches all home data. The global theme and shared header/media refresh remain enabled. The sampled mobile-facing API responses were small and quick locally: `/api/events?page=1&pageSize=20&upcoming=true` 3,462 bytes / 33 ms; `/api/artist-profile/public` 524 bytes / 35 ms; `/api/content/blog` 1,921 bytes / 26 ms; `/api/site-settings` 17 bytes / 20 ms.

Actual mobile screen loading time and device-side duplicate requests were not measured because no emulator could boot within available disk space and no physical device was connected. Authentication, refresh-token handling, push notifications, and background tasks were not changed.

## Files changed for this audit

- `components/home/hero-section.tsx` — responsive image `sizes`.
- `lib/api.ts` — cache public published-about data.
- `mobile/app/_layout.tsx` — shared settings query and 30-second shared stale time.
- `mobile/app/(tabs)/index.tsx` — remove repetitive home-query polling.
- `mobile/components/haat-ui.tsx` — stop forcing a logo/media refetch on header mount.
- `mobile/lib/query-refresh.ts` — refresh stale active data on focus.
- `PERFORMANCE_REPORT.md` — measured audit results and limitations.

The checkout already contained extensive uncommitted changes before this audit. The list above describes only the additional audit edits; unrelated existing work was left intact.

### Additional files changed in Phase 2

- `backend/src/test-utils/close-pool.ts` — test-only pool teardown registered after each test file.
- `backend/src/security.test.ts`
- `backend/src/routes/enquiries.test.ts`
- `backend/src/routes/homepage-exhibitions.test.ts`
- `backend/src/services/mobile-session.test.ts`
- `backend/src/services/notifications.mysql.test.ts`
- `backend/src/services/notifications.test.ts`
- `backend/src/services/outbox.test.ts`
- `backend/src/services/push-worker.mysql.test.ts`
- `backend/src/services/push-worker.test.ts`
- `backend/src/services/worker-leader-lock.test.ts`
- `PERFORMANCE_REPORT.md` — Phase 2 measurements and outstanding validation.

## Validation and remaining work

- Passed: root TypeScript check (`pnpm.cmd exec tsc --noEmit`).
- Passed: mobile TypeScript check from `mobile` (`pnpm.cmd exec tsc --noEmit`).
- Passed: Next configuration tests (7/7).
- Passed: mobile push-route/runtime regression tests (6/6).
- Passed: targeted backend pool/cache tests (5/5).
- Passed: backend TypeScript build (`pnpm.cmd --dir backend build`).
- Passed: complete backend test command (75 passed, 0 failed, 3 explicit MySQL integration skips; 10.8 s).
- Passed: clean local Next.js production build and production server smoke/timing samples.
- Passed: `git diff --check` on the Phase 2 test cleanup changes.

Remaining bottlenecks and deployment checks:

- Deployed Next.js verification is blocked until the exact active deployment URL is confirmed; do not use `https://thehaatofart.com/` as this repository's app without confirmation.
- Free sufficient disk or attach an Android device, then capture mobile cold/warm screen readiness and request/image traces, including navigation, pull-to-refresh, and focus refresh.
- Validate the CDN/Next image optimizer cache in production. The hero source remains 2.4 MB; if optimizer origin fetches remain material at scale, generate/reserve responsive derivatives or use a media CDN rather than changing upload quality speculatively.
- Production Redis is not configured in the local environment. Enable or validate it only in the deployment environment if existing cache metrics show a benefit, and confirm invalidation after content edits.
- Check the artist-count query with production-like data and `EXPLAIN` before considering SQL/index changes.
- The browser still reports `THREE.Clock` deprecated. Application source does not construct `THREE.Clock`; the homepage welcome host is already dynamically imported and the warning is emitted by the Three.js/R3F runtime. Do not upgrade Three/R3F without a compatibility check.

No migration or manual data change is required. Deploy the website and mobile bundle through their normal release processes, then perform the production checks above.

## Local Phase 3 — Website and mobile data-loading investigation

### Runtime and measurement limits

- Android SDK ADB was found at the standard user SDK location. `adb devices -l` showed no connected device. The available AVD definitions are `Medium_Phone_API_36.1` and `Pixel_7`; neither was running. No Expo/Metro listener was found on ports 8081 or 19000–19002. I did not boot or alter an AVD; the previous Pixel 7 boot attempt failed under the available disk-space constraint.
- The local Express backend was healthy at `127.0.0.1:4000`; `/health` returned database `ok`. `/ready` reported Redis `not-configured`, pool active connections 0, and public-cache hits 0.
- I sent three serial GET samples to each of the 17 public mobile API variants below, plus three public artist-detail samples and one request for each of the three homepage hero images. All measured API responses returned 200. These are loopback backend timings, not Android requests or screen-ready timings.
- TTFB is client time to response headers and includes local transport; it is not pure backend or SQL time. Body sizes are decoded JSON bytes (many API responses were gzip encoded). JSON parsing is a Node.js proxy measurement, not React Native parse/render time. Since each route has only three samples, ranges are shown instead of p95. API timings are serial and must not be summed as a parallel screen duration.
- No authenticated account was used, so notification inbox, account bookings/passes, session restore, and artist self-profile data were not measured. No credentials were read or logged. Mobile screen rendering, image decode, network reuse, and repeated image downloads remain pending device validation.

### Screen request map

| Mobile screen | Requests declared by the screen | Local API result | Actual screen timing |
|---|---:|---|---|
| Home | 8 GETs, launched as independent queries; root theme bootstrap shares the home `site-settings` query key | All public routes measured; endpoint details below | Not measured on device |
| Exhibitions | 11 independent GETs | All public routes measured; endpoint details below | Not measured on device |
| Artists | 3 GETs: public artists, public artwork gallery, exhibition archive | Shared query keys with Gallery; public endpoints measured | Not measured on device |
| Gallery | The same 3 GETs and keys as Artists | Can reuse the Artists query cache while data is fresh | Not measured on device |
| Notifications | Upcoming events GET; inbox GET only when signed in; local reminders also load from native storage | Events route measured; authenticated inbox not measured | Not measured on device |
| Account/Profile | Session restore, when a refresh token exists, calls refresh then `/auth/me`; passes and bookings queries follow in parallel for a signed-in user | Authenticated routes not measured | Not measured on device |
| Artist detail | One public profile GET by user ID | Three samples measured below | Not measured on device |

### Mobile API samples

All rows are `200`. TTFB, total response time, and JSON parse time are medians of three serial loopback requests. The range is the min–max total response time; `bytes` is the decoded JSON body size.

| Screen(s) | API route | Median TTFB (ms) | Median total (ms) | Total range (ms) | Median Node parse (ms) | Bytes |
|---|---|---:|---:|---:|---:|---:|
| Home | `/api/events?page=1&pageSize=20&upcoming=true` | 5.67 | 6.36 | 5.77–50.14 | 0.030 | 3,462 |
| Home | `/api/artist-profile/public` | 3.26 | 3.47 | 2.64–3.57 | 0.014 | 524 |
| Home + Exhibitions | `/api/site-settings/homepage` | 3.17 | 3.82 | 3.41–6.18 | 0.029 | 2,800 |
| Home + Exhibitions | `/api/homepage/media` | 2.80 | 3.55 | 3.44–3.66 | 0.032 | 4,206 |
| Home + Exhibitions | `/api/homepage` | 1.97 | 2.12 | 2.08–2.42 | 0.040 | 640 |
| Home + Exhibitions | `/api/content` | 3.46 | 4.18 | 4.02–5.14 | 0.034 | 3,699 |
| Home | `/api/content/blog` | 3.15 | 3.89 | 3.77–3.92 | 0.022 | 1,921 |
| Home + Exhibitions | `/api/site-settings` | 1.97 | 2.19 | 1.81–2.35 | 0.009 | 17 |
| Exhibitions | `/api/bookings/exhibitions` | 5.11 | 5.84 | 4.60–8.87 | 0.027 | 2,563 |
| Exhibitions | `/api/invited-guests?page=exhibitions` | 3.16 | 4.40 | 3.22–6.36 | 0.016 | 1,671 |
| Exhibitions | `/api/event-flow` | 4.31 | 4.97 | 3.38–5.28 | 0.046 | 4,630 |
| Exhibitions | `/api/media-partners?page=exhibitions` | 2.79 | 3.23 | 2.69–3.97 | 0.032 | 4,684 |
| Exhibitions | `/api/bookings/stall-types` | 2.33 | 2.49 | 2.10–3.20 | 0.018 | 986 |
| Exhibitions | `/api/about` | 6.89 | 8.22 | 8.21–8.60 | 0.124 | 11,398 |
| Artists + Gallery | `/api/artist-profile/public/gallery` | 2.31 | 2.82 | 2.77–4.17 | 0.021 | 3,157 |
| Artists + Gallery | `/api/exhibition-archive` | 10.20 | 14.36 | 6.01–19.74 | 0.040 | 6,179 |
| Notifications | `/api/events?page=1&pageSize=30&upcoming=true` | 3.69 | 4.25 | 4.16–4.36 | 0.021 | 3,462 |
| Artist detail | `/api/artist-profile/public/:userId` | 4.14 | 4.66 | 3.41–8.29 | — | 585 |

The largest first-observed API response was the home events request at 50.14 ms; its other two samples were 6.36 and 5.77 ms. The archive endpoint had a 19.74 ms first sample and a 14.36 ms median. These small samples do not establish a slow backend endpoint. Node JSON parsing was at most 0.124 ms for these API bodies; this cannot establish mobile UI rendering cost.

### Image delivery observed by the mobile API

The mobile app resolves media URLs against the Express API origin and uses those URLs directly with `expo-image`; it does not use the website's `/_next/image` optimizer. One local GET sample per hero image:

| Hero route | Status / type | Response time to headers (ms) | Full body time (ms) | Bytes | Cache header |
|---|---|---:|---:|---:|---|
| `/api/homepage/media/hero` | 200 / PNG | 42.24 | 54.33 | 2,401,791 | `public, max-age=300` |
| `/api/homepage/media/hero2` | 200 / PNG | 12.09 | 20.64 | 2,408,967 | `public, max-age=300` |
| `/api/homepage/media/hero3` | 200 / JPEG | 3.89 | 4.56 | 101,758 | `public, max-age=300` |

These are local origin transfer samples, not mobile image load times. The 2.4 MB PNGs are the largest verified mobile payloads and remain a likely transfer cost on slow networks. The previous 56,124-byte WebP measurement is for Next Image on the website; it does not apply to the mobile app. No image route, source asset, or cache policy was changed.

### Cross-stack findings

- The Next.js website and Expo app use the same Express `/api/*` route surface. Next server-side calls go to `BACKEND_API_URL`/`NEXT_PUBLIC_BACKEND_API_URL`; the Next rewrite proxies browser `/api/*` calls. Expo uses Axios with `EXPO_PUBLIC_API_URL` and a 15-second timeout. Several paths overlap exactly, including events, homepage/media, homepage, site settings, content, event flow, invited guests, media partners, and artist profile data; screen-specific query parameters and other route families differ.
- Mobile queries in Home, Exhibitions, Artists/Gallery, Notifications, and Account are declared as separate `useQuery` calls and run concurrently. Session refresh and `/auth/me` are intentionally sequential before authenticated queries can run.
- Some identical public routes use different React Query keys on different tabs. Home and Exhibitions both query `/site-settings/homepage`, `/homepage/media`, `/homepage`, `/content`, and `/site-settings`, but use separate keys; Events also repeats several of those resources under another key namespace. This can prevent TanStack Query from reusing fresh responses across those screens. The actual repeat count was not captured on device, so I did not refactor cache keys or focus semantics.
- Root `SiteThemeBootstrap` polls `/site-settings` every 30 seconds. Home shares that query key; Exhibitions and Events have separate keys for the same endpoint. The measured body is only 17 bytes, but network wakeups and cross-screen duplicates were not measured on Android. The poll was left intact to preserve theme refresh behavior.
- `useRefreshOnFocus` prefixes did not match query keys in Artists, Events, artist profile/status, and blog detail/status screens, so those focus callbacks could not match their queries. The six call sites were corrected. This restores stale-query focus refresh, but has not been exercised on an Android device.
- Main payload reads are bounded or batched: the mobile Events request is paginated; public artist and artwork catalogs cap at 200 and 300; event media is fetched in a batch; archive payload editions/media use two batch queries. The artist list uses one SQL query with a correlated scalar subquery, not one client/database round trip per artist. The archive payload is 6.2 KB locally, but returns all published editions/media without pagination and Gallery uses a `ScrollView`; current local data does not show a rendering bottleneck. Its GET handler also invokes archive-maintenance SQL on each call, including per-expired-record work when applicable; the three local samples were under 20 ms, so I did not alter that behavior.
- `/ready` before and after the API sweep showed no increase in slow-query count (1 lifetime slow query at 403.26 ms, unchanged), no query errors, and active connections 0. The backend's 250 ms slow-query threshold and counters are process-lifetime; `queuedRequests` is cumulative rather than current queue depth, so this is not a pool-wait time series. Redis is not configured and public-cache requests bypass Redis; no Redis or index change is justified by these samples.
- Caution for future probes: `GET /api/exhibition-archive` invokes existing archive-maintenance logic that can write local archival rows when expired entries exist. Three samples were sent only to `127.0.0.1`; I did not contact a production host or intentionally issue a mutation, but the route's internal maintenance side effect means the probe cannot be treated as strictly read-only. No further archive probes were run.
- The mobile API code and `.env.example` default to `http://localhost:4000/api`. The effective runtime URL was not inspected. On Android Emulator, `localhost` refers to the emulator; use `http://10.0.2.2:4000/api` for a host backend, or the host's LAN IP for a physical device. This is a configuration check, not a confirmed cause of current delays.

### Verified changes and validation

This phase changed only focus-refresh prefixes in:

- `mobile/app/(tabs)/artists.tsx`
- `mobile/app/(tabs)/events.tsx`
- `mobile/app/(tabs)/post.tsx`
- `mobile/app/artist-profile-status.tsx`
- `mobile/app/blog/[id].tsx`
- `mobile/app/blog/submission-status.tsx`
- `PERFORMANCE_REPORT.md`

Passed: `pnpm.cmd --dir mobile exec tsc --noEmit`; `git diff --check` for the six mobile files. The backend suite was not rerun because backend code was unchanged; its previous result remains 75 passed, 0 failed, 3 explicit MySQL integration skips. No Android tests, React Native render timings, or image-cache tests were completed. The prior local production website response measurements (homepage warm median 34.9 ms, exhibitions 26.1 ms) remain separate local-build results, not mobile evidence.

### Android validation steps when a device is available

1. Connect a physical Android device or use an existing AVD without wiping, resizing, or clearing app data; verify `adb devices -l` reports it.
2. Confirm installed package `com.anonymous.thehaatofart` against `mobile/app.json` and confirm the development build includes SecureStore, Expo Image, notifications, image picker, and camera modules.
3. Configure `EXPO_PUBLIC_API_URL` for the device (AVD: `http://10.0.2.2:4000/api`; physical device: host LAN IP) and confirm `/health` from the device before timing.
4. Capture one cold Home launch and one warm launch with a network inspector. Record each request start/end, status, decoded/transferred bytes, response-header wait, and image completion. Record the time until the screen is visibly ready separately; never capture bearer or refresh tokens.
5. Repeat for Exhibitions, Artists, Gallery, Notifications, and Account/Profile. Navigate back to each screen within and after the 30-second stale window; check whether data is reused and whether stale queries refresh on focus.
6. Test pull-to-refresh and background/foreground focus refresh. Preserve authentication, push token/session state, notifications, and all existing app data.
