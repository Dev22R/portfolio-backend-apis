# Portfolio Backend

Production-grade, security-focused REST API for a personal portfolio website, built with **plain JavaScript (ESM)**, **Fastify v5**, **MongoDB (Mongoose)**, **Zod**, **Argon2**, and **Nodemailer**.

## Features

- **Home Status** (`GET /api/v1/status`, `PUT /api/v1/admin/status`, `PATCH /api/v1/admin/status/open-to-work`) backed by a singleton MongoDB document seeded on first run.
- **Contact Form** (`POST /api/v1/contact`, `GET /api/v1/admin/messages`) with Zod validation, HTML/script sanitization, honeypot spam trap, salted SHA-256 IP hashing, DB-first persistence, and asynchronous Nodemailer delivery (admin notification + optional auto-reply).
- **Admin Auth** (`POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`) using `httpOnly` JWT cookies, Argon2id password hashing, refresh token rotation with reuse detection, and 5-attempt / 15-minute account lockout.
- **Visitor Analytics** (`POST /api/v1/track/pageview`, `POST /api/v1/track/heartbeat`, and Admin read/delete endpoints under `/api/v1/admin/analytics/*`) with offline GeoIP (`geoip-lite`), UA & bot detection (`ua-parser-js` + `isbot`), DNT/GPC & consent support, 90-day TTL retention, and `DailyStats` aggregation. See [PRIVACY.md](./PRIVACY.md) for privacy details.
- **Security Hardening**: Helmet (with HSTS in production), strict CORS allow-list, tiered rate limiting (`429` + `Retry-After`), 10 KB body limit, strict `application/json` content-type check, NoSQL operator key stripping (`$` and `.`), CSRF custom header check (`X-Requested-With: XMLHttpRequest`), Pino sensitive-field redaction, centralized error handler, and `/health` + `/ready` probes.
- **OpenAPI Docs**: Auto-generated at `/docs` in non-production environments (`NODE_ENV !== 'production'`).

---

## Setup

### 1. Install Dependencies

Requires **Node.js 22+ LTS** (tested on Node 24) and a **MongoDB** instance (local or MongoDB Atlas).

```bash
cd backend
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Generate strong random secrets (at least 32 characters each) for `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `COOKIE_SECRET`, and `IP_HASH_SALT`:

```bash
openssl rand -base64 48
```

Run that command four times and paste a distinct value into each secret variable in `.env`.

### 3. SMTP / Brevo Setup (Contact Confirmation & Admin OTP)

Email is used for **two purposes only**:
1. Visitor contact confirmation (`"Your message has reached Devendra Mukati. He will contact you soon."`)
2. Admin forgot-password 6-digit OTP (`POST /api/v1/auth/forgot-password`)

*(New contact alerts to the admin are handled via Firebase Web Push, not email.)*

To configure **Brevo SMTP** (or any SMTP provider):
1. Log in to **Brevo Dashboard → SMTP & API** and copy your **SMTP Server** (`smtp-relay.brevo.com`), **Login** (`SMTP_USER`), and **SMTP Key** (`SMTP_PASS`).
2. Go to **Brevo Dashboard → Senders & Domains** and verify your sender email/domain (`MAIL_FROM`).
3. Set in `.env`:
   ```env
   SMTP_HOST=smtp-relay.brevo.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=your-brevo-smtp-login
   SMTP_PASS=your-brevo-smtp-key
   MAIL_FROM="Devendra Mukati <noreply@yourdomain.com>"
   AUTO_REPLY_ENABLED=true
   OTP_SECRET=<generate-with-npm-run-env:generate-secrets>
   OTP_EXPIRY_MINUTES=10
   ```
4. Verify SMTP connectivity by running:
   ```bash
   npm run mail:test
   ```

### 3.1 Brevo Webhook & Email Delivery Logs

Every outgoing email (`contact_confirmation` and `admin_otp`) is recorded in the `EmailLog` MongoDB collection (without ever storing email bodies or OTPs) and tagged with `X-Mailin-Tag: log_<EmailLog_id>`.

#### Registering the Webhook in Brevo
1. Set `BREVO_WEBHOOK_SECRET` in `.env` (generate with `npm run env:generate-secrets`).
2. In **Brevo Dashboard → Transactional → Settings → Webhook → Add a new webhook**:
   - **URL:** `https://your-backend-domain.com/api/v1/webhooks/brevo/<YOUR_BREVO_WEBHOOK_SECRET>` *(or use `https://your-backend-domain.com/api/v1/webhooks/brevo` if configuring a Bearer header)*.
   - **Events to select:** `Sent` (`request`), `Delivered`, `Deferred`, `Soft bounce`, `Hard bounce`, `Blocked`, `Spam`, `Invalid email`, `Error`.
