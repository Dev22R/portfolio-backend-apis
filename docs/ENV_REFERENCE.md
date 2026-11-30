# Environment Variables Reference

Complete inventory of every environment variable used across `/backend`, `/admin-panel`, and `/frontend-snippets`.

---

## 1. App Core

| Variable | Required? | Used by | Type & Format | Example Value | Default | How to Get / Generate | Security Level | Notes & Gotchas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | Optional | `env.js`, `logger.js`, `security.js`, `cors.js`, `auth.service.js` | Enum: `development` \| `production` \| `test` | `production` | `development` | Set by hosting platform or CLI | Public | Controls HSTS, secure cookies, Swagger disable, and strict prod checks. |
| `PORT` | Optional | `server.js`, `cors.js`, `swagger.js` | Integer (`1-65535`) | `4000` | `4000` | Set by Render/Railway automatically | Public | Do **not** hardcode on Render/Railway; platform injects `PORT`. |
| `HOST` | Optional | `server.js` | String | `0.0.0.0` | `0.0.0.0` | Bind address | Public | Use `0.0.0.0` in containers/cloud hosts. |
| `SITE_URL` | Production only | `contact.service.js`, `email-templates.js` | Valid URL | `https://portfolio.example.com` | `http://localhost:3000` | Your live portfolio URL | Public | Cannot be `localhost` in production. |
| `TRUST_PROXY` | Optional | `app.js` | Integer (`>= 0`) | `1` | `1` | Reverse proxy hops | Public | Required for accurate `request.ip` behind Render/Railway/Nginx. |
| `LOG_LEVEL` | Optional | `env.js`, `logger.js` | Enum: `fatal`..`trace` | `info` | `info` (prod) / `debug` (dev) | Choose verbosity | Public | Pino redacts all secrets, tokens, passwords, and raw IPs. |

---

## 2. Database

| Variable | Required? | Used by | Type & Format | Example Value | Default | How to Get / Generate | Security Level | Notes & Gotchas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `MONGODB_URI` | **Always** | `db.js`, `seed-admin.js` | MongoDB connection URI | `mongodb+srv://user:pass@cluster.mongodb.net/portfolio` | None | Local MongoDB or MongoDB Atlas Connect dialog | **Secret** | Use separate DB names for dev (`portfolio`) and prod (`portfolio_prod`). Tests use `mongodb-memory-server`. |
| `CONTACT_MESSAGE_TTL_DAYS` | Optional | `db.js`, `contact.model.js` | Integer (`>= 0`) | `0` | `0` | Retention days (`0` = keep forever) | Public | Auto-deletes contact messages after N days if `> 0`. |

---

## 3. Auth & Sessions

| Variable | Required? | Used by | Type & Format | Example Value | Default | How to Get / Generate | Security Level | Notes & Gotchas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `JWT_ACCESS_SECRET` | **Always** | `auth.js` | String (`>= 32` chars) | `<48-byte-base64>` | None | `npm run env:generate-secrets` | **Secret** | Must differ from `JWT_REFRESH_SECRET`; no placeholders in prod. |
| `JWT_REFRESH_SECRET` | **Always** | `auth.js` | String (`>= 32` chars) | `<48-byte-base64>` | None | `npm run env:generate-secrets` | **Secret** | Rotating invalidates all active refresh tokens. |
| `JWT_ACCESS_TTL_SECONDS` | Optional | `auth.js`, `auth.service.js` | Integer (`60-86400`) | `900` | `900` (15m) | Seconds | Public | Short-lived access token TTL. |
| `JWT_REFRESH_TTL_SECONDS` | Optional | `auth.js`, `auth.service.js` | Integer (`300-2592000`) | `604800` | `604800` (7d) | Seconds | Public | Refresh token TTL with rotation. |
| `COOKIE_SECRET` | **Always** | `auth.js` | String (`>= 32` chars) | `<48-byte-base64>` | None | `npm run env:generate-secrets` | **Secret** | Used by `@fastify/cookie`. |
| `COOKIE_DOMAIN` | Optional | `auth.service.js` | Domain string | `.example.com` | `undefined` | Your root domain | Public | Leave blank for localhost or cross-domain `SameSite=none`. |
| `COOKIE_SAME_SITE` | Optional | `auth.service.js` | `lax` \| `strict` \| `none` | `none` | `lax` | Hosting topology | Public | Use `none` if admin panel is on a different domain (requires HTTPS). |
| `ADMIN_EMAIL` | Seed only | `seed-admin.js` | Valid email | `admin@example.com` | None | Your admin login email | Public | Not needed at runtime after seeding. |
| `ADMIN_PASSWORD` | Seed only | `seed-admin.js` | String (`12-128` chars) | `Strong12+CharPass!` | None | Password manager | **Secret** | Validated at seed time only; never stored in server runtime env. |

---

