const mongoose = require("mongoose");
const InventoryProduct = require("../models/InventoryProduct");
const InventoryTransaction = require("../models/InventoryTransaction");
const Supplier = require("../models/Supplier");
const Salon = require("../models/Salon");
const { inventoryReportData } = require("../services/inventoryReports");
const { inventorySummaryRange } = require("../validations/inventoryValidation");
const { deliverLowStock, shouldNotifyLowStock } = require("../services/inAppNotifications");

const httpError = (status, message) => Object.assign(new Error(message), { statusCode: status });
const moneyToCents = (value) => Math.round(value * 100);
const productResponse = (product) => {
  const value = product?.toObject ? product.toObject() : { ...product };
  value.costPrice = value.costPriceCents / 100;
  value.sellingPrice = value.sellingPriceCents / 100;
  delete value.costPriceCents;
  delete value.sellingPriceCents;
  return value;
};
const isValidId = mongoose.isValidObjectId;
const pagination = (page, limit, total) => ({ page, limit, total, pages: Math.ceil(total / limit) });
const matchesMovementRequest = (prior, request) => {
  const sameDirection = prior.type !== "ADJUSTMENT"
    || ((prior.quantityAfter > prior.quantityBefore) === (request.direction === "INCREASE"));
  return String(prior.product) === request.productId
    && prior.type === request.type
    && prior.quantity === request.quantity
    && prior.reason === request.reason
    && String(prior.notes || "") === String(request.notes || "")
    && prior.reference === request.reference
    && String(prior.supplier || "") === String(request.supplier || "")
    && sameDirection;
};

const getSalonId = async (ownerId) => {
  const salon = await Salon.findOne({ owner: ownerId }).select("_id").lean();
  if (!salon) throw httpError(404, "Salon profile not found.");
  return salon._id;
};

const validateSupplier = async (supplierId, salonId, session, requireActive = true) => {
  if (!supplierId) return null;
  const query = Supplier.findOne({ _id: supplierId, salon: salonId, ...(requireActive ? { isActive: true } : {}) }).select("_id");
  if (session) query.session(session);
  const supplier = await query.lean();
  if (!supplier) throw httpError(400, "Supplier was not found in this salon or is archived.");
  return supplier._id;
};