3. *(Optional)* Set `WEBHOOK_IP_ALLOWLIST=1.179.112.0/20,172.246.240.0/20` to restrict webhook calls to Brevo's officially published IP ranges.

#### Testing Webhooks Locally
Expose port `4000` with a tunnel such as `cloudflared` or `ngrok`:
```bash
cloudflared tunnel --url http://localhost:4000
# or: ngrok http 4000
```
Then register `https://<tunnel-domain>/api/v1/webhooks/brevo/<BREVO_WEBHOOK_SECRET>` in Brevo's webhook settings.

#### Admin Email Log Endpoints
- `GET /api/v1/admin/emails` — Paginated email logs (`type`, `status`, `search`, `from`, `to`).
- `GET /api/v1/admin/emails/stats` — Counts by status & type, delivery/bounce rates, spam count, and 24h failures.
- `GET /api/v1/admin/emails/:id` — Full log detail and event timeline.

### 4. Seed the Admin User

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (minimum 12 characters) in `.env`, then run:

```bash
npm run seed:admin
```

### 5. Run the Server

```bash
# Development (with file watching & /docs Swagger UI enabled)
npm run dev

# Production
NODE_ENV=production npm start
```

---

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start server with `node --watch` |
| `npm start` | Start server in normal mode |
| `npm run seed:admin` | Upsert the single admin user from `.env` |
| `npm run lint` | Run ESLint across `src/` and `tests/` |
| `npm run format` | Format code with Prettier |
| `npm test` | Run Vitest suite with `mongodb-memory-server` |

---

## API Reference

All API routes are prefixed with `/api/v1`. State-changing cookie-authenticated routes (`POST /auth/refresh`, `POST /auth/logout`, `PUT /admin/status`, `PATCH /admin/status/open-to-work`) require the header `X-Requested-With: XMLHttpRequest`.

### System Probes

- `GET /health` — Liveness probe (`200 { status: "ok", timestamp }`)
- `GET /ready` — Readiness probe checking MongoDB (`200 { status: "ready", database: "connected" }`)

### Home Status

- `GET /api/v1/status` (Public)
  ```bash
  curl http://localhost:4000/api/v1/status
  ```
  Response (`200`):
  ```json
  {
    "currentCompany": "Acore IT Hub Pvt Ltd",
    "currentRole": "Software Engineer",
    "openToWork": true,
    "openToWorkText": "I am looking for a new opportunity.",
    "updatedAt": "2026-11-28T06:30:00.000Z"
  }
  ```

- `PUT /api/v1/admin/status` (Admin)
  ```bash
  curl -X PUT http://localhost:4000/api/v1/admin/status \
    -b cookies.txt \
    -H "Content-Type: application/json" \
    -H "X-Requested-With: XMLHttpRequest" \
    -d '{"currentCompany":"Acore IT Hub Pvt Ltd","currentRole":"Senior Backend Engineer","openToWorkText":"I am looking for a new opportunity."}'
  ```

- `PATCH /api/v1/admin/status/open-to-work` (Admin)
  ```bash
  curl -X PATCH http://localhost:4000/api/v1/admin/status/open-to-work \
    -b cookies.txt \
    -H "Content-Type: application/json" \
    -H "X-Requested-With: XMLHttpRequest" \
    -d '{"openToWork":false}'
  ```

### Contact Form

- `POST /api/v1/contact` (Public, strict rate limit)
  ```bash
  curl -X POST http://localhost:4000/api/v1/contact \
    -H "Content-Type: application/json" \
    -d '{"name":"Jane Doe","email":"jane@example.com","subject":"Hello","message":"Great portfolio!"}'
  ```
  Response (`201`):
  ```json
  {
    "success": true,
    "message": "Message sent successfully"
  }
  ```

- `GET /api/v1/admin/messages` (Admin)
  Query params: `page` (default `1`), `limit` (max `50`, default `20`), `status` (`new|read|archived`), `search`, `from`, `to`. Includes `meta.unreadCount`.
  ```bash
  curl "http://localhost:4000/api/v1/admin/messages?page=1&limit=20&status=new" -b cookies.txt
  ```

