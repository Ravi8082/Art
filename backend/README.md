# The Haat of Art backend

Express + TypeScript API backed by MySQL `art`.

## Local setup

1. Copy `.env.example` to `.env` and fill in the `DB_*` values (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`). The legacy `MYSQL_*` names still work if `DB_*` is not set. Never commit `.env`.
2. Ensure MySQL is running and the database named by `DB_NAME` exists (local default: `art`), then run `pnpm --dir backend migrate`.
3. Start the API with `pnpm --dir backend dev` (port 4000).
4. Provision the first administrator with `pnpm --dir backend provision-admin admin@example.com 'a-strong-password-at-least-16-chars'`.
5. For the Next.js app, configure `BACKEND_API_URL` and `NEXT_PUBLIC_BACKEND_API_URL` as `http://localhost:4000` in the frontend environment.

The frontend remains at port 3000. In production, use a managed MySQL instance, a secret manager, TLS, an SMTP provider, and a worker for email delivery. Never commit `.env`, passwords, JWT secrets, OTPs, session tokens, or QR token values.

## API surface

- `GET /health`
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `POST /api/auth/verify-email`, `POST /api/auth/resend-verification` — verify new visitor/exhibitor accounts with cryptographically random 6-digit codes.
- `POST /api/auth/password-reset/request`, `POST /api/auth/password-reset/confirm` — request and verify one-time email codes to reset a password.
- `POST /api/auth/register-visitor` — creates an unverified Visitor account and sends an email code.
- `POST /api/auth/mobile/login`, `POST /api/auth/mobile/login/verify`, `POST /api/auth/mobile/verify-email` — native sign-in and verification; returns a 15-minute bearer access token and a rotating refresh token.
- `POST /api/auth/mobile/refresh`, `POST /api/auth/mobile/logout` — rotate or revoke the native refresh session. Refresh tokens are stored as hashes in the existing `refresh_sessions` table; no new database or migration is needed. Website cookie authentication is unchanged.
- `GET /api/bookings/events/:eventId/stalls` — live stalls and admin-configured availability/pricing. `POST`/`DELETE /api/bookings/events/:eventId/stalls/:stallId/hold` temporarily lock a stall for a verified exhibitor for 10 minutes; expired locks are released automatically.
- `POST /api/bookings/applications` — creates an exhibitor application and validates/releases its temporary stall lock atomically. `POST /api/bookings/bookings` creates the final booking only after approval; MySQL uniqueness and transaction locks prevent the same stall being actively booked twice. `BOOKING_HOLD_MINUTES` controls the separate payment hold.
- `GET /api/bookings/admin/locations`, `/api/bookings/admin/applications`, and `/api/bookings/admin/bookings` — permission-gated operations data shared by the website and mobile admin screens. Application and booking lists accept `city`, `state`, `eventId`, `status`, and `q` filters; booking records include applicant contact, event location, stall, and payment details.
- `GET /api/bookings/admin/applications/:id`, `PUT /api/bookings/admin/applications/:id/decision`, and `POST /api/bookings/admin/payments/:paymentId/{verify|reject}` — view applicant details, record a review decision, and verify or reject a payment. These routes require `bookings:manage`.
- `GET /api/passes/visitor/events`, `GET /api/passes/visitor/passes`, `POST /api/passes/visitor/events/:eventId/register` — visitor-only event discovery, pass list, and registration.
- `GET/PUT /api/passes/visitor/preferences` — visitor email announcement and transactional-notice preferences.
- `GET /api/passes/attendees` — registration-staff attendee lookup by exhibition, name, or email.
- `POST /api/passes/check-in` — permission-gated staff check-in; QR pass tokens are signed, stored as hashes, revocable, and single-use.
- `POST /api/notifications/devices`, `DELETE /api/notifications/devices/:installationId` — authenticated Expo token registration and device-scoped unregistration.
- `GET /api/notifications?limit=&cursor=`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all` — paginated, account-scoped inbox and read state.
- `POST/DELETE /api/notifications/events/:eventId/reminders` — opt in/out of durable 30-day and 24-hour exhibition reminders; jobs use Asia/Kolkata event wall time.
- `POST /api/notifications/announcements` — permission-gated admin broadcast to active accounts; requires `events:publish` and an idempotency UUID.
- `GET /api/events`, `GET /api/events/:id`, `POST /api/events`, `PATCH /api/events/:id/approve`, `PATCH /api/events/:id/publish` — public lists keep their array response by default; `page`/`pageSize` enable bounded pagination, and `upcoming=true` filters to not-yet-ended events.
- `GET /api/artists`, `GET /api/artists/curated-gallery` — public directory and gallery; `page`/`pageSize` opt into paginated responses while requests without those parameters preserve the existing response.
- `POST /api/events/:id/media` — authenticated event media upload (50 MB maximum per file); image/video bytes are stored in MySQL.
- `GET /api/events/:id/media/:mediaId` — retrieve media for an approved or published event.
- `GET /api/homepage/media` — public homepage media URLs and metadata.
- `GET /api/homepage/media/:key` — retrieve an uploaded homepage image/video.
- `GET /api/content` — public homepage text overrides, artists and featured artworks.
- `POST /api/newsletter/subscribe` — stores an email subscription and sends a confirmation email; the footer form shows the thank-you response.
- `POST /api/newsletter/unsubscribe` — confirms an unsubscribe link. Active subscribers receive an email whenever a new blog post is published.
- `PUT /api/content/text`, `POST /api/content/artists`, `PUT /api/content/artists/:id/photo`, `DELETE /api/content/artists/:id`, `POST /api/content/artworks`, `DELETE /api/content/artworks/:id` — authenticated (SUPER_ADMIN, ADMIN, CONTENT_MANAGER) content management; images are stored in MySQL.
- `PUT /api/homepage/media/:key` — authenticated replacement upload for the header video, video poster, logo, category images or the contact page banner slot `contactHero` (50 MB maximum; MySQL `max_allowed_packet` must be larger than 50 MB).
- `GET /api/about` — public published About page snapshot (hero, foundation, company sections, team members, event partners). Returns `{ published: null }` until the first publish.
- `GET /api/about/draft`, `GET /api/about/history` — authenticated draft state (with `dirty` flag) and publish history (SUPER_ADMIN, ADMIN, CONTENT_MANAGER).
- `PUT /api/about/sections/:key` — authenticated draft edit for `hero`, `foundation`, `company` (rich-text bodies are HTML-sanitised server-side).
- `POST /api/about/media` — authenticated image upload to `media_assets` (50 MB maximum; MIME + file-signature validated).
- `POST/PUT/DELETE /api/about/team[/:id]`, `PUT /api/about/team/:id/photo`, `POST/PUT/DELETE /api/about/partners[/:id]`, `PUT /api/about/partners/:id/logo` — authenticated team member and event partner management, including ordering and active visibility.
- `POST /api/about/publish`, `POST /api/about/restore/:historyId` — publish the current draft snapshot (or restore an earlier one) as the live About page; SUPER_ADMIN and ADMIN only. All About admin actions are written to `audit_logs`.
- `POST /api/enquiries` — public contact enquiry (name, email, optional phone, category, subject, message, consent). Returns a human-readable `ENQ-YYYYMM-XXXX` reference, treats an identical email + subject pair within ten minutes as a duplicate, is rate limited, and queues the visitor acknowledgement plus admin notifications without ever blocking the saved enquiry.
- `POST /api/enquiries/:id/attachment` — public upload of up to three attachments (PDF/JPG/PNG/WebP/GIF, 5 MB, content-signature checked) while the enquiry is still `NEW` and younger than thirty minutes.
- `GET /api/enquiries` — authenticated (SUPER_ADMIN, ADMIN) list with search, status/category/priority/assignee filters, date range, sorting, pagination and counters (new, unassigned, in progress, resolved, spam, overdue). `GET /api/enquiries/:id` returns the private detail: message, incoming/outgoing/system thread, internal notes and attachment metadata.
- `PATCH /api/enquiries/:id` — status (`NEW → ASSIGNED → IN_PROGRESS → WAITING_FOR_REPLY → RESOLVED → CLOSED`, plus a separate `SPAM`), priority, assignee (validated as active staff, never a content manager), follow-up date and resolution note. `POST /api/enquiries/:id/notes` adds internal-only notes. `POST /api/enquiries/:id/reply` emails the visitor through the configured provider and logs delivery status; replying never auto-resolves an enquiry.
- `GET /api/enquiries/staff` — assignable staff. `GET /api/enquiries/export.csv` — CSV export, SUPER_ADMIN/ADMIN only, audited. `GET /api/enquiries/:id/attachments/:attachmentId` — admin attachment download. Every enquiry mutation is written to `audit_logs`.
- `GET /api/dashboard/summary`
- `GET /api/dashboard/users`, `PUT /api/dashboard/users/:userId/roles` — Super Admin role and per-user permission assignment with audit logging.
- `GET /api/dashboard/reports` — Admin/Super Admin operations, finance, and exhibition analytics.
- `GET /api/dashboard/audit` — permission-gated, paginated and searchable administrative audit trail.
- `GET /api/dashboard/system` — Super Admin runtime, database, account-security and email-queue health overview.

Migrations `080_push_notifications.sql` and `081_push_notification_reliability.sql` add Expo device registrations, the in-app inbox, durable push delivery/receipt state, an idempotent notification outbox, and scheduled reminder jobs. A dedicated backend worker sends pushes through Expo, checks receipts, deactivates `DeviceNotRegistered` tokens, and retries transient failures. Business pushes are additive; existing email/WhatsApp notifications remain in place. Exhibition reminders are created only after a signed-in user opts in. Event publication targets active app accounts that are already exhibition/newsletter subscribers or have visitor marketing consent.

Set backend-only `EXPO_ACCESS_TOKEN` when Expo Push Security is enabled; it is optional when that Expo project does not require authenticated push API calls. The backend uses Node 22's built-in `fetch`; no Expo server SDK dependency is required. Keep `PUSH_WORKER=off` on every API replica and run exactly one dedicated worker with `PUSH_WORKER=on` using `npm run start:push-worker`. MySQL `GET_LOCK` is an additional distributed singleton safeguard if the worker is accidentally scaled beyond one instance. Apply migrations `080_push_notifications.sql` and `081_push_notification_reliability.sql` to staging before deploying; production migration application must be separately reviewed. For production, configure the Expo project ID and FCM/APNs credentials in EAS, then use an EAS development/production build and staging devices. Expo receipts confirm provider processing, not actual device display; test on both platforms before claiming delivery.

Push retention: inbox notifications and terminal reminder jobs are retained for 180 days; terminal outbox records are retained for 365 days. The worker removes expired rows in bounded batches once per day. The Render blueprint keeps the API worker disabled and defines a one-instance worker service; supply database and Expo credentials through the deployment dashboard, not source control.

OTP codes are generated with Node.js cryptographic randomness, stored as hashes, expire after five minutes, and allow at most five verification attempts. Signup verification and password-reset endpoints use this flow. Mobile bearer access tokens are accepted by the same `requireAuth` middleware as website sessions, while website cookie behavior remains unchanged. Configure `FRONTEND_ORIGIN` and SMTP settings in the backend environment for production newsletter links and delivery.

## Local test environment

Use a separate disposable MySQL database for tests. Create both databases with a local MySQL account (never point tests at production):

```sql
CREATE DATABASE art CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE art_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

Copy `.env.example` to `.env`, set `DB_NAME=art`, and set `TEST_MYSQL_DATABASE=art_test`. Run `pnpm --dir backend migrate` for the development database; integration tests should override `DB_NAME` with `art_test` in a dedicated test shell. `MAIL_MODE=log` keeps development email delivery local; OTPs and tokens are never logged by the application.

## MySQL providers and safe migration

The connection is configured only through environment variables (see `.env.example`).

- **Local or same-VPS MySQL:** set `DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD`. `DB_SSL_MODE=disabled` is acceptable only while MySQL is bound to loopback and not exposed publicly.
- **Hostinger/Aiven/remote MySQL:** take host, port, database, user, password, connection limits and TLS instructions from that account's control panel. Set `DB_SSL_MODE=required` when TLS is supported; certificate verification remains enabled. Set `DB_SSL_CA` to a trusted CA file or `DB_SSL_CA_PEM` to PEM text only when the provider requires a custom CA; otherwise Node's system trust store is used. Use `DB_SSL_MODE=disabled` only if the provider confirms TLS is unavailable and network access is restricted. Production requires an explicit mode. The legacy `DB_SSL=true|false` remains supported.

In PowerShell, set the password for the current session only, without echoing it: `$env:DB_PASSWORD = Read-Host "DB password"`. Process environment variables take precedence over `.env`.

`scripts/backup-local-db.ps1` is for a manual local dump. For server backups, `scripts/backup-db.mjs` requires a protected env file, a configured `RCLONE_REMOTE`, creates a compressed logical backup, and fails unless off-server upload succeeds. `deploy/systemd/haat-db-backup.{service,timer}` is the daily systemd template. `scripts/check-db.mjs --counts` provides a read-only inventory. `scripts/compare-db.mjs <source-env> <destination-env>` compares per-table row counts, table/column/index/foreign-key metadata, and checks for orphan references; run it with source writes frozen. `scripts/import-dump.mjs` refuses non-empty targets and strips dump `DROP` statements.

Never import into the source or production destination during verification. Keep a verified backup and the original database until the destination is validated. The full Hostinger VPS cutover and rollback procedure is in `DEPLOYMENT.md`.

## Production, security and scale (200k+ visitors/day)

- `NODE_ENV=production` refuses to start unless `COOKIE_SECRET` and `JWT_SECRET` are strong (32+ characters).
- Apply database migrations after deployment; password changes, resets, staff resets, and session revocation invalidate existing sessions.
- `TRUST_PROXY=<hops>` (e.g. `1`) must be set behind a load balancer/CDN so rate limits use the real client IP.
- Global API limits are 120 read-only requests/minute per IP (300 per verified user) and 20 writes/minute per IP (100 per verified user); sensitive routes also have dedicated limits. Production uses Redis for shared counters.
- MySQL uses UTC connections and bounded per-process pool settings: `DB_POOL_SIZE` (default 10, maximum 40), `DB_POOL_MAX_IDLE` (default 5), `DB_POOL_IDLE_TIMEOUT_MS` (default 60000), `DB_QUEUE_LIMIT` (default 200), and `DB_CONNECT_TIMEOUT_MS` (default 10000). Budget the sum across API replicas, workers, migrations, and administrative sessions against the database connection limit.
- First-party analytics is off until consent and records pseudonymous browser IDs, public paths and basic actions; it never stores raw IP addresses or form values, and events expire after 90 days. UTM source/medium/campaign are attached to a contact lead only when analytics is allowed.
- Contact enquiries can separately opt in to email and WhatsApp updates. Email opt-ins join the existing newsletter audience, receive unsubscribe links, and follow the one-email-per-recipient-per-calendar-week cap. WhatsApp follow-up is staff-initiated only for leads who opted in; no messages are sent automatically to new enquiry leads.
- Meta Pixel loads only after separate advertising consent and only when `NEXT_PUBLIC_META_PIXEL_ID` is configured in the frontend environment. It sends page-view and successful lead events without form values or contact details, but Meta may receive browser/network information including the visitor IP. Set up website-visitor custom audiences in Meta Business Suite; same-Wi-Fi users are not identified.
- Announcement and newsletter emails go through the `email_outbox` table. A background worker (`OUTBOX_WORKER=off` disables it; tune `OUTBOX_BATCH_SIZE`, `OUTBOX_CONCURRENCY`) sends in batches with retries and backoff, safe with several instances. Use a transactional SMTP provider (SES, Brevo, SendGrid) with a quota that fits your audience; `SMTP_MAX_CONNECTIONS` controls the pool.
- Public JSON API responses use a shared Redis cache with a maximum five-second TTL; when Redis is unavailable, the API keeps public responses in process memory for the same short window. Successful content mutations increment the shared cache version. Requests with cookies or authorization headers bypass the cache. Redis is also shared by API rate limits. `REDIS_CONNECT_TIMEOUT_MS` (default 5000) bounds initial connection attempts.
- The API enables gzip compression for compressible responses. Binary media remains served through existing storage/HTTP paths.
- Staff check-ins are limited per account (120/min), not per IP. Scans outside a staff member's assigned events/states are rejected and audit-logged.
- Production rate limits and public JSON cache are shared through Redis across backend instances; development and tests can use an in-memory rate-limit store when Redis is not configured. `GET /ready` reports database/Redis dependency state and process-local request, pool, and cache counters; keep it private to monitoring if exposing operational counters is not desired.

## Verification

- `pnpm --dir backend build` — backend TypeScript build
- `pnpm --dir backend test` — deterministic security and configuration tests
- `pnpm build` — frontend build
- Run `pnpm dev` and `pnpm --dir backend dev` in separate terminals to start both apps.

The health endpoint is `GET /health`; it returns `503` when the database is unavailable and never exposes credentials. MySQL integration, SMTP provider, QR concurrency, and production security tests remain skipped unless disposable services and credentials are explicitly configured.
