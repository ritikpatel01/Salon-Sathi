# SalonSathi production readiness

**Status: not approved for commercial production.** This document records implementation and verification limits. It does not certify legal compliance, live infrastructure, or payment-provider readiness.

## Application state

- The backend is an Express/Mongoose API with Redis-backed rate limits. The web app is React/Vite. The mobile and shared package manifests have no application source in this checkout.
- A salon owner can complete an account-backed setup flow for the salon profile, Kathmandu weekly hours, and the first service. New salons store an explicit setup flag, committed in the same MongoDB transaction as the first service. Legacy salons with a completed profile retain dashboard access. Changes to the service catalogue do not reopen onboarding.
- Appointment, customer, staff, inventory, reporting, authentication, public booking, and password recovery workflows have offline regression coverage.
- Owners can publish optional cancellation and rescheduling instructions in Booking Settings. Customers see the saved instructions before submitting an online booking. Owners handle changes through the existing appointment controls.
- Owner appointment views show the recorded status history, including new bookings, owner transitions, and expired public holds. Older appointments start recording history on their next status change. Historical events are left as stored.
- One salon per owner remains the supported tenant model for this release. Multi-branch accounts are not implemented.
- Stage 3 hardens explicit owner consent for a 14-day trial. Billing and enrollment default off independently. No approved eligibility source or retained offer is connected. Expiry does not restrict salon operations. Paid activation, invoices and payment collection remain disabled. See [Billing status](BILLING_STATUS.md) for the contract and unresolved decisions.
- eSewa and Khalti adapter code is isolated and tested with mocked requests. No provider credentials, sandbox account, provider calls, or payment transactions were used. The adapters are not connected to subscription persistence or customer-facing checkout.
- In-app notifications cover appointment creation, confirmation, cancellation and rescheduling, stock requests, staff stock reports, and automatic downward crossings into the low-stock threshold. Appointment alerts go to the salon owner and active linked staff assigned to the appointment. On reschedule, the previous and new assigned staff are eligible. Low-stock alerts go to the salon owner and active linked staff with an explicit inventory-management grant. The owner manages that grant in Staff Management, and missing legacy values deny inventory access. Staff without the grant can read and acknowledge their own appointment notifications through the Notifications section of their workspace. Notification writes are deduplicated per salon, recipient and event. Appointment and inventory categories default on and can be opted out per user. Delivery is in-app.
- Appointment reports expose completed appointment value, which is not a record of payment received or reconciled cash revenue.

## Configuration and environment separation

The offline inspection entry uses `inspection`. Operational startup accepts `primary` or `isolated`. Development requires explicit disposable resource identity and approval. See [startup modes](STARTUP_MODES.md) for target formats, authorization, workers and rollback. Keep separate credentials and targets for local, test, staging, and production environments.

Configuration names referenced by source include:

- Core runtime: `SALONSATHI_RUNTIME`, `NODE_ENV`, `PORT`, `MONGO_URI`, `REDIS_URL`, `JWT_SECRET`, `CSRF_SECRET`, `JWT_EXPIRES_IN`.
- Public booking: `PUBLIC_BOOKING_DEPLOYMENT_READY`, `PUBLIC_BOOKING_ORIGIN`, `PUBLIC_BOOKING_FINGERPRINT_KEY`.
- Staff invitations: `FRONTEND_URL`.
- The subscription foundation reads `SALONSATHI_BILLING_ENABLED`, `SALONSATHI_TRIAL_ENROLLMENT_ENABLED`, `SALONSATHI_TRIAL_ELIGIBLE_SALONS`, `SALONSATHI_TRIAL_PLAN` and `SALONSATHI_TRIAL_PLAN_VERSION`. Environment settings alone cannot authorize a trial.
- Frontend builds require `VITE_API_BASE_URL` in the build process environment. Supply the approved absolute HTTPS API base URL, including its API path prefix if applicable. The URL is public browser configuration. See the [web workspace README](../apps/web/README.md).
- Mail: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, and the manual-test-only `EMAIL_TEST_RECIPIENT`.
- Image storage: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.

Do not copy secret values into this document. Production signing keys must be distinct and meet the source validation policy. MongoDB and Redis URLs must use the selected environment's isolated credentials and approved network boundaries.

## Database and Redis operations

- Booking requires a replica set or compatible transaction-capable deployment, writable primary, logical sessions, and the required named partial indexes. Startup verifies these conditions. They have not been checked against staging or production.
- Primary compatibility startup invokes `createIndexes()` for inventory, staff-customer workflow, revocation, and customer-contact models. The Salon schema has automatic index creation disabled; startup verifies the named `owner_1` unique index read-only and fails before listening if it is missing or incorrect. The `public_booking_slug` index is separately verified by booking readiness; if public booking is part of a release, verify both indexes before deploying. The isolated-only index utility uses a direct single-seed connection and checks the server-reported single-member loopback topology, but MongoDB metadata cannot rule out a tunnel that impersonates that same topology. Use an operator-controlled isolated test instance, never a tunnel, and follow the approved production procedure in `docs/DB_INDEX_OPERATIONS.md`. No database was accessed for this project cycle.
- Rate limiting uses Redis. The password-change path has an account limit and IP limit; Redis store errors are configured to fail closed. Shared counters and recovery behavior have only been verified with offline fixtures.
- Do not run deployment migrations or index operations until a staging environment is confirmed isolated and an explicit staging verification plan is approved.

