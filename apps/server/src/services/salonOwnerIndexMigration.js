const { isExpectedSalonOwnerIndex, salonOwnerIndex } = require("../config/salonIndexReadiness");

async function preflightSalonOwnerIndex(collection) {
  const [missingOwnerRecords, duplicateOwnerGroups, indexes] = await Promise.all([
    collection.find({ $or: [{ owner: { $exists: false } }, { owner: null }] }, { projection: { _id: 1 } }).toArray(),
    collection.aggregate([
      { $group: { _id: "$owner", count: { $sum: 1 }, salonIds: { $push: "$_id" } } },
      { $match: { count: { $gt: 1 } } },
    ], { allowDiskUse: true }).toArray(),
    collection.listIndexes().toArray(),
  ]);

  const namedIndex = indexes.find((index) => index.name === salonOwnerIndex.name);
  const otherOwnerIndexes = indexes.filter((index) => index.name !== salonOwnerIndex.name
    && Object.keys(index.key || {}).length === 1 && index.key.owner === 1);
  const indexStatus = namedIndex
    ? (isExpectedSalonOwnerIndex(namedIndex) ? "ready" : "invalid")
    : otherOwnerIndexes.length ? "conflict" : "missing";

  return {
    missingOwnerRecords,
    duplicateOwnerGroups,
    indexStatus,
    canApply: missingOwnerRecords.length === 0 && duplicateOwnerGroups.length === 0
      && (indexStatus === "missing" || indexStatus === "ready"),
  };
}

async function applySalonOwnerIndex(collection) {
  const preflight = await preflightSalonOwnerIndex(collection);
  if (!preflight.canApply) {
    const error = new Error("Salon owner index preflight failed; no index was created.");
    error.code = "SALON_OWNER_INDEX_PREFLIGHT_FAILED";
    throw error;
  }
  if (preflight.indexStatus === "ready") return { created: false, indexName: salonOwnerIndex.name };

  await collection.createIndex(salonOwnerIndex.key, { unique: true, name: salonOwnerIndex.name });
  const indexes = await collection.listIndexes().toArray();
  if (!indexes.some(isExpectedSalonOwnerIndex)) {
    const error = new Error("Salon owner index creation could not be verified.");
    error.code = "SALON_OWNER_INDEX_VERIFY_FAILED";
    throw error;
  }
  return { created: true, indexName: salonOwnerIndex.name };
}

module.exports = { preflightSalonOwnerIndex, applySalonOwnerIndex };
