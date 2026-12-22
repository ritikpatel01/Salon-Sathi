# Database index operations

## Salon indexes

The Salon model declares one Mongoose index: `owner_1`, with key `{ owner: 1 }` and `unique: true`. Salon schema automatic index creation is disabled so application startup cannot silently create or alter its indexes. Startup performs a read-only `listIndexes()` check for the exact index name, key order, and uniqueness; sparse, partial, or hidden variants are rejected. A missing or incorrect index stops startup before the API listener is opened.

Public booking has a second required Salon collection index, `public_booking_slug`, on `{ "publicBooking.slug": 1 }`, unique with partial filter `{ "publicBooking.slug": { $type: "string" } }`. It is not declared in `Salon.js`, so disabling Salon schema auto-indexing does not affect it. `bookingReadiness` independently checks this exact index and marks public booking storage unavailable if it is missing or wrong. Its creation remains an explicit database change controlled by the deployment operator; the owner-index migration below does not create, modify, or drop it.

## Owner index preflight and isolated rehearsal

The migration utility is never imported by server startup. It does not load `.env`; it requires an explicit runtime environment, target confirmation, and one loopback seed for the `salonsathi_test` database. The client uses a direct connection, so the driver does not discover and connect to additional replica-set members. It requires a writable single-member replica set whose reported name matches the URI and whose reported `me`/member addresses are loopback on the seed port. It rejects primary/production mode, remote or SRV MongoDB targets, multi-seed targets, multi-member topologies, and any other database name.

These checks limit accidental redirection and catch common loopback-tunnel configurations that report remote member addresses. MongoDB metadata cannot prove the physical destination if a tunnel or proxy returns the same loopback address, port, and replica-set identity as an isolated server. Do not use tunnels or proxies for migration or integration commands; use an operator-controlled isolated test instance and independently confirm its identity. The code does not claim that a loopback URI alone proves cluster identity.

The owner migration entry also requires the approved local identity, matching disposable approval and exact MongoDB URI described in [startup modes](STARTUP_MODES.md). After separate authorization, run its read-only preflight from that prepared environment.

```sh
node apps/server/scripts/migrations/createSalonOwnerUniqueIndex.js --dry-run --target salonsathi_test
```

Only after reviewing a clean preflight, an operator may rehearse the index creation against that isolated test replica set:

```sh
node apps/server/scripts/migrations/createSalonOwnerUniqueIndex.js --apply --target salonsathi_test
```

The script never removes, merges, or updates salon records. It reports duplicate owner groups and missing/null owner records and refuses apply if either exists. It also refuses to replace a same-name index with incorrect options or to create a second owner index when a conflicting owner-key index exists. It prints the database alias and findings only, never the connection URI or credentials.

## Production change procedure

The migration command intentionally rejects production targets. Production index creation requires a separately approved database change:

1. Confirm the intended production cluster, prepare and verify the backup, and document index/app rollback plans.
2. Inspect existing Salon records with a read-only duplicate scan grouped by `owner`; separately find records where `owner` is absent or null. Review record IDs and references to related salons.
3. If conflicts exist, stop. A data owner must choose any record repair. No automated merge or deletion is authorized by this procedure.
4. Schedule a maintenance window and stop all old application instances or otherwise block salon-creation writes. Old instances may have Mongoose `autoIndex` enabled.
5. Through the approved database-change process, create `{ owner: 1 }` as unique index `owner_1`. Do not rely on application startup to create it.
6. Verify `owner_1` with `listIndexes()` and rerun the duplicate/missing-owner scans.
7. Independently verify `public_booking_slug` with its exact name, key, unique option, and partial filter. If public booking is part of the release, confirm both indexes before deployment. Repair a missing/wrong slug index only through a separately approved database change.
8. Deploy the application version with Salon `autoIndex` disabled and read-only startup verification enabled. Re-enable salon creation only after startup verification succeeds.

The unique index is additive and should normally be retained during application rollback. If index creation or verification fails, keep salon creation paused, preserve the data, and resolve the reported conflict through an approved data procedure before retrying. Do not drop the index as an automatic rollback step. Production operations are not performed by the local migration utility; they require the approved production change process above.

## Test commands

`npm test` remains offline and does not run database integration tests. The explicit `npm run test:db-index --workspace=server` target discovers the integration test, but it skips unless `SALONSATHI_RUN_INDEX_INTEGRATION=1` is explicitly set. When enabled, the test independently validates isolated loopback mode and `salonsathi_test`, requires a writable replica set, uses uniquely named temporary collections, and drops only those collections during cleanup. Never enable this flag with production or staging configuration.
