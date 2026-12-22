const { startupPolicy } = require("../src/bootstrap/startupPolicy");
const { localMongo, verifyLocalMongo } = require("../src/config/localResources");
const { manifest, plan } = require("../src/maintenance/indexManifest");

async function main(args, env) {
  const [mode, ...flags] = args;
  if (!["plan", "verify", "apply"].includes(mode)) throw new Error();
  const policy = startupPolicy(env);
  if (policy.mode !== "isolated") throw new Error();
  const target = localMongo(env);
  const recheck = () => {
    if (env.SALONSATHI_MANAGED === "1") localMongo(env);
  };
  const expected = mode === "apply" ? ["--confirm=" + target.replicaSet, "--approve-session-ttl"] : [];
  if (JSON.stringify(flags) !== JSON.stringify(expected)) throw new Error();
  const definitions = manifest(policy);
  const client = new (require("mongoose").mongo.MongoClient)(target.uri,
    { directConnection: true, serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db(target.dbName);
    await verifyLocalMongo(db, target);
    const changes = await plan(db, definitions);
    console.log(JSON.stringify({ mode, definitions, changes }));
    if (mode === "plan") return;
    if (mode === "verify" || changes.some(change => change.action === "conflict")) {
      if (changes.length) throw new Error();
      return;
    }
    const { preflightSalonOwnerIndex, applySalonOwnerIndex } = require("../src/services/salonOwnerIndexMigration");
    if (!changes.some(c => c.collection === "salons" && !c.index) &&
        !(await preflightSalonOwnerIndex(db.collection("salons"))).canApply) throw new Error();
    for (const { collection, index } of changes) {
      await verifyLocalMongo(db, target);
      recheck();
      if (!index) await db.createCollection(collection);
      else if (collection === "salons" && index.name === "owner_1") {
        await applySalonOwnerIndex(db.collection(collection));
      } else {
        const { key, ...options } = index;
        await db.collection(collection).createIndex(key,
          Object.fromEntries(Object.entries(options).filter(([, v]) => v !== null && v !== false)));
      }
    }
    if ((await plan(db, definitions)).length) throw new Error();
  } finally { await client.close(); }
}

if (require.main === module) main(process.argv.slice(2), process.env).catch(() => {
  console.error("Local index operation refused or failed. Recheck approval, topology and index plan.");
  process.exitCode = 1;
});