## 4. CORS & Security

| Variable | Required? | Used by | Type & Format | Example Value | Default | How to Get / Generate | Security Level | Notes & Gotchas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `CORS_ORIGINS` | **Always** | `cors.js`, `analytics.routes.js` | Comma-separated URLs | `https://portfolio.com,https://admin.portfolio.com` | None | Your frontend & admin origins | Public | `*` and `localhost` are rejected in `NODE_ENV=production`. |
| `SWAGGER_ENABLED` | Optional | `swagger.js` | Boolean string | `true` | `true` (dev) / `false` (prod) | Toggle `/docs` | Public | Always forced `false` in `NODE_ENV=production`. |

---

## 5. Rate Limiting

| Variable | Required? | Used by | Type & Format | Example Value | Default | How to Get / Generate | Security Level | Notes & Gotchas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `RATE_LIMIT_GLOBAL_MAX` | Optional | `rate-limit.js` | Integer (`> 0`) | `100` | `100` | Max requests per IP | Public | Global default window. |
| `RATE_LIMIT_GLOBAL_WINDOW_MS` | Optional | `rate-limit.js` | Integer (`> 0`) | `900000` | `900000` (15m) | Milliseconds | Public | Window for global limit. |
| `RATE_LIMIT_CONTACT_MAX` | Optional | `contact.routes.js` | Integer (`> 0`) | `5` | `5` | Max submissions per IP | Public | Strict anti-spam limit. |
| `RATE_LIMIT_CONTACT_WINDOW_MS` | Optional | `contact.routes.js` | Integer (`> 0`) | `3600000` | `3600000` (1h) | Milliseconds | Public | Window for contact form. |
| `RATE_LIMIT_LOGIN_MAX` | Optional | `auth.routes.js` | Integer (`> 0`) | `5` | `5` | Max login attempts | Public | Keyed by IP + email. |
| `RATE_LIMIT_LOGIN_WINDOW_MS` | Optional | `auth.routes.js` | Integer (`> 0`) | `900000` | `900000` (15m) | Milliseconds | Public | Window for login limit. |
| `RATE_LIMIT_STATUS_MAX` | Optional | `status.routes.js` | Integer (`> 0`) | `300` | `300` | Max status GETs | Public | Generous limit for home screen. |
| `RATE_LIMIT_STATUS_WINDOW_MS` | Optional | `status.routes.js` | Integer (`> 0`) | `900000` | `900000` (15m) | Milliseconds | Public | Window for status GET. |
| `REDIS_URL` | Optional | `.env.example` | Redis URI | `redis://user:pass@host:6379` | `undefined` | Upstash / Redis Cloud | **Secret** | Reserved for distributed rate-limiting; in-memory store used if unset. |

---

## 6. Email (Nodemailer - Contact Confirmation & Admin OTP)

| Variable | Required? | Used by | Type & Format | Example Value | Default | How to Get / Generate | Security Level | Notes & Gotchas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `BREVO_API_KEY` | Recommended on Render Free | `mailer.js` | String (`xkeysib-...`) | `xkeysib-xxxx` | `undefined` | Brevo → SMTP & API → API Keys | **Secret** | Uses HTTPS port 443 (bypasses Render Free SMTP port blocks). |
| `SMTP_HOST` | Prod (if no `BREVO_API_KEY`) | `mailer.js` | Hostname | `smtp-relay.brevo.com` | `undefined` | Brevo → SMTP & API | Public | App boots in dev even if unset; OTP returns 503 if unset. |
| `SMTP_PORT` | Optional | `mailer.js` | Integer (`1-65535`) | `587` | `587` | Brevo → SMTP & API | Public | `587` for STARTTLS (`SMTP_SECURE=false`), `465` for TLS (`true`). |
| `SMTP_SECURE` | Optional | `mailer.js` | Boolean string | `false` | `false` | Match `SMTP_PORT` | Public | `false` for port 587, `true` for port 465. |
| `SMTP_USER` | Production (when mail enabled) | `mailer.js` | String | `7a1b2c001@smtp-brevo.com` | `undefined` | Brevo → SMTP & API | **Secret** | SMTP login username. |
| `SMTP_PASS` | Production (when mail enabled) | `mailer.js` | String | `xsmtpsib-xxxx` | `undefined` | Brevo → SMTP & API | **Secret** | SMTP key/password. |
| `MAIL_FROM` | Production (when mail enabled) | `mailer.js` | RFC 5322 From | `"Devendra Mukati <noreply@yourdomain.com>"` | `undefined` | Brevo → Senders & Domains | Public | Must be a verified sender in Brevo. |
| `AUTO_REPLY_ENABLED` | Optional | `contact/mail.js` | Boolean string | `true` | `true` | Feature toggle | Public | Controls visitor contact confirmation email. |
| `OTP_SECRET` | **Always** | `auth.service.js` | String (`>= 32` chars) | `<48-byte-base64>` | None | `npm run env:generate-secrets` | **Secret** | HMAC-SHA256 key for hashing 6-digit admin reset OTPs. |
| `OTP_EXPIRY_MINUTES` | Optional | `auth.service.js` | Integer (`5-15`) | `10` | `10` | Minutes | Public | Admin OTP validity window. |
| `ADMIN_EMAIL` | Seed & `mail:test` | `seed-admin.js`, `mail-test.js` | Valid email | `admin@example.com` | `undefined` | Your admin email | Public | Target for `npm run seed:admin` and `npm run mail:test`. |
| `BREVO_WEBHOOK_SECRET` | Production (when mail enabled) | `emails.routes.js` | String (`>= 32` chars) | `<48-byte-base64>` | `undefined` | `npm run env:generate-secrets` | **Secret** | Passed as `Authorization: Bearer` or `:secret` path segment. |
| `WEBHOOK_IP_ALLOWLIST` | Optional | `emails.routes.js` | Comma-separated CIDRs | `1.179.112.0/20,172.246.240.0/20` | `undefined` | Brevo official IP ranges doc | Public | Empty = disabled. Verified behind `TRUST_PROXY`. |
| `EMAIL_LOG_RETENTION_DAYS` | Optional | `db.js`, `emails.model.js` | Integer (`1-3650`) | `90` | `90` | Days | Public | Auto-deletes `EmailLog` records via MongoDB TTL index. |

