const { operationalPolicy } = require("../bootstrap/startupPolicy");
const { localMongo, verifyLocalMongo } = require("./localResources");
const { StartupError, runtimeMode, isLoopbackHost } = require("./runtime");

function mongoTarget(env = process.env) {
  const mode = runtimeMode(env);
  if (mode === "inspection") throw new StartupError("POLICY_DENIED");
  const mongoose = require("mongoose");
  const uri = env.MONGO_URI;
  let options;
  try {
    // The driver constructor parses options without connecting or resolving DNS.
    options = new mongoose.mongo.MongoClient(uri).options;
  } catch {
    throw new StartupError("MONGO_CONFIGURATION_INVALID");
  }
  const expectedDatabase = mode === "isolated" ? "salonsathi_test" : "salonsathi";
  if (options.dbName !== expectedDatabase || (mode === "isolated"
    && (options.srvHost || options.proxyHost || (options.credentials && options.credentials.source !== expectedDatabase)
      || !options.hosts.length || options.hosts.some((seed) => !isLoopbackHost(seed.host))))) {
    throw new StartupError("MONGO_TARGET_FORBIDDEN");
  }
  return { uri, dbName: expectedDatabase };
}

function configureMongoose(policy) {
  const { authorize } = require("../bootstrap/startupPolicy");
  authorize(policy, "models");
  const mongoose = require("mongoose");
  if (policy.mode === "isolated") {
    mongoose.set("autoCreate", false);
    mongoose.set("autoIndex", false);
  }
  return mongoose;
}

async function connectDB(env = process.env, policy = operationalPolicy(env)) {
  operationalPolicy(env, policy);
  const local = policy.mode === "isolated";
  const target = local ? localMongo(env) : mongoTarget(env);
  const mongoose = configureMongoose(policy);
  try {
    await mongoose.connect(target.uri, {
      dbName: target.dbName,
      ...(local && { directConnection: true, serverSelectionTimeoutMS: 5000, autoCreate: false, autoIndex: false }),
    });
    if (local) await verifyLocalMongo(mongoose.connection.db, target);
    console.log("MongoDB connected.");
  } catch (error) {
    if (error instanceof StartupError) throw error;
    throw new StartupError("MONGO_STARTUP_FAILED", error);
  }
}

module.exports = { connectDB, mongoTarget, configureMongoose };