## Network, cookies, and proxy configuration

- Production auth cookies are configured `HttpOnly`, `Secure`, and `SameSite=Lax`; CSRF uses a separate signing key and double-submit protection.
- CORS currently allows local web origins and the configured public-booking origin. Confirm the production owner-app and public-booking origin layout before launch.
- The application does not configure Express `trust proxy`. If deployed behind a proxy, configure only the known trusted proxy addresses/hops after selecting the host. Do not enable blanket proxy trust; rate-limit IP identity depends on the trusted network boundary.
- TLS termination, certificate management, DNS, WAF, and network policies depend on the hosting provider and remain unselected.

## Health, logs, and monitoring

- `GET /api/healthz/live` is a process liveness check. `GET /api/healthz/ready` checks lifecycle, MongoDB and Redis readiness and returns a generic response. `GET /api/healthz/components` reports separate storage and worker states.
- Request logs include a generated correlation ID, HTTP method, status, and elapsed milliseconds. They omit path, query, headers, body, and account identity to avoid recording tokens or personal data.
- External error monitoring, alert routing, distributed tracing, database/Redis metrics, payment reconciliation alerts, and background-worker dashboards are not configured.
- Readiness checks and request telemetry have unit/offline tests; live dependency readiness was not tested.

## Backups, recovery, and operations

Before production, select and document an owner for each item:

- MongoDB backup mechanism, frequency, retention, encryption, access controls, restore rehearsal, recovery point objective, and recovery time objective.
- Redis persistence/recovery policy and which data can be reconstructed after loss.
- Deployment host, HTTPS and domain configuration, environment secret manager, rollout and rollback procedure, and index migration procedure.
- Support channel and hours, account suspension/recovery, salon onboarding assistance, data export/deletion, subscription disputes, payment reconciliation, refund handling, and incident response.
- Privacy notice, terms, consent, retention, and Nepal-specific regulatory/payment-provider obligations require qualified business/legal review. No compliance claim is made.

## Trial release blockers

Stage 4 requires separate authorization. Keep both gates off across all instances, including during rollback. Older servers accept an empty trial body and may ignore the enrollment gate. Disable billing before reverting, preserve all existing records and never backfill acceptance.

- Obtain approval for historical eligibility evidence, approval authority and versioning, missing dates, ownership changes, revocation timing and the consistency guarantees required during enrollment. A separate ownership read cannot serialize a transfer with a subscription insert.
- Approve the exact trial plan, access terms, offer, retained terms archive, consent and retention process, retry policy, catalogue visibility and post-expiry behavior. Leave prices and staff limits provisional. Paid renewal, grace, cancellation and transitions remain undecided.
- Separately authorize isolated MongoDB tests for competing enrollments, uncertain writes, immutable evidence and legacy compatibility. Separately authorize read-only operational verification of the subscription collection, unique salon identity, historical timestamps and existing records. Index or data changes need their own approval.
- Verify the owner flow, stale offers, accessibility, session isolation, operational regressions and absence of provider calls before any rollout. Khalti remains disconnected and eSewa deferred.

## Verification scope

- Stage 3 tests were updated without execution. Once separately authorized, run `node --test apps/server/tests/subscriptions.test.js` and `node --test apps/web/src/components/SubscriptionSection.test.js` from the project root under the pinned Node version. These use offline fixtures. The browser test creates a temporary profile and files. Neither suite establishes real database concurrency or provider behavior.
- Frontend lint and production build are available as workspace scripts. Build output should be directed outside the checkout during audit runs.
- No live MongoDB, Redis, email, SMS, or payment provider was contacted. No production configuration or secret values were read.
- Browser automation requires a headless Chrome-capable runner. A browser test can be skipped by the existing suite when Chrome is unavailable; any skip/failure must be reported, not counted as a pass.

## Go-live blockers

1. Select hosting and verify separate staging MongoDB/Redis instances, database transactions/indexes, TLS, origins, proxy trust, and provider network access.
2. Confirm billing policy before enabling any subscription or payment flow. Current homepage now states that pricing and trials are not active.
3. Obtain merchant approval and credentials, then run official provider sandbox flows and reconciliation tests. No real payment processing is authorized by this project brief.
4. Establish tested backup/restore, monitoring/alerting, customer support, incident response, and privacy/legal procedures.
5. Complete full language coverage and browser/device accessibility and responsive verification for all authenticated workflows.
