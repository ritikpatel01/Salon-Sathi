const { StartupError } = require("./runtime");

function localIdentity(env) {
  const id = env.SALONSATHI_LOCAL_RESOURCE_ID;
  if (env.SALONSATHI_RUNTIME !== "isolated" || !/^ss_local_[a-z0-9]{12,40}$/.test(id || "") ||
      env.SALONSATHI_DISPOSABLE_APPROVAL !== id) throw new StartupError("LOCAL_APPROVAL_REQUIRED");
  return id;
}

// Pin one literal IPv4 loopback seed. No SRV, credential, proxy, TLS file or driver discovery options.
function parseMongo(env) {
  const id = localIdentity(env);
  const match = /^mongodb:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/salonsathi_test\?replicaSet=([a-z0-9_]+)$/.exec(env.MONGO_URI);
  if (!match || match[2] !== id || +match[1] > 65535) throw new StartupError("MONGO_TARGET_FORBIDDEN");
  return { uri: env.MONGO_URI, dbName: "salonsathi_test", replicaSet: id, seedPort: Number(match[1]) };
}

async function verifyLocalMongo(db, target) {
  const hello = await db.admin().command({ hello: 1 });
  const address = "127.0.0.1:" + target.seedPort;
  if (db.databaseName !== "salonsathi_test" || hello.setName !== target.replicaSet ||
      hello.me !== address || !hello.isWritablePrimary || !hello.logicalSessionTimeoutMinutes ||
      !Array.isArray(hello.hosts) || hello.hosts.length !== 1 || hello.hosts[0] !== address ||
      hello.arbiters?.length || hello.passives?.length || hello.msg === "isdbgrid") {
    throw new StartupError("MONGO_TARGET_FORBIDDEN");
  }
}

function parseRedis(env) {
  const id = localIdentity(env);
  const match = /^redis:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(env.REDIS_URL);
  if (!match || +match[1] > 65535) throw new StartupError("REDIS_TARGET_FORBIDDEN");
  return id;
}

// Generic isolated tests keep configurable loopback seeds. The two native
// listeners are reserved even when called via workspace or migration scripts.
function boundary(name, port, env) {
  const managed = env.SALONSATHI_MANAGED === "1";
  if (!managed) {
    if ([27127, 6397].includes(port) || env.SALONSATHI_PROOF !== undefined ||
        env.SALONSATHI_MANAGED !== undefined) throw new StartupError("LOCAL_APPROVAL_REQUIRED");
    return;
  }
  if (port !== (name === "mongo" ? 27127 : 6397) ||
      !/^ss_local_[a-f0-9]{32}$/.test(env.SALONSATHI_LOCAL_RESOURCE_ID) ||
      !env.SALONSATHI_PROOF || env.SALONSATHI_PROOF !== process.env.SALONSATHI_PROOF ||
      env.SALONSATHI_LOCAL_RESOURCE_ID !== process.env.SALONSATHI_LOCAL_RESOURCE_ID ||
      process.env.SALONSATHI_MANAGED !== "1") throw new StartupError("LOCAL_APPROVAL_REQUIRED");
  const guard = require("../../scripts/local-net.cjs");
  guard.install();
  guard.attest(name);
}

function localMongo(env) {
  const result = parseMongo(env);
  boundary("mongo", result.seedPort, env);
  return result;
}

function localRedis(env) {
  const id = parseRedis(env);
  boundary("redis", Number(env.REDIS_URL.split(":").pop()), env);
  return id;
}

module.exports = { localMongo, verifyLocalMongo, localRedis, parseMongo, parseRedis };
