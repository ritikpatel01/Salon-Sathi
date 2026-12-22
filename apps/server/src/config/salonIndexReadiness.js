const { isDeepStrictEqual } = require("node:util");
const mongoose = require("mongoose");
const { StartupError } = require("./runtime");

const salonOwnerIndex = Object.freeze({
  name: "owner_1",
  key: Object.freeze({ owner: 1 }),
  unique: true,
});

function isExpectedSalonOwnerIndex(index) {
  return Boolean(index
    && index.name === salonOwnerIndex.name
    && isDeepStrictEqual(Object.entries(index.key || {}), Object.entries(salonOwnerIndex.key))
    && index.unique === true
    && index.sparse !== true
    && index.partialFilterExpression === undefined
    && index.collation === undefined
    && index.expireAfterSeconds === undefined
    && index.hidden !== true);
}

async function verifySalonOwnerIndex(connection = mongoose.connection, collectionName = "salons") {
  try {
    const indexes = await connection.db.collection(collectionName).listIndexes().toArray();
    if (!indexes.some(isExpectedSalonOwnerIndex)) {
      throw new StartupError("SALON_OWNER_INDEX_INVALID");
    }
    return true;
  } catch (error) {
    if (error instanceof StartupError) throw error;
    // Do not expose database addresses, credentials, or driver diagnostics.
    throw new StartupError("SALON_OWNER_INDEX_INVALID");
  }
}

module.exports = { salonOwnerIndex, isExpectedSalonOwnerIndex, verifySalonOwnerIndex };
