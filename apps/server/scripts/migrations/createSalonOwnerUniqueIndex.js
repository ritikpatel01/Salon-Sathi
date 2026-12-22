const mongoose = require("mongoose");
const { mongoTarget } = require("../../src/config/db");
const { isLoopbackHost, runtimeMode } = require("../../src/config/runtime");
const { preflightSalonOwnerIndex, applySalonOwnerIndex } = require("../../src/services/salonOwnerIndexMigration");

function parseArguments(argv) {
  let mode;
  let targetName;
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === "--dry-run" || argument === "--apply") {
      if (mode) throw new Error("Choose one migration mode.");
      mode = argument === "--apply" ? "apply" : "dry-run";
    } else if (argument === "--target") {
      if (targetName || !argv[index + 1] || argv[index + 1].startsWith("--")) throw new Error("Specify one migration target.");
      targetName = argv[++index];
    } else {
      throw new Error("Unknown migration argument.");
    }
  }
  if (!mode || !targetName) {
    throw new Error("Usage: node createSalonOwnerUniqueIndex.js (--dry-run|--apply) --target salonsathi_test");
  }
  return { mode, targetName };
}

function validateTarget(env, targetName) {
  if (runtimeMode(env) !== "isolated") throw new Error("Index migration is restricted to isolated runtime targets.");
  const target = mongoTarget(env);
  if (target.dbName !== "salonsathi_test" || targetName !== target.dbName) {
    throw new Error("Index migration target confirmation does not match the isolated test database.");
  }
  let options;
  try {
    options = new mongoose.mongo.MongoClient(target.uri).options;
  } catch {
    throw new Error("Index migration target is invalid.");
  }
  const seed = options.hosts?.length === 1 ? options.hosts[0] : null;
  if (!seed || !isLoopbackHost(seed.host) || !Number.isInteger(seed.port) || seed.port < 1 || seed.port > 65535
    || options.srvHost || options.proxyHost || options.loadBalanced || typeof options.replicaSet !== "string" || !options.replicaSet.trim()) {
    throw new Error("Index migration requires one explicitly configured loopback replica-set seed.");
  }
  return { ...target, seedHost: seed.host.toLowerCase(), seedPort: seed.port, replicaSet: options.replicaSet };
}

function parseMemberAddress(address) {
  if (typeof address !== "string" || !address || /[\/@?#]/.test(address)) return null;
  try {
    const options = new mongoose.mongo.MongoClient(`mongodb://${address}/salonsathi_test`, { directConnection: true }).options;
    if (options.hosts.length !== 1) return null;
    const [member] = options.hosts;
    return { host: member.host.toLowerCase(), port: member.port };
  } catch {
    return null;
  }
}

async function assertReplicaSet(db, target) {
  const hello = await db.admin().command({ hello: 1 });
  const members = hello.hosts;
  const me = parseMemberAddress(hello.me);
  const advertised = Array.isArray(members) && members.length === 1 ? parseMemberAddress(members[0]) : null;
  if (!target || !hello.setName || hello.setName !== target.replicaSet
    || !hello.isWritablePrimary || !hello.logicalSessionTimeoutMinutes
    || !me || !advertised || !isLoopbackHost(me.host) || !isLoopbackHost(advertised.host)
    || me.port !== target.seedPort || advertised.port !== target.seedPort
    || (hello.passives?.length || 0) > 0 || (hello.arbiters?.length || 0) > 0) {
    throw new Error("Index migration requires a writable isolated replica set.");
  }
  return true;
}

function isolatedClientOptions(target) {
  if (!target?.seedHost || !target?.replicaSet) throw new Error("An approved isolated target is required.");
  const clientOptions = { serverSelectionTimeoutMS: 5000, directConnection: true };
  const parsed = new mongoose.mongo.MongoClient(target.uri, clientOptions).options;
  if (parsed.directConnection !== true || parsed.hosts.length !== 1
    || !isLoopbackHost(parsed.hosts[0].host) || parsed.hosts[0].port !== target.seedPort
    || parsed.replicaSet !== target.replicaSet || parsed.srvHost || parsed.proxyHost || parsed.loadBalanced) {
    throw new Error("Direct isolated MongoDB target validation failed.");
  }
  return clientOptions;
}

async function runMigration(argv = process.argv.slice(2), env = process.env) {
  const options = parseArguments(argv);
  const { localMongo, verifyLocalMongo } = require("../../src/config/localResources");
  const approved = localMongo(env);
  const target = validateTarget(env, options.targetName);
  const client = new mongoose.mongo.MongoClient(target.uri, isolatedClientOptions(target));
  try {
    await client.connect();
    const db = client.db(target.dbName);
    await verifyLocalMongo(db, approved);
    await assertReplicaSet(db, target);
    const collectionExists = await db.listCollections({ name: "salons" }, { nameOnly: true }).hasNext();
    if (!collectionExists && options.mode === "dry-run") {
      const report = {
        mode: options.mode,
        target: target.dbName,
        collectionExists: false,
        missingOwnerRecords: [],
        duplicateOwnerGroups: [],
        indexStatus: "missing",
        canApply: true,
      };
      console.log(JSON.stringify(report));
      return true;
    }
    if (!collectionExists) await db.createCollection("salons");
    const collection = db.collection("salons");
    if (options.mode === "dry-run") {
      const report = await preflightSalonOwnerIndex(collection);
      console.log(JSON.stringify({ mode: options.mode, target: target.dbName, ...report }));
      return report.canApply;
    }

    const result = await applySalonOwnerIndex(collection);
    console.log(JSON.stringify({ mode: options.mode, target: target.dbName, ...result }));
    return true;
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  runMigration().then((success) => {
    if (!success) process.exitCode = 2;
  }).catch(() => {
    console.error("Salon owner index migration failed. No connection details were logged.");
    process.exitCode = 1;
  });
}

module.exports = { parseArguments, validateTarget, assertReplicaSet, isolatedClientOptions, runMigration };
