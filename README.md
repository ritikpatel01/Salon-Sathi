# SalonSathi

SalonSathi is a full-stack salon management and online booking platform built for salon owners, staff, and customers. It supports multi-role dashboards, real-time notifications, inventory tracking, reports, subscriptions, and unauthenticated public booking.

**Live Frontend:** https://salon-sathi-web.onrender.com  
**Live API:** https://salon-sathi.onrender.com

---

## Tech Stack

- **Frontend (`apps/web`):** React, Vite, React Router, Axios
- **Backend (`apps/server`):** Node.js (Node 24 in Docker), Express, MongoDB (replica set), Redis (Valkey)
- **Authentication & Security:** HS256 JWT in HTTP-only cookies, Double CSRF protection (`__Host-` cookie in production), bcrypt password hashing, HMAC-hashed OTP password recovery, Redis-backed rate limiting, and session revocation
- **Deployment:** Docker Compose (local), Render Static Site + Render Node Web Service (production)

---

## Project Structure

```text
Salon-Sathi/
├── apps/
│   ├── web/
│   │   ├── src/
│   │   │   ├── api/            # axios.js (credentialed client + CSRF), publicBooking.js
│   │   │   ├── components/     # Dashboard, management, and settings components
│   │   │   ├── context/        # Authentication state
│   │   │   ├── hooks/          # Realtime event hooks
│   │   │   ├── pages/          # Customer, Owner, Staff, Auth, and Public Booking pages
│   │   │   └── App.jsx         # Route definitions
│   │   └── vite.config.js      # Vite build & API base URL validation
│   └── server/
│       └── src/
│           ├── app/            # createApp.js (Express, CORS, trust proxy, route mounts)
│           ├── bootstrap/      # startApplication.js (startup & index checks)
│           ├── config/         # authSecurity.js, sessionCookies.js, redis.js, bookingReadiness.js
│           ├── controllers/    # Request handlers
│           ├── maintenance/    # Index checks and maintenance utilities
│           ├── middleware/     # Auth, CSRF, validation, rate limits, staff identity
│           ├── models/         # MongoDB schemas
│           ├── routes/         # Express route definitions under /api
│           ├── services/       # Business logic & session revocation
│           ├── workers/        # Background jobs
│           └── server.js       # Entrypoint
├── docs/
├── infrastructure/
│   └── docker/
│       └── server.Dockerfile
├── packages/
│   └── shared/
├── scripts/
├── .dockerignore
├── .gitignore
├── .nvmrc
├── docker-compose.yml
├── package.json
└── package-lock.json

## Key Features & Routes

### Frontend Routes (`apps/web/src/App.jsx`)
- `/` — Landing page
- `/login` — User login
- `/register` — Account registration
- `/forgot-password/*` — Rate-limited OTP password recovery flow
- `/staff/invite/:token` — Staff invitation acceptance
- `/owner/onboarding` — Salon owner setup
- `/owner/dashboard` — Salon, service, staff, report, inventory, and subscription management
- `/customer/dashboard` — Service catalogue, salon browsing, appointments, and notifications
- `/staff/dashboard` — Staff appointment and inventory workflows
- `/book/:slug` — Multi-step public booking flow (service, staff, availability, contact)

### Backend API (`/api`)
Mounted in `apps/server/src/app/createApp.js`:
- `/api/auth` — Registration, login, logout, session check, password recovery
- `/api/salons` — Salon management and directory
- `/api/services` — Service management and customer catalogue
- `/api/staff` — Staff accounts and invitations
- `/api/appointments` — Appointment lifecycle
- `/api/public` (public booking) — Salon, staff, availability, and idempotent booking submission
- `/api/customers` — Salon customer records
- `/api/dashboard` — Dashboard summaries
- `/api/reports` — Business reports
- `/api/inventory` — Products, transactions, requests, reports, and events
- `/api/subscription` — Subscription management
- Event/notification endpoints backed by Redis pub/sub

## Security Architecture

- **JWT & Session Revocation:** HS256 JWT stored in an HTTP-only cookie. Session version and revocation records are checked on authenticated requests.
- **Double CSRF Protection:** Enforced globally before `/api/auth` routes. Production CSRF cookies use `HttpOnly`, `Secure`, `SameSite=None`, `Path=/`, and a host-only `__Host-` cookie name.
- **Keys:** `JWT_SECRET` and `CSRF_SECRET` are required, must be distinct, and must each be at least 32 bytes in production.
- **CORS & Proxy:** Express sets `trust proxy` to `1` in production for Render's reverse proxy, with `credentials: true` and the CSRF header explicitly allowed.
- **Password Recovery:** Uses generic responses, rate-limited OTP stages, HMAC-hashed codes, limited verification attempts, and short-lived hashed reset authorization.
- **Safe Diagnostics:** `csrfMiddleware.js` logs sanitized rejection reasons without printing secrets or token values.

---

## Environment Variables

### Server (`apps/server`)
| Variable | Description |
| --- | --- |
| `SALONSATHI_RUNTIME` | Runtime environment identifier |
| `JWT_SECRET` | Signing key for JWTs (min 32 bytes in production, must differ from `CSRF_SECRET`) |
| `CSRF_SECRET` | Signing key for Double CSRF (min 32 bytes in production, must differ from `JWT_SECRET`) |
| `MONGO_URI` | MongoDB connection string (replica set required for transactions) |
| `REDIS_URL` | Redis / Valkey connection URL |

### Web (`apps/web`)
| Variable | Description |
| --- | --- |
| `VITE_API_BASE_URL` | Absolute HTTPS API base URL including `/api` (for Render same-origin rewrite: `https://salon-sathi-web.onrender.com/api`) |
| `VITE_API_PROXY_TARGET` | Optional local dev proxy target for `/api` (defaults to localhost) |

---

## Local Development

### Using Docker Compose
`docker-compose.yml` starts MongoDB (configured as a replica set), Redis, the API server, and the web app:

```bash
docker compose up -d --build

## Render Deployment Guide

### 1. Backend Web Service (`Salon-Sathi`)
- Runtime: **Node**
- Start command: `npm start`
- Ensure MongoDB (replica set) and Redis (`salon-sathi-redis`) environment variables are configured.

### 2. Frontend Static Site (`salon-sathi-web`)
Set **Environment Variable**:
- `VITE_API_BASE_URL` = `https://salon-sathi-web.onrender.com/api`

Configure **Redirects/Rewrites** in this exact order (API rule **must** be above the SPA fallback):

| Source | Destination | Action |
| --- | --- | --- |
| `/api/*` | `https://salon-sathi.onrender.com/api/*` | `Rewrite` |
| `/*` | `/index.html` | `Rewrite` |

**Why this matters:**
1. Rewriting `/api/*` through `salon-sathi-web.onrender.com` makes API requests **same-origin**, preventing mobile browsers (such as iOS Safari and strict Chrome/Samsung Internet) from stripping third-party CSRF cookies.
2. Rewriting `/*` to `/index.html` prevents `Not Found` errors when refreshing or directly visiting React Router paths like `/login`, `/register`, or `/book/:slug`.

## Author
**Ritik Patel** — [github.com/ritikpatel01](https://github.com/ritikpatel01)





