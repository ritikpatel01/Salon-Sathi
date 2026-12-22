# Billing and payment integration status

## Managed local development

The isolated launcher enables manual billing and trial enrollment by default. Restart the local API with the chosen settings. Keep `--local-smtp` if your server uses SMTP.

```sh
SALONSATHI_BILLING_ENABLED=true SALONSATHI_TRIAL_ENROLLMENT_ENABLED=true npm run local:server -- --local-smtp
SALONSATHI_BILLING_ENABLED=false npm run local:server -- --local-smtp
```

Set only `SALONSATHI_TRIAL_ENROLLMENT_ENABLED=false` to pause new trials while keeping plan requests open. The local launcher selects Pro version 1. Its first-enrollment policy applies only to the isolated runtime. Production approval gates remain separate.

The authenticated salon owner can use `GET /api/subscription` and POST to its `/trial`, `/request` and `/cancel` routes. The plural path remains supported. Writes require CSRF protection. The server uses the owner's salon and sets prices in NPR. Starter is free. Pro costs 999 monthly or 9,999 yearly. Enterprise costs 2,499 monthly or 24,999 yearly. Plan descriptions are provisional and impose no feature restrictions.

Opening the page never writes data. Onboarded owners can accept the displayed terms for one 336-hour Pro trial. A withdrawn manual request on free Starter preserves eligibility. Cancellation takes effect at period end. While a request is pending, cancellation withdraws that request first.

The history shows requested amounts and plan events. No money moves, no paid plan activates automatically, and no provider validates a reference. Pending requests require separate manual review. The application has no merchant settlement or approval endpoint.

## Production release decision

Stage 3 keeps billing, enrollment and payments unavailable. Account creation, sign-in and subscription reads never enroll an owner. The supported tenant model is one salon per owner. Khalti is the intended first provider and remains disconnected. eSewa is deferred.

## Production trial foundation

- Only the literal string `true` enables each independent switch. `SALONSATHI_BILLING_ENABLED` controls the owner surface. `SALONSATHI_TRIAL_ENROLLMENT_ENABLED` is also required at enrollment. Neither defaults on. No environment setting supplies approval evidence.
- `SALONSATHI_TRIAL_ELIGIBLE_SALONS` is only a candidate filter. Missing, malformed or duplicate IDs grant nothing. Onboarding uses the existing legacy profile fallback. Neither onboarding nor a listed ID proves historical eligibility.
- `SALONSATHI_TRIAL_PLAN` and `SALONSATHI_TRIAL_PLAN_VERSION` must identify the exact available catalogue entry. There is no default or automatic upgrade. Catalogue prices, staff limits and entitlements remain provisional. The owner catalogue is unavailable while billing is disabled. Final visibility requires approval.
- The server has no connected approval source. A future authorized source must verify existing-salon evidence, current owner, approval authority, revocation and policy revision. It must bind the exact plan to an approved 14-day offer and supply the retained, versioned terms text and matching SHA-256 digest. Never infer age from an ObjectId. No cutoff, plan, terms or eligibility decisions have been approved here.

## Owner API and evidence

`GET /api/subscriptions/current` returns status and eligibility independently of the optional `/plans` and `/plans/:code/:version` reads under the same prefix. The UI uses Kathmandu time. A valid offer requires an initially unchecked owner acceptance. `POST /api/subscriptions/trial` accepts only `acceptedTerms` (boolean true), `termsVersion`, `offerVersion` and `requestId` (UUID). A stale offer requires fresh review. Old empty requests cannot enroll.

The server controls the salon, initiating owner, plan version, timestamps and duration. One insert-only upsert stores trial and immutable consent evidence together using the salon ObjectId as `_id`. Evidence includes the acceptance, request ID, terms and offer versions, digest, eligibility decision and policy version. Keep the original terms retrievable. A digest alone cannot establish what was accepted. Historical records receive no invented consent.

