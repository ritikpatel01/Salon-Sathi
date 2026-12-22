# SalonSathi native development on Linux

Use a trusted, single-user machine. Keep the checkout, account, and Node executable unchanged while the stack runs. The commands below describe future operations. Each action that changes state, starts or stops processes, or contacts a database needs separate authorization. No launcher manages Docker or system services.

## Daily startup

After one-time initialization and index provisioning, run these commands from the project root in separate terminals.

```sh
npm run local:server -- --local-smtp
npm run local:web
```

Use `npm run local:server` to start with SMTP disabled. The SMTP flag reads only SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS and SMTP_FROM from the private apps/server/.env file. It removes Gmail app-password display spaces. The managed network guard permits Gmail SMTP on port 465 with verified TLS and public IPv4. Add `--public-booking` to enable local public booking and the expiry worker. Either opt-in restarts a verified running API.

The launcher starts missing MongoDB and Redis processes and verifies existing ones. Web startup starts the API with default settings if absent. Each terminal supervises only the apps it started. Ctrl+C stops those apps and leaves ready database processes running. Use `npm run local:stop` to stop the whole stack. Private logs and process records live under .local/salonsathi/.

## Requirements

- Linux with readable procfs for owned processes, abstract Unix sockets for startup serialization and a local filesystem with stable device and inode numbers.
- Node from .nvmrc and installed workspace dependencies. The HTTP entry check uses the existing transitive Acorn parser. If it is absent, the check fails closed. Use the project root.
- Native /usr/bin/mongod with single-member replica sets and /usr/bin/redis-server with Redis 7+ settings including set-proc-title. Exact effective configuration and process title behavior require live validation on the installed versions.
- Offline tests also use Git and the existing system liblua5.4.so.0 to evaluate the actual marker script in an isolated in-memory harness.

| Process | IPv4 bind | Client |
| --- | --- | --- |
| MongoDB | 127.0.0.1:27127 | salonsathi_test with project replica identity |
| Redis | 127.0.0.1:6397 | database 0, project identity marker |
| API | 127.0.0.1:5000 | http://localhost:5000/api |
| Vite | 127.0.0.1:5173 | http://localhost:5173 |

Use localhost resolving to IPv4 loopback in the browser. Vite enforces the selected port. The API runs directly without nodemon. Both launchers skip primary dotenv loading. Only the explicit SMTP flag reads selected values. The web process receives no application signing keys. Vite file serving is restricted to the web workspace, shared package and workspace dependencies. Local expiry and cleanup workers are disabled. Existing public booking gates remain in effect.

## Execution boundaries

| Workflow | Entry point and authority |
| --- | --- |
| Managed local development | Root local commands use isolated mode, the dedicated addresses, a managed flag, private launch records and inherited procfs directory descriptors. A flag alone cannot authorize a connection. |
| Generic isolated integration | The backend workspace dev command requires explicit isolated configuration and matching disposable approval for a separate test fixture. Generic validators reserve both managed database ports. Configurable test targets provide no managed ownership assurance. Use only explicitly authorized test infrastructure. |
| Normal backend startup | The workspace start command uses the existing backend entry point. Primary startup can load the normal environment and perform production operations. Never use it to start this local stack. |
| Maintenance | Root local:indexes validates the command and both services before delegating. The workspace index scripts and owner migration retain their own approval requirements and use the resource boundary. Generic maintenance remains consequential on separately approved targets. Neither ordinary application startup nor readiness authorizes provisioning. |

The managed boundaries govern these application paths. They cannot prevent independent programs from connecting to local ports.

## Inspection only

- `npm run local:doctor` inspects executable paths and listener tables. Before setup it reports missing configuration. After setup it validates private paths, configuration, ownership and port conflicts, then prints the resource identity for index confirmation. It does not verify native versions or database readiness.
- `npm run local:status` validates configuration and reports owned listeners or conflicts. Neither inspection command opens a database connection. An owned listener can still be unready.

