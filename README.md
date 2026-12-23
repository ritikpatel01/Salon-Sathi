# ✂️ SalonSathi — Smart Salon Management & Online Booking Platform

<p align="center">
  A modern, full-stack SaaS platform designed to simplify salon operations, automate appointment bookings, and improve customer experiences.
</p>

<p align="center">
  <a href="https://salon-sathi-web.onrender.com">Live Demo</a> ·
  <a href="https://salon-sathi.onrender.com">API</a> ·
  <a href="https://github.com/ritikpatel01">GitHub</a>
</p>

---

## 🌐 Live Application

| Service | URL |
|---|---|
| Frontend | https://salon-sathi-web.onrender.com |
| Backend API | https://salon-sathi.onrender.com |
| API Base URL | https://salon-sathi.onrender.com/api |

> **Note:** The application is deployed on Render. Availability and response times may vary depending on hosting service status and instance activity.

---

## 📖 About SalonSathi

SalonSathi is a full-stack salon management and online appointment booking platform built to modernize how salons operate.

Traditional salon management often involves manual appointment scheduling, disconnected customer records, inefficient staff coordination, and limited business insights.

SalonSathi brings these operations together in one centralized platform.

It provides dedicated experiences for three user roles:

- **Salon Owners:** Manage salon operations, services, staff, customers, inventory, subscriptions, and business reports.
- **Staff Members:** Manage assigned appointments and participate in salon inventory workflows.
- **Customers:** Explore salon services, browse available appointments, book services, and receive notifications.

Customers can also book appointments through a public booking page without creating an account.

The platform is designed around secure authentication, role-based access control, reliable booking workflows, and scalable backend infrastructure.

---

## ✨ Key Features

### 🔐 1. Authentication & Security

- Secure user registration and login.
- JWT authentication using HTTP-only cookies.
- Role-based access control (RBAC).
- Session version validation and session revocation.
- Secure logout and authentication state management.
- OTP-based password recovery.
- HMAC-hashed OTP verification.
- Redis-backed rate limiting.
- Double-submit CSRF protection.
- Secure cookie configuration for production environments.

### 🏪 2. Salon Management

- Salon owner onboarding.
- Salon profile management.
- Service creation and management.
- Service catalogue for customers.
- Staff account management.
- Staff invitation and acceptance workflow.
- Centralized salon administration.

### 📅 3. Online Appointment Booking

- Public salon booking without authentication.
- Multi-step booking experience.
- Service selection.
- Staff selection.
- Availability checking.
- Customer contact information.
- Appointment submission with idempotency protection.
- Appointment lifecycle management.

### 👥 4. Customer Management

- Customer records.
- Customer-facing dashboard.
- Salon and service browsing.
- Appointment tracking.
- Booking notifications.

### 💈 5. Staff Management

- Dedicated staff dashboard.
- Staff invitation workflow.
- Appointment management.
- Inventory request workflows.
- Role-based access to salon resources.

### 📦 6. Inventory Management

- Product and inventory management.
- Inventory transaction tracking.
- Staff inventory requests.
- Inventory reporting.
- Inventory-related application events.

### 📊 7. Dashboard & Business Analytics

- Dedicated owner dashboard.
- Appointment summaries.
- Business reports.
- Customer and service information.
- Inventory insights.
- Centralized operational management.

### 🔔 8. Real-Time Notifications

- Redis / Valkey Pub/Sub integration.
- Event-driven notification infrastructure.
- Appointment-related events.
- Inventory-related events.
- Realtime frontend event hooks.

### 💳 9. Subscription Management

- Subscription management APIs.
- Subscription status handling.
- Billing-related application workflows.
- Payment gateway adapter structure.

> Payment gateway adapters currently include mocked integrations. Production payment processing should not be considered enabled until the respective gateway integrations are completed and verified.

---

## 🛠️ Technology Stack

SalonSathi uses a modern JavaScript-based full-stack architecture.

| Layer | Technology |
|---|---|
| Frontend | React |
| Build Tool | Vite |
| Routing | React Router |
| API Communication | Axios |
| Backend Runtime | Node.js 24 |
| Backend Framework | Express.js |
| Database | MongoDB |
| Database Transactions | MongoDB Replica Set |
| Caching & Messaging | Redis / Valkey |
| Authentication | JWT |
| Password Hashing | bcrypt |
| OTP Security | HMAC |
| Rate Limiting | Redis-backed |
| Containerization | Docker |
| Local Infrastructure | Docker Compose |
| Frontend Hosting | Render Static Site |
| Backend Hosting | Render Web Service |

---

## 🏗️ System Architecture

SalonSathi follows a modular full-stack architecture that separates frontend presentation, backend business logic, database operations, and infrastructure services.