const handleError = (res, error, fallback) => {
  if (error?.code === 11000) {
    if (error.keyPattern?.sku || error.keyValue?.sku) {
      return res.status(409).json({ success: false, message: "That SKU is already in use by another product in this salon." });
    }
    if (error.keyPattern?.idempotencyKey || error.keyValue?.idempotencyKey) {
      return res.status(409).json({ success: false, message: "This stock movement has already been recorded." });
    }
    return res.status(409).json({ success: false, message: "A product with that SKU or transaction key already exists." });
  }
  if (error?.name === "ValidationError" && error.errors) {
    return res.status(400).json({
      success: false,
      message: "Inventory data failed validation.",
      errors: Object.entries(error.errors).map(([field, issue]) => ({ field, message: issue.message })),
    });
  }
  if (error?.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
  if (error?.code === 20 || error?.codeName === "IllegalOperation" || /transaction numbers are only allowed|replica set member|does not support transactions/i.test(error?.message || "")) {
    return res.status(503).json({ success: false, message: "Inventory stock movements require MongoDB transaction support; no stock was changed." });
  }
  console.error("Inventory request failed.");
  return res.status(500).json({ success: false, message: fallback });
};

const createProduct = async (req, res) => {
  try {
    const salon = await getSalonId(req.userId);
    const supplier = await validateSupplier(req.body.supplier, salon);
    const product = await InventoryProduct.create({
      salon,
      ...req.body,
      sku: req.body.sku?.trim() ? req.body.sku.trim().toUpperCase() : null,
      costPriceCents: moneyToCents(req.body.costPrice),
      sellingPriceCents: moneyToCents(req.body.sellingPrice),
      quantityOnHand: 0,
      supplier,
    });
    return res.status(201).json({ success: true, message: "Product created. Record opening stock through a stock movement.", product: productResponse(product) });
  } catch (error) { return handleError(res, error, "Unable to create product."); }
};

const listProducts = async (req, res) => {
  try {
    const salon = await getSalonId(req.userId);
    const { search, category, status, lowStock, page, limit, sort, order } = req.query;
    const filter = { salon };
    if (status !== "all") filter.isActive = status === "archived" ? false : true;
    if (category) filter.category = category;
    if (search) filter.$or = ["name", "sku", "category", "brand"].map((field) => ({ [field]: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }));
    if (lowStock === "true") filter.$expr = { $lte: ["$quantityOnHand", "$lowStockThreshold"] };
    if (lowStock === "false") filter.$expr = { $gt: ["$quantityOnHand", "$lowStockThreshold"] };
    const [items, total] = await Promise.all([
      InventoryProduct.find(filter).sort({ [sort]: order === "desc" ? -1 : 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
      InventoryProduct.countDocuments(filter),
    ]);
    return res.json({ success: true, products: items.map(productResponse), pagination: pagination(page, limit, total) });
  } catch (error) { return handleError(res, error, "Unable to load products."); }
};

const getProduct = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError(400, "Invalid product ID.");
    const salon = await getSalonId(req.userId);
    const product = await InventoryProduct.findOne({ _id: req.params.id, salon });
    if (!product) throw httpError(404, "Product not found.");
    const transactions = await InventoryTransaction.find({ salon, product: product._id }).sort({ createdAt: -1 }).limit(20).populate("supplier", "name").lean();
    return res.json({ success: true, product: productResponse(product), transactions });
  } catch (error) { return handleError(res, error, "Unable to load product."); }
};

const updateProduct = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError(400, "Invalid product ID.");
    const salon = await getSalonId(req.userId);
    const update = { ...req.body };
    if (Object.hasOwn(update, "costPrice")) { update.costPriceCents = moneyToCents(update.costPrice); delete update.costPrice; }
    if (Object.hasOwn(update, "sellingPrice")) { update.sellingPriceCents = moneyToCents(update.sellingPrice); delete update.sellingPrice; }
    if (Object.hasOwn(update, "sku")) update.sku = update.sku?.trim() ? update.sku.trim().toUpperCase() : null;
    if (Object.hasOwn(update, "supplier")) update.supplier = await validateSupplier(update.supplier, salon);
    const product = await InventoryProduct.findOneAndUpdate({ _id: req.params.id, salon }, { $set: update }, { returnDocument: "after", runValidators: true });
    if (!product) throw httpError(404, "Product not found.");
    return res.json({ success: true, message: "Product updated.", product: productResponse(product) });
  } catch (error) { return handleError(res, error, "Unable to update product."); }
};

const archiveProduct = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError(400, "Invalid product ID.");
    const salon = await getSalonId(req.userId);
    const product = await InventoryProduct.findOneAndUpdate({ _id: req.params.id, salon, isActive: true }, { $set: { isActive: false } }, { returnDocument: "after" });
    if (!product) throw httpError(404, "Active product not found.");
    return res.json({ success: true, message: "Product archived. Its stock history has been preserved.", product: productResponse(product) });
  } catch (error) { return handleError(res, error, "Unable to archive product."); }
};

const createSupplier = async (req, res) => {
  try {
    const salon = await getSalonId(req.userId);
    const supplier = await Supplier.create({ salon, ...req.body });
    return res.status(201).json({ success: true, supplier });
  } catch (error) { return handleError(res, error, "Unable to create supplier."); }
};

const listSuppliers = async (req, res) => {
  try {
    const salon = await getSalonId(req.userId);
    const { page, limit, status, search } = req.query;
    const filter = { salon };
    if (status !== "all") filter.isActive = status !== "archived";
    if (search) filter.$or = ["name", "contactPerson", "email", "phone"].map((field) => ({ [field]: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }));
    const [suppliers, total] = await Promise.all([Supplier.find(filter).sort({ name: 1 }).skip((page - 1) * limit).limit(limit).lean(), Supplier.countDocuments(filter)]);
    return res.json({ success: true, suppliers, pagination: pagination(page, limit, total) });
  } catch (error) { return handleError(res, error, "Unable to load suppliers."); }
};

const getSupplier = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError(400, "Invalid supplier ID.");
    const salon = await getSalonId(req.userId);
    const supplier = await Supplier.findOne({ _id: req.params.id, salon }).lean();
    if (!supplier) throw httpError(404, "Supplier not found.");
    return res.json({ success: true, supplier });
  } catch (error) { return handleError(res, error, "Unable to load supplier."); }
};

