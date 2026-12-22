const { createHash } = require("node:crypto");
const jwt = require("jsonwebtoken");
const RevokedSession = require("../models/RevokedSession");
const { authAudience, requestedSessionScope } = require("../config/sessionCookies");
const { jwtSigningKey } = require("../config/authSecurity");

function verifySessionToken(req, token) {
  if (!token) return null;
  const key = jwtSigningKey();
  try {
    const claims = jwt.verify(token, key, { algorithms: ["HS256"] });
    if (typeof claims.userId !== "string" || !/^[a-f0-9]{24}$/i.test(claims.userId) || !Number.isSafeInteger(claims.exp)
      || claims.aud !== authAudience() || claims.tabSession !== requestedSessionScope(req)) return null;
    return claims;
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) return null;
    throw error;
  }
}

const sessionDigest = (token) => createHash("sha256").update(token).digest("hex");

const isSessionRevoked = (token, session) => RevokedSession.findOne(
  { _id: sessionDigest(token) }, "_id", { readPreference: "primary", ...(session && { session }) }
).lean();

const revokeSession = async (token, claims) => {
  const _id = sessionDigest(token);
  try {
    await RevokedSession.updateOne(
      { _id },
      { $setOnInsert: { expiresAt: new Date(claims.exp * 1000) } },
      { upsert: true, writeConcern: { w: "majority" } }
    );
  } catch (error) {
    // A concurrent logout can insert the same digest first, but only acknowledge a durable revocation.
    if (error.code !== 11000 || !await RevokedSession.findOne(
      { _id }, "_id", { readPreference: "primary", readConcern: { level: "majority" } }
    ).lean()) throw error;
  }
};

module.exports = { verifySessionToken, isSessionRevoked, revokeSession };