```mermaid
flowchart TB
    Customer[Customer]
    Owner[Salon Owner]
    Staff[Staff Member]

    subgraph Frontend
        Web[React + Vite Application]
        Router[React Router]
        APIClient[Axios API Client]
    end

    subgraph Backend
        Express[Express.js API]
        Auth[Authentication & Security]
        Controllers[Controllers]
        Services[Business Logic]
        Workers[Background Workers]
    end

    subgraph Infrastructure
        Mongo[(MongoDB Replica Set)]
        Redis[(Redis / Valkey)]
        PubSub[Redis Pub/Sub]
    end

    Customer --> Web
    Owner --> Web
    Staff --> Web

    Web --> Router
    Router --> APIClient
    APIClient --> Express

    Express --> Auth
    Auth --> Controllers
    Controllers --> Services

    Services --> Mongo
    Services --> Redis
    Services --> PubSub
    Workers --> Mongo
    Workers --> Redis
    PubSub --> Web
```

### Architecture Highlights

- Modular backend with separate controllers, services, middleware, and routes.
- Centralized authentication and authorization.
- Database transactions supported by MongoDB replica set infrastructure.
- Redis-backed rate limiting and messaging.
- Dedicated frontend API client with credential and CSRF handling.
- Separate deployment of frontend and backend services.

---

## 📁 Project Structure

```text
Salon-Sathi/
│
├── apps/
│   │
│   ├── web/
│   │   ├── src/
│   │   │   ├── api/
│   │   │   │   ├── axios.js
│   │   │   │   └── publicBooking.js
│   │   │   │
│   │   │   ├── components/
│   │   │   ├── context/
│   │   │   ├── hooks/
│   │   │   ├── pages/
│   │   │   │
│   │   │   └── App.jsx
│   │   │
│   │   └── vite.config.js
│   │
│   └── server/
│       └── src/
│           ├── app/
│           │   └── createApp.js
│           │
│           ├── bootstrap/
│           │   └── startApplication.js
│           │
│           ├── config/
│           ├── controllers/
│           ├── maintenance/
│           ├── middleware/
│           ├── models/
│           ├── routes/
│           ├── services/
│           ├── workers/
│           │
│           └── server.js
│
├── docs/
│
├── infrastructure/
│   └── docker/
│       └── server.Dockerfile
│
├── packages/
│   └── shared/
│
├── scripts/
│
├── .dockerignore
├── .gitignore
├── .nvmrc
├── docker-compose.yml
├── package.json
└── package-lock.json
```

---

## 🔗 Application Routes

### Frontend Routes

| Route | Description | Access |
|---|---|---|
| `/` | Landing page | Public |
| `/login` | User authentication | Public |
| `/register` | Account registration | Public |
| `/forgot-password/*` | Password recovery | Public |
| `/staff/invite/:token` | Staff invitation acceptance | Public |
| `/owner/onboarding` | Salon owner onboarding | Owner |
| `/owner/dashboard` | Salon management dashboard | Owner |
| `/customer/dashboard` | Customer dashboard | Customer |
| `/staff/dashboard` | Staff dashboard | Staff |
| `/book/:slug` | Public salon booking | Public |

### Backend REST API

All API routes are mounted under `/api`.

| Endpoint | Responsibility |
|---|---|
| `/api/auth` | Registration, login, logout, sessions, password recovery |
| `/api/salons` | Salon management and directory |
| `/api/services` | Service management and catalogue |
| `/api/staff` | Staff management and invitations |
| `/api/appointments` | Appointment lifecycle |
| `/api/public` | Public booking and availability |
| `/api/customers` | Customer management |
| `/api/dashboard` | Dashboard summaries |
| `/api/reports` | Business reporting |
| `/api/inventory` | Inventory and stock workflows |
| `/api/subscription` | Subscription management |

---

## 🛡️ Security Architecture

Security is an important part of SalonSathi's backend design.

### Authentication

- HS256-signed JWT authentication.
- HTTP-only authentication cookies.
- Secure production cookie configuration.
- Session version checks.
- Server-side session revocation.

### CSRF Protection

- Double-submit CSRF protection.
- CSRF validation before authentication route handling.
- Host-only `__Host-` CSRF cookie in production.
- Explicit CSRF header configuration.

### Password & OTP Security

- bcrypt password hashing.
- HMAC-hashed OTP codes.
- Limited OTP verification attempts.
- Short-lived password reset authorization.
- Generic password recovery responses to reduce account enumeration.

### Infrastructure Security

- Redis-backed rate limiting.
- Credentialed CORS configuration.
- Express proxy trust configuration for Render.
- Sanitized security diagnostics.
- Required and distinct production JWT and CSRF secrets.

Production security secrets must each contain at least 32 bytes.

---

## ⚙️ Environment Configuration

Create environment variables for the backend and frontend before running the application.