const updateSupplier = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError(400, "Invalid supplier ID.");
    const salon = await getSalonId(req.userId);
    const supplier = await Supplier.findOneAndUpdate({ _id: req.params.id, salon }, { $set: req.body }, { returnDocument: "after", runValidators: true });
    if (!supplier) throw httpError(404, "Supplier not found.");
    return res.json({ success: true, supplier });
  } catch (error) { return handleError(res, error, "Unable to update supplier."); }
};

const archiveSupplier = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError(400, "Invalid supplier ID.");
    const salon = await getSalonId(req.userId);
    const supplier = await Supplier.findOneAndUpdate({ _id: req.params.id, salon, isActive: true }, { $set: { isActive: false } }, { returnDocument: "after" });
    if (!supplier) throw httpError(404, "Active supplier not found.");
    return res.json({ success: true, message: "Supplier archived; historical transaction references are retained.", supplier });
  } catch (error) { return handleError(res, error, "Unable to archive supplier."); }
};

const createStockMovement = async (req, res) => {
  let session;
  try {
    const salon = await getSalonId(req.userId);
    session = await mongoose.startSession();
    let transaction;
    let product;
    let alreadyApplied = false;
    await session.withTransaction(async () => {
      const prior = await InventoryTransaction.findOne({ salon, idempotencyKey: req.body.idempotencyKey }).session(session).lean();
      if (prior) {
        if (!matchesMovementRequest(prior, req.body)) throw httpError(409, "That idempotency key was already used for a different stock movement.");
        transaction = prior;
        product = await InventoryProduct.findOne({ _id: prior.product, salon }).session(session).lean();
        alreadyApplied = true;
        return;
      }
      const current = await InventoryProduct.findOne({ _id: req.body.productId, salon, isActive: true }).session(session);
      if (!current) throw httpError(404, "Active product not found in this salon.");
      const supplier = await validateSupplier(req.body.supplier, salon, session, true);
      const before = current.quantityOnHand;
      const increase = req.body.type === "STOCK_IN" || (req.body.type === "ADJUSTMENT" && req.body.direction === "INCREASE");
      if (!increase && before < req.body.quantity) throw httpError(409, "Insufficient stock for this movement.");
      const after = increase ? before + req.body.quantity : before - req.body.quantity;
      if (!Number.isSafeInteger(after) || after < 0) throw httpError(400, "Stock quantity is outside the supported range.");
      const updated = await InventoryProduct.findOneAndUpdate(
        { _id: current._id, salon, isActive: true, quantityOnHand: increase ? before : { $eq: before, $gte: req.body.quantity } },
        { $inc: { quantityOnHand: increase ? req.body.quantity : -req.body.quantity } },
        { returnDocument: "after", session, runValidators: true }
      );
      if (!updated) throw httpError(409, "Stock changed concurrently. Please retry with a new request key.");
      [transaction] = await InventoryTransaction.create([{
        salon,
        product: current._id,
        type: req.body.type,
        quantity: req.body.quantity,
        quantityBefore: before,
        quantityAfter: after,
        reason: req.body.reason,
        notes: req.body.notes || "",
        reference: req.body.reference || "",
        supplier,
        performedBy: req.userId,
        idempotencyKey: req.body.idempotencyKey,
      }], { session });
      product = updated;
      if (shouldNotifyLowStock(before, after, current.lowStockThreshold)) {
        const salonRecord = await Salon.findById(salon).session(session).select("owner");
        if (salonRecord?.owner) await deliverLowStock({ salon, ownerId: salonRecord.owner, product: updated, transactionId: transaction._id, actorUser: req.userId }, session);
      }
    });
    return res.status(alreadyApplied ? 200 : 201).json({ success: true, alreadyApplied, message: alreadyApplied ? "This stock movement was already recorded." : "Stock movement recorded.", product: productResponse(product), transaction });
  } catch (error) {
    if (error?.code === 11000 && req.body?.idempotencyKey) {
      try {
        const salon = await getSalonId(req.userId);
        const prior = await InventoryTransaction.findOne({ salon, idempotencyKey: req.body.idempotencyKey }).lean();
        if (prior && matchesMovementRequest(prior, req.body)) return res.status(200).json({ success: true, alreadyApplied: true, message: "This stock movement was already recorded.", transaction: prior });
        if (prior) return res.status(409).json({ success: false, message: "That idempotency key was already used for a different stock movement." });
      } catch { /* report original conflict below */ }
    }
    return handleError(res, error, "Unable to record stock movement.");
  } finally { if (session) await session.endSession(); }
};