- `PATCH /api/v1/admin/messages/read?id=<messageId>` (Admin + CSRF)
  Marks one message as read (idempotent).
  ```bash
  curl -X PATCH "http://localhost:4000/api/v1/admin/messages/read?id=<messageId>" \
    -b cookies.txt \
    -H "X-Requested-With: XMLHttpRequest"
  ```

- `PATCH /api/v1/admin/messages/read/bulk` (Admin + CSRF)
  Marks 1–100 deduplicated messages as read in one bulk update.
  ```bash
  curl -X PATCH http://localhost:4000/api/v1/admin/messages/read/bulk \
    -b cookies.txt \
    -H "Content-Type: application/json" \
    -H "X-Requested-With: XMLHttpRequest" \
    -d '{"ids":["<id1>","<id2>"]}'
  ```

- `PATCH /api/v1/admin/messages/read/all` (Admin + CSRF)
  Marks all unread messages as read.
  ```bash
  curl -X PATCH http://localhost:4000/api/v1/admin/messages/read/all \
    -b cookies.txt \
    -H "X-Requested-With: XMLHttpRequest"
  ```

- `DELETE /api/v1/admin/messages?id=<messageId>` (Admin + CSRF)
  Deletes a single message (preserves related `EmailLog` entries).
  ```bash
  curl -X DELETE "http://localhost:4000/api/v1/admin/messages?id=<messageId>" \
    -b cookies.txt \
    -H "X-Requested-With: XMLHttpRequest"
  ```

- `POST /api/v1/admin/messages/delete/bulk` (Admin + CSRF)
  Deletes 1–100 deduplicated messages. Uses `POST` instead of `DELETE`-with-body because many proxies, hosts, and HTTP clients drop or reject request bodies on `DELETE`.
  ```bash
  curl -X POST http://localhost:4000/api/v1/admin/messages/delete/bulk \
    -b cookies.txt \
    -H "Content-Type: application/json" \
    -H "X-Requested-With: XMLHttpRequest" \
    -d '{"ids":["<id1>","<id2>"]}'
  ```

- `DELETE /api/v1/admin/messages/all?confirm=DELETE_ALL` (Admin + CSRF, Destructive)
  Deletes all messages. Requires exact `?confirm=DELETE_ALL` query parameter.
  ```bash
  curl -X DELETE "http://localhost:4000/api/v1/admin/messages/all?confirm=DELETE_ALL" \
    -b cookies.txt \
    -H "X-Requested-With: XMLHttpRequest"
  ```

### Admin Auth

- `POST /api/v1/auth/login` (Public)
  ```bash
  curl -X POST http://localhost:4000/api/v1/auth/login \
    -c cookies.txt \
    -H "Content-Type: application/json" \
    -d '{"email":"admin@example.com","password":"YourStrong12+Password"}'
  ```
- `POST /api/v1/auth/refresh` (Cookie + CSRF)
  ```bash
  curl -X POST http://localhost:4000/api/v1/auth/refresh \
    -b cookies.txt -c cookies.txt \
    -H "X-Requested-With: XMLHttpRequest"
  ```
- `GET /api/v1/auth/me` (Admin)
  ```bash
  curl http://localhost:4000/api/v1/auth/me -b cookies.txt
  ```
- `POST /api/v1/auth/logout` (Admin + CSRF)
  ```bash
  curl -X POST http://localhost:4000/api/v1/auth/logout \
    -b cookies.txt -c cookies.txt \
    -H "X-Requested-With: XMLHttpRequest"
  ```

### Visitor Analytics & Tracking

- `POST /api/v1/track/pageview` (Public, Origin allow-listed, 2 KB limit, rate limited)
  ```bash
  curl -X POST http://localhost:4000/api/v1/track/pageview \
    -H "Content-Type: application/json" \
    -H "Origin: http://localhost:3000" \
    -d '{"path":"/projects","title":"Projects","sessionId":"11111111-1111-4111-8111-111111111111","visitorId":"22222222-2222-4222-8222-222222222222"}'
  ```
- `POST /api/v1/track/heartbeat` (Public, accepts `application/json` or `text/plain` from `navigator.sendBeacon`)
  ```bash
  curl -X POST http://localhost:4000/api/v1/track/heartbeat \
    -H "Content-Type: text/plain" \
    -H "Origin: http://localhost:3000" \
    -d '{"sessionId":"11111111-1111-4111-8111-111111111111","path":"/projects","durationSeconds":42}'
  ```
