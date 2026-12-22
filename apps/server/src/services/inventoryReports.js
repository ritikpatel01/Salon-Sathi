const { Types } = require("mongoose");
const InventoryProduct = require("../models/InventoryProduct");
const InventoryTransaction = require("../models/InventoryTransaction");
const { salonLookup } = require("./appointmentReports");
const { reportDateRange } = require("./reportDateRange");

const countWhen = (condition) => ({ $sum: { $cond: [condition, 1, 0] } });
// Stored Numbers can be BSON doubles. Convert the safe integer to a BSON long before Decimal128 arithmetic.
const decimalInteger = (field) => ({ $toDecimal: { $toLong: field } });
const decimalProduct = (price) => ({ $multiply: [decimalInteger("$quantityOnHand"), decimalInteger(price)] });
const safeInteger = (value) => {
  if (value == null) return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) ? amount : null;
};

function productFilter(salon, { productId, category }) {
  return { salon, ...(productId && { _id: new Types.ObjectId(productId) }), ...(category && { category }) };
}

async function inventorySnapshot(salon, query = {}) {
  const [result] = await InventoryProduct.aggregate([
    { $match: { ...productFilter(salon, query), isActive: true } },
    { $facet: {
      byUnit: [
        { $group: { _id: "$unit", quantity: { $sum: decimalInteger("$quantityOnHand") } } },
        { $sort: { _id: 1 } },
      ],
      totals: [{ $group: {
        _id: null, totalProducts: { $sum: 1 },
        lowStockCount: countWhen({ $lte: ["$quantityOnHand", "$lowStockThreshold"] }),
        outOfStockCount: countWhen({ $eq: ["$quantityOnHand", 0] }),
        estimatedCostValueCents: { $sum: decimalProduct("$costPriceCents") },
        estimatedSellingValueCents: { $sum: decimalProduct("$sellingPriceCents") },
      } }],
    } },
  ]);
  const totals = result?.totals[0];
  return {
    totalProducts: totals?.totalProducts ?? 0,
    lowStockCount: totals?.lowStockCount ?? 0,
    outOfStockCount: totals?.outOfStockCount ?? 0,
    estimatedCostValueCents: safeInteger(totals ? totals.estimatedCostValueCents : 0),
    estimatedSellingValueCents: safeInteger(totals ? totals.estimatedSellingValueCents : 0),
    quantitiesByUnit: (result?.byUnit ?? []).map(({ _id, quantity }) => ({ unit: _id, quantity: safeInteger(quantity) })),
  };
}

async function inventoryMovements(salon, query, range) {
  const { page, limit, productId, category } = query;
  const match = { salon, createdAt: { $gte: range.start, $lt: range.end }, ...(productId && { product: new Types.ObjectId(productId) }) };
  const resolved = { $match: { "catalogue._id": { $exists: true }, ...(category && { "catalogue.category": category }) } };
  const product = { $arrayElemAt: ["$catalogue", 0] };
  const [result] = await InventoryTransaction.aggregate([
    { $match: match },
    { $project: { product: 1, type: 1, quantity: 1, quantityBefore: 1, quantityAfter: 1, createdAt: 1 } },
    salonLookup(InventoryProduct.collection.name, "product", salon, "catalogue", { name: 1, sku: 1, category: 1 }),
    { $addFields: { catalogue: product } },
    { $facet: {
      counts: [resolved, { $group: {
        _id: "$type", count: { $sum: 1 },
        increases: countWhen({ $gt: ["$quantityAfter", "$quantityBefore"] }),
        decreases: countWhen({ $lt: ["$quantityAfter", "$quantityBefore"] }),
      } }],
      // Category is unknown whenever the product cannot be resolved within this salon.
      omitted: [{ $match: { "catalogue._id": { $exists: false } } }, { $group: { _id: null, count: { $sum: 1 } } }],
      topMovements: [
        resolved,
        { $group: { _id: "$product", movements: { $sum: 1 }, productName: { $first: "$catalogue.name" }, sku: { $first: "$catalogue.sku" } } },
        { $sort: { movements: -1, _id: 1 } }, { $limit: 10 },
        { $project: { _id: 0, productId: { $toString: "$_id" }, productName: 1, sku: 1, movements: 1 } },
      ],
      ...(limit > 0 && { rows: [
        resolved,
        { $sort: { createdAt: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit },
        { $project: {
          _id: 0, id: { $toString: "$_id" }, createdAt: 1, type: 1, quantity: 1, quantityBefore: 1, quantityAfter: 1,
          productId: { $toString: "$product" }, productName: "$catalogue.name", sku: "$catalogue.sku",
        } },
      ] }),
    } },
  ]);
  const counts = result?.counts ?? [];
  return {
    movementSummary: Object.fromEntries(counts.map(({ _id, count, increases, decreases }) => [_id, { count, increases, decreases }])),
    total: counts.reduce((total, { count }) => total + count, 0),
    omittedMovementCount: result?.omitted[0]?.count ?? 0,
    topMovements: result?.topMovements ?? [], rows: result?.rows ?? [],
  };
}

async function inventoryReportData(salonId, query, range) {
  const salon = new Types.ObjectId(salonId);
  const [snapshot, movements] = await Promise.all([inventorySnapshot(salon, query), inventoryMovements(salon, query, range)]);
  return { snapshot, ...movements };
}

async function getInventoryReport(salon, query, asOf = new Date()) {
  const range = reportDateRange(query, asOf);
  const { total, ...data } = await inventoryReportData(salon, query, range);
  return {
    success: true, range: { from: range.from, to: range.to, timezone: range.timezone }, asOf: asOf.toISOString(), data,
    pagination: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) },
  };
}

module.exports = { inventorySnapshot, inventoryReportData, getInventoryReport };