---

## 7. Analytics & Tracking

| Variable | Required? | Used by | Type & Format | Example Value | Default | How to Get / Generate | Security Level | Notes & Gotchas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `IP_HASH_SALT` | **Always** | `contact.service.js`, `analytics.service.js` | String (`>= 32` chars) | `<48-byte-base64>` | None | `npm run env:generate-secrets` | **Secret** | Used for SHA-256 IP hashing. |
| `TRACK_BOTS` | Optional | `analytics.service.js` | Boolean string | `false` | `false` | Feature toggle | Public | When `false`, bots increment `DailyStats.botPageviews` only. |
| `STORE_RAW_IP` | Optional | `analytics.service.js` | Boolean string | `true` | `true` | Privacy toggle | Public | Set `false` to store only `ipHash` (GDPR-stricter). |
| `RESPECT_DNT` | Optional | `analytics.service.js` | Boolean string | `true` | `true` | Privacy toggle | Public | Anonymizes visits with `DNT: 1` or `Sec-GPC: 1`. |
| `TRACKING_REQUIRES_CONSENT` | Optional | `analytics.service.js` | Boolean string | `false` | `false` | Privacy toggle | Public | Requires `consent: true` in payload if enabled. |
| `RETENTION_DAYS` | Optional | `db.js`, `analytics.model.js` | Integer (`1-3650`) | `90` | `90` | TTL days | Public | Auto-deletes raw `PageView` documents after N days. |
| `TRACK_RATE_LIMIT_MAX` | Optional | `analytics.routes.js` | Integer (`> 0`) | `60` | `60` | Per-IP / min | Public | Protects `/track/*` from flooding. |
| `TRACK_RATE_LIMIT_WINDOW_MS` | Optional | `analytics.routes.js` | Integer (`> 0`) | `60000` | `60000` (1m) | Milliseconds | Public | Window for IP track limit. |
| `TRACK_SESSION_RATE_LIMIT_MAX` | Optional | `analytics.routes.js` | Integer (`> 0`) | `30` | `30` | Per-session / 10m | Public | Caps pageviews per session. |
| `TRACK_SESSION_RATE_LIMIT_WINDOW_MS` | Optional | `analytics.routes.js` | Integer (`> 0`) | `600000` | `600000` (10m) | Milliseconds | Public | Window for session track limit. |
| `GEOIP_DB_PATH` | Optional | `env.js` | File path | `./GeoLite2-City.mmdb` | `undefined` | MaxMind (optional) | Public | `geoip-lite` works offline out of the box when unset. |

---

## 8. Firebase Push Notifications

