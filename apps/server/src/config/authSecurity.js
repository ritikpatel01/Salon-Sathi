const jwt = require("jsonwebtoken");
const { StartupError } = require("./runtime");

function signingKey(env, name, code) {
  const key = env[name];
  if (typeof key !== "string" || !key.trim() || (env.NODE_ENV === "production" && Buffer.byteLength(key) < 32)) {
    throw new StartupError(code);
  }
  return key;
}

const jwtSigningKey = (env = process.env) => signingKey(env, "JWT_SECRET", "JWT_CONFIGURATION_INVALID");
const csrfSigningKey = (env = process.env) => signingKey(env, "CSRF_SECRET", "CSRF_CONFIGURATION_INVALID");

function validateAuthConfiguration(env = process.env) {
  const key = jwtSigningKey(env);
  if (key === csrfSigningKey(env)) throw new StartupError("AUTH_KEYS_REUSED");
  try {
    const probe = jwt.decode(jwt.sign({}, key, { expiresIn: env.JWT_EXPIRES_IN || "1d" }));
    if (!Number.isSafeInteger(probe?.exp) || probe.exp <= probe.iat) throw new Error();
  } catch {
    throw new StartupError("JWT_CONFIGURATION_INVALID");
  }
}

module.exports = { jwtSigningKey, csrfSigningKey, validateAuthConfiguration };