### Backend Environment Variables

Location: `apps/server`

| Variable | Description | Required |
|---|---|---|
| `SALONSATHI_RUNTIME` | Runtime environment identifier | As configured |
| `JWT_SECRET` | JWT signing secret | Yes |
| `CSRF_SECRET` | CSRF signing secret | Yes |
| `MONGO_URI` | MongoDB connection string | Yes |
| `REDIS_URL` | Redis / Valkey connection URL | Yes |

### Frontend Environment Variables

Location: `apps/web`

| Variable | Description |
|---|---|
| `VITE_API_BASE_URL` | Absolute API URL including `/api` |
| `VITE_API_PROXY_TARGET` | Optional local development proxy target |

### Example Frontend Configuration

```env
VITE_API_BASE_URL=https://salon-sathi-web.onrender.com/api
```

### Production Secret Requirements

- Use separate values for `JWT_SECRET` and `CSRF_SECRET`.
- Both secrets must be at least 32 bytes.
- Never commit environment files containing actual secrets.
- Configure production environment variables through the hosting provider.

---

## 🚀 Getting Started

Follow these instructions to run SalonSathi locally.

### Prerequisites

Make sure you have installed:

- Node.js 24 or compatible version.
- npm.
- Docker.
- Docker Compose.
- Git.

### 1. Clone the Repository

```bash
git clone https://github.com/ritikpatel01/Salon-Sathi.git

cd Salon-Sathi
```

### 2. Configure Environment Variables

Configure the required backend and frontend environment variables.

Use your own local MongoDB replica set and Redis / Valkey configuration, or use the provided Docker Compose infrastructure.

### 3. Start the Application with Docker

Build and start the application:

```bash
docker compose up -d --build
```

### 4. Check Running Containers

```bash
docker compose ps
```

### 5. View Application Logs

```bash
docker compose logs -f
```

### 6. Stop the Application

```bash
docker compose down
```

---

## ☁️ Deployment Architecture

SalonSathi is deployed using Render with separate frontend and backend services.

### Backend Deployment

**Service:** `Salon-Sathi`

| Setting | Configuration |
|---|---|
| Runtime | Node |
| Start Command | `npm start` |
| Database | MongoDB Replica Set |
| Messaging | Redis / Valkey |

Configure the following environment variables:

- `SALONSATHI_RUNTIME`
- `JWT_SECRET`
- `CSRF_SECRET`
- `MONGO_URI`
- `REDIS_URL`

### Frontend Deployment

**Service:** `salon-sathi-web`

| Setting | Configuration |
|---|---|
| Service Type | Static Site |
| Build Tool | Vite |
| API Configuration | `VITE_API_BASE_URL` |

Set:

```env
VITE_API_BASE_URL=https://salon-sathi-web.onrender.com/api
```

### Render Redirects and Rewrites

Configure these rules in the exact order:

| Source | Destination | Action |
|---|---|---|
| `/api/*` | `https://salon-sathi.onrender.com/api/*` | Rewrite |
| `/*` | `/index.html` | Rewrite |

**Important:** Keep the API rewrite above the frontend SPA fallback.

This configuration provides:

1. Same-origin API requests from the frontend.
2. More reliable credentialed cookie handling.
3. Consistent CSRF cookie and request handling.
4. Correct React Router navigation on direct URL access and page refresh.

---

## 🧠 Engineering Highlights

Some of the important engineering concepts implemented in SalonSathi include:

- Multi-role application architecture.
- Modular Express.js backend.
- Centralized authentication and authorization.
- Session revocation mechanisms.
- Secure cookie-based authentication.
- Double-submit CSRF protection.
- Idempotent public booking submission.
- MongoDB replica set transaction support.
- Redis-backed rate limiting.
- Redis Pub/Sub event infrastructure.
- OTP-based password recovery.
- Containerized local development.
- Separate frontend and backend deployment.

These architectural decisions help provide a foundation for reliability, maintainability, and future scalability.

---

## 🗺️ Future Improvements

Potential areas for further development include:

- Complete production payment gateway integrations.
- Automated subscription billing.
- Advanced analytics and business intelligence.
- Automated appointment reminders.
- Enhanced customer loyalty and reward programs.
- Mobile application.
- Automated integration and end-to-end testing.
- Advanced monitoring and observability.
- Improved onboarding and customer support workflows.

---

## 👨‍💻 Author

**Ritik Patel**

Full Stack Developer | MERN Stack | Backend Development

- GitHub: [@ritikpatel01](https://github.com/ritikpatel01)

---

## 📄 License

Add the appropriate license for this repository before redistributing or using the project under an open-source license.

---

<p align="center">
  <strong>SalonSathi</strong>
  <br/>
  Making Salon Management Smarter, Simpler, and More Connected. ✂️
</p>