## Approved operations in order

1. **Create private local files** with `npm run local:setup`. The supervisor stages .local/salonsathi.pending, validates it and publishes .local/salonsathi without replacing any destination. The config/development.json file contains independent 48-byte random signing keys and a resource identity. config/redis.conf configures AOF storage. Files are private (0600), directories 0700. Existing keys are preserved. Setup does not launch services.
2. **Start native storage** with `npm run local:infra:start`. This opens persistent data, creates native files and logs, and makes bounded local database probes. It does not initiate the replica set or write a Redis marker. A new installation should report that initialization is required for each fresh service.
3. **Initialize storage** with `npm run local:infra:init` only after reviewing the resource identity and approving both operations. MongoDB initiation requires an uninitialized matching server. Redis uses one atomic Lua evaluation to accept a matching identity or create a missing marker only in an empty store. No flush, reset or automatic migration is performed. The two operations are independent. If one fails, inspect both states before any retry.
4. **Review indexes** with `npm run local:indexes -- plan`. This contacts both services. For creation, separately approve collections, indexes and session TTL expiration, then replace ID in `npm run local:indexes -- apply --confirm=ID --approve-session-ttl` with the doctor identity. TTL can expire session records. Check with `npm run local:indexes -- verify`. Conflicts and interrupted operations require review. No automatic rollback is attempted.
5. **Start applications** with `npm run local:dev` or `npm run local:server` followed by `npm run local:web`. This expects pre-initialized infrastructure. API startup validates indexes and loads rate-limit scripts. Application requests can write local records. Later sessions can start the apps directly.
6. **Stop verified services** with `npm run local:stop` or `node scripts/local.mjs stop`. The launcher verifies each process independently of signing configuration and sends SIGTERM in reverse order with a 30-second deadline per process.

## Ownership, readiness and limitations

The ownership.json file records the project path, device and inode of each dedicated directory and resource identity. The Node launcher leaves legacy user.salonsathi extended attributes untouched. It uses directory identities from the private manifest for storage verification. Cold start rejects unexpected links, foreign ownership and non-regular data files. Never copy in unidentified database files. Missing manifests, moves and restored directories require manual provenance review.

The supervisor compares UID, executable, exact arguments, boot ID, start ticks, launch token and socket inode. The launcher publishes private process records by atomic rename after spawn. Database clients inherit open process directory descriptors and fingerprints of records and listeners. The local-only Node guard checks the process before connecting and checks the server-owned accepted socket before the installed drivers start their protocol. It also checks new driver connections. The initializer validates effective database settings and rechecks ownership before writes. Do not invoke internal helpers directly.

### Connection coverage and residual races

The Node HTTP probe uses a literal IPv4 address and verifies the accepted socket before sending a request. The managed API uses Mongoose and node-redis. The probe and initialization helper uses the MongoDB driver and node-redis. Index operations use the MongoDB driver. The installed TCP drivers use net.createConnection and wait for connect. The managed preload guards both Node TCP factories and Socket.prototype.connect, including normalized factory arguments, direct calls and reconnects. It suppresses connect and ready callbacks for rejected peers and keeps error and close handling. The managed guard denies TLS except for approved SMTP. Literal target validation excludes SRV, SOCKS, Unix sockets and alternate URI options. The application and driver configuration do not supply previously connected sockets.

This is process-local instrumentation. It does not mediate native addons, inherited preconnected sockets, unrelated commands, browser requests or kernel traffic. A TCP handshake can reach a replacement listener before peer verification. Node core lacks pidfd signaling. For a reused process there is a residual PID reuse race between verification and SIGTERM. Process checks are snapshots and cannot exclude a malicious process with the same OS privileges. Driver or Node changes require renewed review. No live replacement test has certified this path.

### Readiness and native diagnostics