| Variable | Required? | Used by | Type & Format | Example Value | Default | How to Get / Generate | Security Level | Notes & Gotchas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `PUSH_ENABLED` | Optional | `firebase.js`, `notifications.service.js` | Boolean string | `false` | `false` | Feature toggle | Public | When `true`, Firebase credentials are required at startup. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Feature (`PUSH_ENABLED=true`) | `firebase.js` | JSON or Base64 string | `eyJ0eXBlIjoi...` | `undefined` | Firebase Console → Service Accounts | **Secret** | Alternative to the 3 separate `FIREBASE_*` fields below. |
| `FIREBASE_PROJECT_ID` | Feature (`PUSH_ENABLED=true`) | `firebase.js` | String | `my-portfolio-123` | `undefined` | Service account JSON | Public | Used if `FIREBASE_SERVICE_ACCOUNT_JSON` is unset. |
| `FIREBASE_CLIENT_EMAIL` | Feature (`PUSH_ENABLED=true`) | `firebase.js` | Email | `firebase-adminsdk@...` | `undefined` | Service account JSON | **Secret** | Used if `FIREBASE_SERVICE_ACCOUNT_JSON` is unset. |
| `FIREBASE_PRIVATE_KEY` | Feature (`PUSH_ENABLED=true`) | `firebase.js` | PEM key (`\n` escaped) | `"-----BEGIN PRIVATE KEY-----\n..."` | `undefined` | Service account JSON | **Secret** | Keep `\n` escapes intact in `.env`. |
| `FIREBASE_VAPID_PUBLIC_KEY` | Feature (`PUSH_ENABLED=true`) | `.env.example` | Base64URL string | `BEl62iUYg...` | `undefined` | Firebase Console → Web Push certs | Public | Also used as `VITE_FIREBASE_VAPID_KEY` on frontend. |
| `ADMIN_PANEL_URL` | Production only | `notifications.service.js` | Valid URL | `https://admin.portfolio.com` | `http://localhost:5173` | Admin panel URL | Public | Cannot be `localhost` in production. |
| `PUSH_COLLAPSE_SECONDS` | Optional | `notifications.service.js` | Integer (`0-3600`) | `10` | `10` | Seconds | Public | Throttles rapid pushes per admin. |
| `PUSH_INCLUDE_PREVIEW` | Optional | `notifications.service.js` | Boolean string | `true` | `true` | Privacy toggle | Public | Set `false` to hide sender name/snippet from push payload. |

---

## 9. Frontend & Admin Panel (`VITE_*` / `NEXT_PUBLIC_*`)

> **SECURITY WARNING:** Every variable prefixed with `VITE_` or `NEXT_PUBLIC_` is bundled into client-side JavaScript and visible to every visitor. **NEVER** put `JWT_*`, `COOKIE_SECRET`, `SMTP_PASS`, or Firebase Service Account keys here.

| Variable | Required? | Used by | Type & Format | Example Value | Default | How to Get / Generate | Security Level |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `VITE_API_URL` | **Always** (Admin / Vite) | `admin-panel/src/hooks/usePushNotifications.js`, `tracker.js` | URL | `https://api.portfolio.com` | `""` | Backend hosting URL | Public |
| `NEXT_PUBLIC_API_URL` | Feature (Next.js) | `frontend-snippets/tracker.js` | URL | `https://api.portfolio.com` | `""` | Backend hosting URL | Public |
| `VITE_FIREBASE_API_KEY` | Feature (Admin Push) | `admin-panel/src/lib/firebase.js`, `vite.config.js` | String | `AIzaSy...` | `""` | Firebase Console → Web App | Public |
| `VITE_FIREBASE_AUTH_DOMAIN` | Feature (Admin Push) | `admin-panel/src/lib/firebase.js`, `vite.config.js` | Hostname | `proj.firebaseapp.com` | `""` | Firebase Console → Web App | Public |
| `VITE_FIREBASE_PROJECT_ID` | Feature (Admin Push) | `admin-panel/src/lib/firebase.js`, `vite.config.js` | String | `my-portfolio-123` | `""` | Firebase Console → Web App | Public |
| `VITE_FIREBASE_STORAGE_BUCKET` | Feature (Admin Push) | `admin-panel/src/lib/firebase.js`, `vite.config.js` | Hostname | `proj.firebasestorage.app` | `""` | Firebase Console → Web App | Public |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Feature (Admin Push) | `admin-panel/src/lib/firebase.js`, `vite.config.js` | Numeric string | `123456789012` | `""` | Firebase Console → Web App | Public |
| `VITE_FIREBASE_APP_ID` | Feature (Admin Push) | `admin-panel/src/lib/firebase.js`, `vite.config.js` | App ID | `1:123:web:abc` | `""` | Firebase Console → Web App | Public |
| `VITE_FIREBASE_VAPID_KEY` | Feature (Admin Push) | `admin-panel/src/lib/firebase.js` | Base64URL string | `BEl62iUYg...` | `""` | Firebase Console → Web Push certs | Public |

---

## 10. Not Found in Code

The following items were checked and are **not** implemented in this codebase (no invented variables):
- Contact form idempotency key TTL (`IDEMPOTENCY_TTL`)
- Contact background retry queue settings (`EMAIL_RETRY_COUNT`, `EMAIL_RETRY_DELAY`)
- Warm-up / keep-alive cron settings
- MaxMind GeoLite2 license key (`MAXMIND_LICENSE_KEY`) — `geoip-lite` works offline without a license key
- CI workflow files / Dockerfile / `vercel.json` / `render.yaml`