- `GET /api/v1/admin/analytics/overview` (Admin) — Totals for date range (`from`, `to`) + `today`, `last7Days`, `last30Days`.
- `GET /api/v1/admin/analytics/pages` (Admin) — Top pages with views, unique visitors, and average time on page.
- `GET /api/v1/admin/analytics/visitors` (Admin) — Paginated visitors (`country`, `deviceType`, `browser`, `isBot`, `from`, `to`, `search`).
- `GET /api/v1/admin/analytics/visitors/:visitorId` (Admin) — Full visitor journey (sessions + ordered pageviews).
- `DELETE /api/v1/admin/analytics/visitors/:visitorId` (Admin + CSRF) — Erase all stored data for one visitor.
- `GET /api/v1/admin/analytics/live` (Admin) — Visitors active in the last 5 minutes.
- `GET /api/v1/admin/analytics/sources` (Admin) — Top referrers, UTM sources, countries, devices, and browsers.

Import [postman_collection.json](./postman_collection.json) and [postman_environment.json](./postman_environment.json) into Postman for ready-to-run chained requests.

---

## Firebase Cloud Messaging (Admin Web Push)

### Firebase Console Setup
1. Open [Firebase Console](https://console.firebase.google.com/) and create (or select) a project.
2. Go to **Project Settings → Cloud Messaging** and ensure **Firebase Cloud Messaging API (V1)** is enabled.
3. Under **Web configuration → Web Push certificates**, click **Generate key pair** to get your **VAPID public key** (`FIREBASE_VAPID_PUBLIC_KEY` in backend `.env` and `VITE_FIREBASE_VAPID_KEY` in `admin-panel/.env`).
4. Go to **Project Settings → General → Your apps → Add app (Web `</>`)**, register your admin panel app, and copy the `firebaseConfig` values into `admin-panel/.env` (`VITE_FIREBASE_*`).
5. Go to **Project Settings → Service accounts → Generate new private key**, download the JSON file (**never commit it**), and either:
   - Base64-encode or single-line stringify it into `FIREBASE_SERVICE_ACCOUNT_JSON`, **or**
   - Copy `project_id`, `client_email`, and `private_key` (keeping `\n` escapes) into `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` in `backend/.env`.
6. Set `PUSH_ENABLED=true` and `ADMIN_PANEL_URL=https://your-admin-domain.com` in `backend/.env`.

### Admin Notification Endpoints
- `POST /api/v1/admin/notifications/register` — Register/upsert FCM device token (`{ token, deviceLabel? }`)
- `DELETE /api/v1/admin/notifications/unregister` — Remove FCM device token (`{ token }`)
- `GET /api/v1/admin/notifications/devices` — List registered devices (masked token suffixes)
- `POST /api/v1/admin/notifications/test` — Send a test push notification
- `PATCH /api/v1/admin/notifications/preferences` — Pause/resume push (`{ enabled: boolean }`)

### Manual Push Notification Test Checklist
- [ ] **Chrome Desktop**: Enable notifications via bell icon → close tab → submit `/api/v1/contact` → verify "New message" system notification appears and clicking focuses/opens `/messages`.
- [ ] **Chrome Android**: Enable notifications → background Chrome → submit contact form → verify notification tray alert and click navigation.
- [ ] **Firefox Desktop**: Enable notifications → verify `onBackgroundMessage` notification and click behavior.
- [ ] **Safari / iOS (16.4+)**: Open admin panel in Safari → Share → **Add to Home Screen** → open installed PWA → tap bell to enable notifications → test background push.
- [ ] **Foreground Tab**: Keep admin panel focused → submit contact form → verify in-app toast ("New message...") + unread badge increment + tab title `(1) Admin` without duplicate system notification.
- [ ] **Denied Permission**: Block notifications in browser site settings → verify bell/settings displays re-enable instructions.

---

## Deployment Notes (Render / Railway)

1. Set **Root Directory** to `backend`, **Build Command** to `npm ci`, and **Start Command** to `npm start`.
2. Set `NODE_ENV=production` and `TRUST_PROXY=1` (both Render and Railway sit behind 1 reverse proxy hop).
3. Set `CORS_ORIGINS` to your exact frontend HTTPS URL(s) (no `*` wildcard).
4. If your frontend is hosted on a **different domain** (e.g. `portfolio.vercel.app` calling `api.onrender.com`), set `COOKIE_SAME_SITE=none` (cookies will automatically have `Secure: true` and `HttpOnly: true`) and send requests with `credentials: 'include'` + `X-Requested-With: XMLHttpRequest`.
5. Configure the platform's health check path to `/ready` (or `/health`).