A retry must match the authenticated owner, salon and original evidence. Reconcile an uncertain outcome through a primary majority read. An existing record blocks replacement even after expiration. A conflict or unavailable result must never reset the clock. The UI rechecks status after uncertainty and never automatically submits consent. Tab session storage can retain the pending UUID and offer version until a subscription is observed. Acceptance and terms are never saved there. With storage blocked, the request ID survives in memory while the section remains mounted.

Trials run for exactly 336 hours, including the start instant and excluding the end. Reads derive trial expiration without a write. Preserve historical paid fields as recorded. There is no automatic grace, renewal, cancellation, paid activation, deletion or access restriction. Existing paid records need separate policy review.

## Verification limits

The subscription model disables automatic collection and index creation. Verify the physical collection, unique identity and historical records separately before rollout. Mocked races cannot establish database concurrency. The single-document insert does not serialize independent ownership or eligibility changes. See [production readiness](PRODUCTION_READINESS.md) for approval and verification requirements. Stage 4 remains unauthorized.

## Offline provider adapters

`apps/server/src/services/paymentProviders/` contains provider-specific adapters behind a small registry:

- Khalti checkout creation posts the server-calculated amount in paisa to the fixed sandbox or production API host. A browser callback is not treated as proof: the adapter requires the stored `pidx` and order ID, performs provider lookup, matches the expected amount, and only returns `verified: true` for `Completed`.
- eSewa checkout creates a signed form using the server-calculated NPR amount. The callback payload must have a valid HMAC-SHA256 signature and match the order and merchant product code; the adapter then calls the fixed status endpoint. Only a matching `COMPLETE` status is verified.
- Both clients reject redirects, use fixed HTTPS provider endpoints, require an allowlisted website origin, and return generic errors without provider response bodies or credentials.
- Tests inject mocked `fetch` functions. Payment models, invoice persistence, checkout and callback routes, refund processing, and reconciliation remain pending. The adapters have no activation path, and payment collection remains disabled.

The implementation follows the current official provider specifications: [Khalti ePayment Web Checkout](https://docs.khalti.com/khalti-epayment/) and [eSewa ePay](https://developer.esewa.com.np/pages/Epay). Khalti requires merchant-side lookup and directs merchants to treat only `Completed` as success. eSewa documents a signed response and a server-side transaction status check. A browser redirect alone must never activate a subscription.

### Provider contract recheck — 2026-12-13

- Khalti's current web-checkout documentation specifies paisa amounts, says the amount must be greater than 1,000 paisa, and recommends the lookup endpoint after redirect. The adapter enforces the greater-than-NPR-10 boundary, verifies the stored `pidx`, order ID and amount against lookup, and marks only `Completed` as verified. Pending, expired, canceled, failed, and refunded outcomes do not verify as successful. See [Khalti Web Checkout](https://docs.khalti.com/khalti-epayment/).
- eSewa's indexed official ePay documentation shows HMAC-SHA256/base64 signed response fields, a callback amount example grouped as `1,000.0`, and a server-side transaction-status endpoint. The adapter validates the response signature and order/product/amount, canonicalizes the amount for status lookup, and verifies only `COMPLETE`. The official portal denied direct retrieval during this check; its indexed official page content was available via search. See [eSewa ePay](https://developer.esewa.com.np/pages/Epay).
- This was a source-to-documentation review only. It did not execute either provider adapter against a sandbox or live account. Provider contract behavior and merchant-specific configuration therefore remain unverified at runtime.

## Required before enabling payments

1. Confirm the commercial policy in `PRODUCTION_READINESS.md`.
2. Obtain merchant accounts and sandbox credentials for the chosen providers.
3. Add persistent payment attempts with unique provider references and idempotency constraints, plus atomic subscription activation after verified payment.
4. Add provider sandbox, duplicate callback, mismatched amount/order, retry, refund, and reconciliation tests.
5. Verify the complete flow against the provider sandbox and reconcile provider dashboard records before considering production approval.

No sandbox or live provider requests were made in this implementation cycle.
