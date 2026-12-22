# SalonSathi startup and operations

Use Node 24.20.0 from .nvmrc and run npm commands from the repository root. Keep primary credentials and deployment files outside the development environment. No command in this document grants permission to operate on an existing resource.

## Offline inspection

```sh
npm run inspect:startup --workspace=apps/server
```

This one-shot command accepts no arguments. Leave SALONSATHI_RUNTIME unset or set it to inspection. Conflicting selections and enabled worker flags fail closed. The separate entry allows only the policy and runtime modules, blocks application timers and global network clients, checks the module cache and emits a redacted capability report. It neither loads dotenv nor starts Express. Network and worker fields describe the guarded application path. They are not OS traffic measurements. Use a trusted Node executable without preloaded modules or custom loaders. For independent containment run without credentials, mounted production files or network access.

## Isolated local development

Only after an operator has authorized disposable resources, supply these values in a dedicated process environment. The application does not provision them. Never use tunnels, shared servers or production credentials. The local fixtures must be bound to a private loopback-only environment. The URI format intentionally accepts no authentication parameters and is unsuitable for shared hosts. Restrict process and network access independently.

| Setting | Requirement |
|---|---|
| SALONSATHI_RUNTIME | isolated, explicitly supplied before launch |
| SALONSATHI_LOCAL_RESOURCE_ID | A unique disposable identity matching ss_local_ followed by 12–40 lowercase ASCII letters or digits |
| SALONSATHI_DISPOSABLE_APPROVAL | The same identity, supplied only after independent operator approval |
| MONGO_URI | mongodb://127.0.0.1:PORT/salonsathi_test?replicaSet=ID with the approved identity and explicit port |
| REDIS_URL | redis://127.0.0.1:PORT on a dedicated disposable Redis instance |
| JWT_SECRET, CSRF_SECRET | Independent local-only signing keys. Never reuse production material |
| PORT | Optional loopback HTTP port, default 5000 |
| SALONSATHI_BOOKING_EXPIRY_ENABLED | Optional exact true or false, default false |
| SALONSATHI_CLOUDINARY_CLEANUP_ENABLED | Optional exact true or false, default false |

The MongoDB client connects directly to one literal seed. The writable, session-capable replica set must advertise exactly the selected loopback address, port and replica-set name, without passives or arbiters. Redis must already have a string marker at salonsathi:disposable:identity matching the ID. The client reads it before limiter scripts load. Local reconnect is disabled to avoid reusing a replaced endpoint. Restart after a Redis outage. Local target checks require an initial connection to inspect server identity. They cannot prove physical isolation or identify a spoofed service. Never assume loopback means disposable.

Exclude SMTP, Cloudinary, Khalti, eSewa and test-recipient settings. Local media returns a fixed placeholder and never stores or destroys external images. Email uses a bounded in-memory recording transport cleared on shutdown. No mailbox or real email delivery is provided. Use synthetic users only. Payment adapters require an injected offline transport. The application has no live payment transport. Billing and trial policy are unchanged.

After separate approval and provisioning, including index verification, launch from that environment with

```sh
SALONSATHI_RUNTIME=isolated npm run dev --workspace=apps/server
```

Nodemon passes --isolated on every child invocation. A missing or different process mode is rejected before loading dotenv. The primary environment file is never a development fallback. Failure to establish local resources stops startup. Local API requests may write records. Repeated starts load the Redis rate-limit scripts. Both workers are off unless separately enabled. Public booking requires a successful expiry scan even if the deployment origin is configured.

## Schema maintenance

The following commands contact MongoDB and require separate local authorization. Do not use them as offline checks. The commands require the isolated MongoDB target and approval above. No Redis connection is required.

```sh
npm run indexes:plan --workspace=apps/server
npm run indexes:verify --workspace=apps/server
```

Plan lists the manifest and differences using metadata reads. Verify fails on missing or incompatible requirements. The manifest derives ordered keys and options from all 16 model schemas plus the named public booking indexes. It includes each collection's server-managed _id index, uniqueness, partial filters, sparse, collation, TTL and feature association. Unexpected unrelated indexes are retained. An absent _id index on an existing collection is a conflict. Local startup requires the full manifest even for optional features. No automated repair runs on startup.

