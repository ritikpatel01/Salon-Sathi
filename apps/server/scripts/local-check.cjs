"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { parseMongo, parseRedis, verifyLocalMongo } = require("../src/config/localResources");
const { validateAuthConfiguration } = require("../src/config/authSecurity");
const guard = require("./local-net.cjs");
const { ensure, home } = guard;
const marker = "salonsathi:disposable:identity";
const probeState = { phase: "setup", connected: false, replica: "not-checked", ownership: false };

function validateMarker(value, id) {
  ensure(value === id);
}

function target(name, env) {
  const id = env.SALONSATHI_LOCAL_RESOURCE_ID;
  ensure(/^ss_local_[a-f0-9]{32}$/.test(id));
  if (name === "redis") {
    ensure(env.REDIS_URL === "redis://127.0.0.1:6397");
    return parseRedis(env);
  }
  ensure(name === "mongo" && env.MONGO_URI ===
    "mongodb://127.0.0.1:27127/salonsathi_test?replicaSet=" + id);
  return parseMongo(env);
}

const redisSettings = {
  bind: "127.0.0.1", port: "6397", dir: path.join(home, "redis"),
  "protected-mode": "yes", appendonly: "yes", appendfsync: "always", databases: "1",
  "set-proc-title": "no", daemonize: "no", "unixsocket": "", "tls-port": "0",
};
function configuration(ok, message) {
  if (!ok) throw Object.assign(Error(message), { configuration: true });
}

function redisEffective(config, info, pid) {
  const fields = Object.fromEntries(info.split(/\r?\n/).filter(line => line.includes(":"))
    .map(line => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1)]));
  configuration(fields.process_id === String(pid) && fields.config_file === path.join(home, "config/redis.conf")
    && fields.redis_mode === "standalone", "Redis PID, mode or config file mismatch");
  for (const [key, value] of Object.entries(redisSettings)) configuration(config[key] === value, "Redis effective setting missing or mismatched: " + key);
}

async function redis(env, id, mode, pid) {
  const client = require("redis").createClient({
    url: env.REDIS_URL, socket: { reconnectStrategy: false, connectTimeout: 3000 },
  });
  client.on("error", () => {});
  try {
    await client.connect();
    ensure(await client.ping() === "PONG");
    const script = mode === "init" && fs.readFileSync(path.join(__dirname, "marker.lua"), "utf8");
    const config = await client.configGet(Object.keys(redisSettings));
    redisEffective(config, await client.info("server"), pid);
    ensure(guard.attest("redis") === pid);
    if (script) {
      ensure(await client.eval(script, { keys: [marker], arguments: [id] }) === 1);
    }
    const value = await client.get(marker);
    if (mode === "probe" && value === null && await client.dbSize() === 0) return false;
    validateMarker(value, id);
    return true;
  } finally {
    if (client.isOpen) client.destroy();
  }
}

function mongoEffective(parsed, actualPid, pid, id) {
  const bind = parsed.net?.bindIp;
  const replica = parsed.replication?.replSetName ?? parsed.replication?.replSet;
  configuration(actualPid === pid && replica === id && parsed.storage?.dbPath === path.join(home, "mongo")
    && parsed.net?.port === 27127 && !parsed.net.bindIpAll && parsed.net.unixDomainSocket?.enabled === false
    && (bind === "127.0.0.1" || (Array.isArray(bind) && bind.length === 1 && bind[0] === "127.0.0.1")),
    "MongoDB effective PID, dbPath, replica set, port, bind or Unix socket mismatch");
}

async function mongo(resource, mode, pid, MongoClient = require("mongoose").mongo.MongoClient) {
  probeState.phase = "connecting";
  const address = "127.0.0.1:27127";
  const client = new MongoClient("mongodb://" + address, {
    directConnection: true, serverSelectionTimeoutMS: 5000, retryWrites: false,
    retryReads: false, maxPoolSize: 1,
  });
  try {
    await client.connect();
    probeState.connected = true;
    probeState.phase = "replica-status";
    const db = client.db(resource.dbName);
    const admin = db.admin();
    let fresh = false;
    try { await admin.command({ replSetGetStatus: 1 }); }
    catch (error) {
      if (error.code !== 94) throw error;
      fresh = true;
    }
    probeState.replica = fresh ? "uninitialized" : "initialized";
    probeState.phase = "effective-configuration";
    const status = await admin.command({ serverStatus: 1 });
    const opts = await admin.command({ getCmdLineOpts: 1 });
    mongoEffective(opts.parsed, status.pid, pid, resource.replicaSet);
    probeState.phase = "ownership-attestation";
    ensure(guard.attest("mongo") === pid);
    probeState.ownership = true;
    if (fresh) {
      if (mode === "probe") return false;
      ensure(mode === "init");
      await admin.command({ replSetInitiate: {
        _id: resource.replicaSet, members: [{ _id: 0, host: address }],
      } });
    }
    for (let attempt = 0; ; attempt++) {
      probeState.phase = "local-database-verification";
      try {
        await verifyLocalMongo(db, resource);
        return true;
      } catch (error) {
        if (mode === "verify" || attempt >= 40) throw error;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
  } finally { await client.close(); }
}

async function check(mode, env) {
  if (mode === "validate") {
    validateAuthConfiguration(env);
    return true;
  }
  const match = /^(mongo|redis)(?:-(init|probe))?$/.exec(mode);
  ensure(match);
  const [, name, action = "verify"] = match;
  const resource = target(name, env);
  ensure(env.SALONSATHI_MANAGED === "1" && process.env.SALONSATHI_MANAGED === "1" &&
    env.SALONSATHI_LOCAL_RESOURCE_ID === process.env.SALONSATHI_LOCAL_RESOURCE_ID);
  probeState.phase = "initial-ownership-attestation";
  const pid = guard.attest(name);
  probeState.ownership = true;
  guard.install();
  const ready = name === "mongo" ? await mongo(resource, action, pid) : await redis(env, resource, action, pid);
  ensure(guard.attest(name) === pid);
  return ready;
}
function failureCode(mode, error) {
  if (error.configuration) return 5;
  // Only a read-only probe may be replayed. An uncertain initialization
  // outcome (including a timeout) always needs operator review.
  if (/^(mongo|redis)-probe$/.test(mode) &&
      (["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", 11600, 11602, 13436].includes(error.code) ||
       /^LOADING /.test(error.message || "") || error.name === "MongoNetworkTimeoutError")) return 4;
  return 1;
}

if (require.main === module) check(process.argv[2], process.env).then(ready => {
  if (!ready) process.exitCode = 3;
}).catch(error => {
  process.exitCode = failureCode(process.argv[2], error);
  if (process.exitCode === 5) console.error(error.message);
  else if (process.argv[2] === "mongo-probe") {
    const code = typeof error.code === "string" || Number.isInteger(error.code) ? error.code : "none";
    const frame = /^\s+at (?:async )?(.+?)(?: \(([^\n]+)\))?$/m.exec(error.stack || "");
    const location = frame?.[2] || frame?.[1] || "unknown";
    console.error(`mongo-probe diagnostic category=helper-error phase=${probeState.phase} errorName=${/^[A-Za-z0-9_-]{1,64}$/.test(error.name || "") ? error.name : "unknown"} errorCode=${code} location=${/^[A-Za-z0-9_./:-]{1,160}$/.test(location) ? location : "redacted"} connected=${probeState.connected} replica=${probeState.replica} ownership=${probeState.ownership}`);
  }
});
module.exports = { check, target, validateMarker, redisEffective, mongoEffective, mongo, redisSettings, failureCode };