async function withTransactionProducts(transactions, salon, selection) {
  const references = transactions.map(({ product }) => {
    if (product instanceof mongoose.Types.ObjectId) return product.toHexString();
    return typeof product === "string" && mongoose.isObjectIdOrHexString(product) ? product.toLowerCase() : null;
  });
  const productIds = [...new Set(references.filter(Boolean))];
  const products = productIds.length
    ? await InventoryProduct.find({ salon, _id: { $in: productIds } }).select(selection).lean()
    : [];
  const byId = new Map(products.map((product) => [String(product._id), product]));
  return transactions.map((transaction, index) => ({ ...transaction, product: byId.get(references[index]) ?? null }));
}

const listTransactions = async (req, res) => {
  try {
    const salon = await getSalonId(req.userId);
    const { page, limit, productId, type, from, to, search } = req.query;
    const filter = { salon };
    if (productId) {
      if (!await InventoryProduct.exists({ _id: productId, salon })) {
        return res.json({ success: true, transactions: [], pagination: pagination(page, limit, 0) });
      }
      filter.product = productId;
    }
    if (type) filter.type = type;
    if (from || to) filter.createdAt = { ...(from ? { $gte: new Date(from) } : {}), ...(to ? { $lte: new Date(to) } : {}) };
    if (search) {
      const products = await InventoryProduct.find({ salon, $or: ["name", "sku"].map((field) => ({ [field]: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } })) }).distinct("_id");
      filter.$or = [{ reason: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }, { reference: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }, { product: { $in: products } }];
    }
    const [transactions, total] = await Promise.all([
      InventoryTransaction.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("supplier", "name").populate("performedBy", "name").lean(),
      InventoryTransaction.countDocuments(filter),
    ]);
    return res.json({ success: true, transactions: await withTransactionProducts(transactions, salon, "name sku unit"), pagination: pagination(page, limit, total) });
  } catch (error) { return handleError(res, error, "Unable to load transaction history."); }
};

const getTransaction = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) throw httpError(400, "Invalid transaction ID.");
    const salon = await getSalonId(req.userId);
    const transaction = await InventoryTransaction.findOne({ _id: req.params.id, salon }).populate("supplier", "name isActive").populate("performedBy", "name").lean();
    if (!transaction) throw httpError(404, "Stock transaction not found.");
    const [withProduct] = await withTransactionProducts([transaction], salon, "name sku unit isActive");
    return res.json({ success: true, transaction: withProduct });
  } catch (error) { return handleError(res, error, "Unable to load stock transaction."); }
};

const getLowStock = async (req, res) => {
  try {
    const salon = await getSalonId(req.userId);
    const products = await InventoryProduct.find({ salon, isActive: true, $expr: { $lte: ["$quantityOnHand", "$lowStockThreshold"] } }).sort({ quantityOnHand: 1, name: 1 }).lean();
    return res.json({ success: true, products: products.map(productResponse), total: products.length, outOfStock: products.filter((item) => item.quantityOnHand === 0).length });
  } catch (error) { return handleError(res, error, "Unable to load low-stock alerts."); }
};

const getInventoryReport = async (req, res) => {
  try {
    const salon = await getSalonId(req.userId);
    const range = inventorySummaryRange(req.query);
    if (!range) throw httpError(400, "Choose a valid inventory report range of up to 90 calendar days.");
    const { snapshot, movementSummary, topMovements, omittedMovementCount } = await inventoryReportData(salon, req.query, range);
    const { quantitiesByUnit, estimatedCostValueCents, estimatedSellingValueCents } = snapshot;
    const totalUnits = quantitiesByUnit.length > 1 ? null : quantitiesByUnit.length ? quantitiesByUnit[0].quantity : 0;
    return res.json({ success: true, range: { from: range.from, to: range.to, timezone: range.timezone }, report: {
      ...snapshot, totalUnits, movementSummary, topMovements, omittedMovementCount,
      estimatedCostValue: estimatedCostValueCents === null ? null : estimatedCostValueCents / 100,
      estimatedPotentialSellingValue: estimatedSellingValueCents === null ? null : estimatedSellingValueCents / 100,
    } });
  } catch (error) { return handleError(res, error, "Unable to build inventory report."); }
};

module.exports = { createProduct, listProducts, getProduct, updateProduct, archiveProduct, createSupplier, listSuppliers, getSupplier, updateSupplier, archiveSupplier, createStockMovement, listTransactions, getTransaction, getLowStock, getInventoryReport };