Startup distinguishes registration, owned bind, database response, initialization and HTTP readiness. Before success, the launcher pins records and listeners, rechecks all required components, then checks ownership and fingerprints again. Infra-only startup allows a fresh store. API startup requires both initialized stores. Web and combined startup also verify the API and Vite. Failure identifies the component. Rollback checks the original registration and only targets children created by that invocation. Foreground launchers monitor their own app processes after startup.

The API must return HTTP 200 with JSON Boolean true and ready status. Vite must return HTML containing a root element and both module scripts, plus parseable transformed JavaScript that imports the application and mounts it using React. The response is parsed without executing it. Success establishes HTTP entry availability only. It cannot certify browser rendering, other module imports, cookies or login. A different bundler output shape can require updating the verifier.

A readiness pass has a 30-second budget per component. Recognized transient read-only probe failures, including loading and connection resets, back off from 100 ms to one second. The helper rechecks ownership on each attempt. Configuration, proof and marker errors fail closed. Initialization and index commands are never replayed by the supervisor. Their separate helper timeouts are 45 and 120 seconds. Inspect uncertain outcomes before retrying.

Static expectations include MongoDB replica set name, port, dbPath, numeric PID, loopback bind and disabled Unix socket. Redis checks the standalone PID, config file, loopback, port, directory, protected mode, AOF, fsync, database count, process title, daemon mode, empty Unix socket and TLS port zero. Actual option names, representations, startup timing and effective values on this machine still require separately authorized live checks. A missing or mismatched field blocks launch. Review the named component and private logs instead of disabling validation.

Both database ports remain unauthenticated. Redis protected mode and restrictions on debug, module and protected configuration commands reduce exposure. OS permissions and loopback alone cannot exclude other local users. Avoid sensitive data and shared hosts. Dedicated Redis ACLs and MongoDB users plus replica-set authentication would require separately approved credential provisioning, compatible client configuration and live validation. Never reuse JWT or CSRF keys for service credentials.

## Recovery

- On a conflict, preserve the unknown process. Review the private logs, native executable paths and procfs permissions. Do not switch to a default port.
- A complete, validated pending setup with empty storage can be published by an approved setup retry. Incomplete or conflicting state is refused. Keep it intact for manual review. Do not regenerate keys against existing data.
- Missing, malformed and stale records are replaced on startup when the port is free. The launcher refuses to adopt unknown listeners. A crash between spawn and registration can leave an unrecorded process. Inspect the listener and private logs before recovery.
- If signing JSON is missing or corrupted, status may refuse. Approved stop can still use the independent storage manifest. New web and API records retain the absolute Node path and executable device and inode. Missing or replaced executables, or legacy records without a verifiable path, are skipped. An invalid Redis directory entry does not block verified MongoDB shutdown. Damage to the shared project identity or unreadable common manifest can invalidate every resource. Skips return a failure status and preserve the record for review. Check private logs locally and never share secret configuration. An interrupted write can have an uncertain outcome. Inspect before retrying.

## Offline checks

Run `node --test scripts/test-local.mjs scripts/test_phase2.cjs apps/server/tests/localNet.test.js` from the project root. These tests use temporary files and in-memory fixtures. They do not launch databases or send mail.

## Historical rollback archive

Before remediation the source archive was saved at backups/local-remediation-w0NXBvNo/source.tgz with SHA-256 45d2228c0a2bbf3f8bf16f2a0db0068ed31fbe7a92dd5a57adca08297c17c251. After separate rollback approval and verified shutdown, compare subsequent changes, restore only the affected pre-remediation files. Do not run the old supervisor against newly provisioned storage without reviewing compatibility.

For the earlier pre-tooling baseline use backups/local-source-1ZMvf8oM/source.tgz and its sibling changes inventory. The earlier archive includes package.json and apps/web/vite.config.js. Preserve private files and ignore protections when rolling back. Source rollback cannot reverse database changes.