Only following separate schema and retention approval, review a fresh plan and stop concurrent writers. The following command can create collections and indexes and enable expiration of existing revoked-session records. Never execute it as a startup hook.

```sh
npm run indexes:apply --workspace=apps/server -- --confirm="$SALONSATHI_LOCAL_RESOURCE_ID" --approve-session-ttl
```

Apply rejects primary mode and conflicting definitions, preflights owner integrity, rechecks topology before changes, creates missing objects and verifies the result. It never drops or replaces indexes. Unique builds can fail on existing duplicates. The operation is not atomic. If interrupted, stop and review a fresh plan. Preserve any partially provisioned resources for operator review. TTL expiry runs on MongoDB independently of the application. No production maintenance command is authorized here.

## Primary compatibility and deployment

The existing npm start --workspace=apps/server path can read the server dotenv file and connect to primary resources. It requires a primary selection from the file or process. It is not an inspection command. Do not run it without deployment approval. Preserve existing MongoDB, Redis, authentication, public booking, invitation, Cloudinary and mail configuration per PRODUCTION_READINESS.md. Use a secret manager and a restricted network. Do not provide local approval settings in primary mode.

Primary retains the owner_1 prerequisite, Mongoose schema defaults and nine explicit index operations including session TTL. These can change schema before a failed start. The auth limiter factory awaits Redis script initialization before binding. There is no in-memory fallback. The listener binds before worker activation to avoid processing queues on a bind failure. Business routes are gated during startup and draining.

Primary retains immediate cleanup and storage-eligible expiry. Omit both worker flags or use true. Attempts to silently disable these responsibilities fail configuration. Worker ownership is per API process. A multi-replica deployment needs an explicit operational ownership review. Queue leases and transaction guards do not provide a cluster-wide scheduler lock. Missing Cloudinary configuration can still cause retry bookkeeping for eligible primary tasks. Check provider configuration before deployment.

## Probes and shutdown

- GET /api/healthz/live preserves the liveness body.
- GET /api/healthz/ready preserves the readiness body. It requires the ready lifecycle phase and MongoDB and Redis availability.
- GET /api/healthz/components reports application, mongo, redis, bookingStorage and the enabled, started and healthy fields for bookingExpiry and cloudinaryCleanup. Its HTTP status follows application readiness. Monitor individual fields independently.
- Storage readiness reflects the last probe. Worker health reflects recent processing, not a guaranteed delivery or a full backlog check. Public booking also checks the configured origin, healthy expiry processing and Redis. Other salon functionality can remain ready when a feature is unavailable.
- SIGINT, SIGTERM and Nodemon SIGUSR2 trigger one drain. The process closes the listener, stops scheduling, waits for active work, releases providers and limiters, closes Redis and disconnects MongoDB. The drain deadline is 15 seconds with a 16-second process watchdog covering pending startup. Timeout or cleanup failure exits unsuccessfully. SIGUSR2 is re-sent after removing handlers on successful drain. Forced exit cannot undo a committed transaction or external deletion. Review interrupted work and lease recovery.

## Transition and rollback

Before production rollout, verify the target, database backup and restore, index definitions, Redis scripts, rate-limit failures, provider configuration, worker ownership and signal behavior in approved staging. Record previous release, configuration, expected index contract and queue state. Protect health endpoints at the deployment boundary. Do not enable paid operations.

A later verification-only primary release requires separate approval. Provision and verify every required collection and index through controlled production maintenance, including a separate TTL retention review. Then disable Mongoose autoCreate and autoIndex before registration and replace compatibility provisioning with the manifest verifier. Rehearse restricted application permissions and rollback before cutover.

On failure stop rollout and drain new processes. Confirm compatibility before restoring the previous binary and its configuration. Older releases may immediately create indexes and start workers, including under the previous development command. Never roll back by dropping indexes or resetting data. Reconcile queued work and any external effects separately. Offline tests do not establish live deployment safety.
