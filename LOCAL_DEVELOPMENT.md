# Local development

The local website and mobile app use the Express API on port `4000`, backed by MySQL on loopback. The app does not connect to a production database. The API limits its MySQL pool per process; local defaults are 10 connections and 5 idle connections.

## Start the services on Windows

1. Start the already-installed local MySQL service from an elevated PowerShell terminal if it is stopped:

   ```powershell
   Start-Service MySQL80
   ```

   The local MySQL configuration now binds only to `127.0.0.1`; its inbound port-3306 firewall allow rule is disabled. Keep `DB_HOST=127.0.0.1`, `DB_PORT=3306`, and `DB_SSL_MODE=disabled` in `backend/.env` for this loopback-only setup. Never put production credentials in this file.

2. Redis is optional for fallback development. Memurai Developer 4.1.2 is installed locally as a Redis-compatible service on `127.0.0.1:6379`; it is for local development only, must not be used in production, and its Developer Edition automatically stops after 10 days. Start it if stopped:

   ```powershell
   Start-Service Memurai
   ```

   For the combined command, set `LOCAL_REDIS_URL=redis://127.0.0.1:6379/0` in the same PowerShell session. For the standalone backend command below, set `REDIS_URL` instead. Without Redis, the API uses process-local rate limits and bypasses public caching; `/ready` reports `redis: "not-configured"`. Never point local development to production Redis.

3. From the repository root, start the website and backend together:

   ```powershell
   $env:LOCAL_REDIS_URL = "redis://127.0.0.1:6379/0"
   pnpm dev:all
   ```

   This binds the API to loopback, points Next.js at that API, forces local MySQL settings, and disables email/push workers. It requires ports `3000` and `4000` to be free; if an existing dev server is using either, stop it from its own terminal and rerun. The script does not kill existing processes. To run services separately, use two terminals:

   ```powershell
   # Terminal 1: API (workers are disabled for local development)
   Set-Location backend
   $env:HOST = "127.0.0.1"
   $env:PORT = "4000"
   $env:REDIS_URL = "redis://127.0.0.1:6379/0"
   $env:MAIL_MODE = "log"
   $env:OUTBOX_WORKER = "off"
   $env:PUSH_WORKER = "off"
   pnpm dev
   ```

   ```powershell
   # Terminal 2: website; same-origin /api requests proxy to the local API
   $env:BACKEND_API_URL = "http://127.0.0.1:4000"
   pnpm dev
   ```

4. Start Expo in a third terminal:

   ```powershell
   Set-Location mobile
   npm run start
   ```

   The local `mobile/.env` is configured for the Android emulator. Use the same backend with the address appropriate to another device:

   - Android emulator: `EXPO_PUBLIC_API_URL=http://10.0.2.2:4000/api`
   - iOS simulator: `EXPO_PUBLIC_API_URL=http://127.0.0.1:4000/api`
   - Physical device: use the computer's current LAN IP and run the backend bound to a private LAN interface. Restrict any Windows Firewall rule to the Private profile and local subnet; do not change MySQL's loopback binding.

      Physical devices require the computer's current LAN IP and a backend bound to a private LAN interface. Restrict any Windows Firewall rule to the Private profile and local subnet; do not change MySQL's loopback binding. This machine's current Wi-Fi profile is Public, so do not expose the API to the LAN on this network. The backend remains loopback-only unless a trusted Private network is selected and access is explicitly configured.

## Performance and cache checks

- `GET http://127.0.0.1:4000/health` checks the API and MySQL.
- `GET http://127.0.0.1:4000/ready` reports pool limits, query counts/durations/errors/slow-query count, and public-cache HIT/MISS/bypass/error counters.
- `DB_SLOW_QUERY_MS` controls slow-query warnings (default `250` ms). Logs report the operation and duration without logging SQL or values.
- Frequently accessed public API routes use cache-aside through Redis with bounded TTLs. Successful admin content writes invalidate the shared public cache version. Private requests bypass caching. Without Redis, requests go directly to MySQL.
- Public Next.js API fetches use a 30-second revalidation window and are memoized for matching GET requests during a server render.
- Event and artist APIs already support bounded `page`/`pageSize` pagination while preserving the original response shape when pagination is not requested.

## Local measurements

On this machine, the backend initially timed out. The cause was UTC session initialization calling `.catch()` on MySQL's callback-style raw pool connection; it prevented normal DB-backed responses. After switching that hook to the callback API and restarting the local backend:

| Check | Before | After |
|---|---:|---:|
| Backend `/health` | timed out at 8 s | 21 ms |
| Backend `/api/events` | timed out at 8 s | 19 ms |
| Website `/` | timed out at 18 s | 1.31 s |
| Website `/exhibitions` | timed out at 18 s | 0.98 s |
| Website `/about` | timed out at 18 s | 1.19 s |
| Website `/gallery` | 0.64 s | 0.72 s |

After warm-up, the 10 sampled public pages returned `200` in `0.29–1.70 s` in Next.js development mode. Twenty-five simultaneous local `GET /api/events` requests all returned `200` (p95 `92.44` ms). These are local development observations, not production-capacity claims.

A sweep of all 65 non-dynamic app routes returned `200`. The first route visits took `0.6–3.9 s` while Next.js compiled pages; on a follow-up of the ten slowest routes, p50 was `1.07 s` and p95 was `1.46 s`. Five dynamic routes were not included because they require real content IDs.

Memurai answered `PING` on loopback. The live API reported `database: "ok"` and `redis: "ok"`; two event reads produced one cache miss and one hit. After incrementing the public-cache version in Redis, the next pair produced another miss and hit, confirming version-based invalidation and recaching without changing business data. A 25-request concurrent `/api/events` run returned all `200`; p95 was `123.15 ms` for a cold cache version and `77.56 ms` for warmed cache hits. The earlier no-Redis 25-request sample had p95 `92.44 ms`; local measurements are approximate and not production-capacity claims. No notification or email delivery was triggered.
