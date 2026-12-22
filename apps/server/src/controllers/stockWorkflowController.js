const mongoose = require("mongoose");
const Salon = require("../models/Salon");
const Staff = require("../models/Staff");
const User = require("../models/User");
const InventoryProduct = require("../models/InventoryProduct");
const InventoryTransaction = require("../models/InventoryTransaction");
const Supplier = require("../models/Supplier");
const StockRequest = require("../models/StockRequest");
const StockReport = require("../models/StockReport");
const InventoryNotification = require("../models/InventoryNotification");
const InventoryWorkflowEvent = require("../models/InventoryWorkflowEvent");
const { publishSalonEvent } = require("../services/eventBus");
const { deliver } = require("../services/inAppNotifications");
const { denyStaffAccess } = require("../services/staffIdentity");
const { requestAuthToken } = require("../config/sessionCookies");
const { isSessionRevoked } = require("../services/sessionRevocation");
const { sessionGeneration, sessionGenerationFilter } = require("../services/sessionGeneration");

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const validId = mongoose.isValidObjectId;
const pagination = (page, limit, total) => ({ page, limit, total, pages: Math.ceil(total / limit) });
const idString = (value) => String(value?._id || value || "");
const isTransactionUnsupported = (error) => error?.code === 20 || error?.codeName === "IllegalOperation" || /transaction numbers are only allowed|replica set member|does not support transactions/i.test(error?.message || "");
const respondError = (res, error, fallback) => {
  if (error.staffAccessIssue) return denyStaffAccess(res, error.staffAccessIssue);
  if (error?.code === 11000) return res.status(409).json({ success: false, message: "This action was already recorded or its key was already used." });
  if (error?.name === "ValidationError") return res.status(400).json({
    success: false,
    message: "Inventory workflow data failed validation.",
    errors: Object.values(error.errors || {}).map(({ path, message }) => ({ field: path, message })),
  });
  if (error?.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
  if (isTransactionUnsupported(error)) return res.status(503).json({ success: false, message: "This operation requires MongoDB transaction support; no changes were applied." });
  console.error(fallback);
  return res.status(500).json({ success: false, message: fallback });
};

const salonForOwner = async (ownerId, session) => {
  let query = Salon.findOne({ owner: ownerId }).select("_id owner");
  if (session) query = query.session(session);
  const salon = await query.lean();
  if (!salon) throw fail(404, "Salon profile not found.");
  return salon;
};
const salonForStaff = (req) => {
  if (!req.staffProfile?._id || !req.staffProfile?.salon) {
    throw Object.assign(fail(403, "Staff access is unavailable."), { staffAccessIssue: "STAFF_CONTEXT_MISSING" });
  }
  return { _id: req.staffProfile.salon, staffId: req.staffProfile._id };
};

async function requireCurrentStaff(req, salon, staffId, session, issue, { requireInventory = true } = {}) {
  const denied = () => Object.assign(fail(403, "Staff access is unavailable."), { staffAccessIssue: issue });
  const token = requestAuthToken(req);
  if (req.authUser?.role !== "staff" || !token) throw denied();

  // Make credential replacement and account transitions conflict with this transaction.
  const generation = sessionGeneration(req.authUser.sessionVersion);
  const account = await User.updateOne(
    {
      _id: req.userId, role: "staff", sessionVersion: sessionGenerationFilter(generation),
      $or: [{ isActive: true }, { isActive: { $exists: false } }],
    },
    { $inc: { __v: 1 } },
    { session, timestamps: false }
  );
  if (account.matchedCount !== 1 || await isSessionRevoked(token, session)) throw denied();

  // Also serialize against changes to the linked profile, including its salon and status.
  const staff = await Staff.findOneAndUpdate(
    {
      _id: staffId, salon, user: req.userId, status: "active", email: req.staffProfile.email,
      ...(requireInventory && { "permissions.inventoryManagement": true }),
    },
    { $inc: { __v: 1 } },
    { session, timestamps: false, projection: { "permissions.inventoryManagement": 1 } }
  );
  if (!staff) throw denied();
  return staff;
}
const safeProduct = (product) => {
  if (!product) return null;
  const p = product.toObject ? product.toObject() : product;
  return { _id: p._id, name: p.name, sku: p.sku || "", category: p.category, brand: p.brand || "", unit: p.unit, quantityOnHand: p.quantityOnHand, lowStockThreshold: p.lowStockThreshold, isActive: p.isActive, stockStatus: p.quantityOnHand === 0 ? "OUT_OF_STOCK" : p.quantityOnHand <= p.lowStockThreshold ? "LOW_STOCK" : "IN_STOCK" };
};
const notify = async ({ salon, recipientUser, actorUser, type, entityType, entity, title, message, dedupeKey }, session) => {
  if (!recipientUser) return;
  await deliver({ salon, recipients: [recipientUser], actorUser, category: "inventory", type, entityType, entity, title, message, dedupeKey }, session);
};
const audit = async ({ salon, entityType, entity, action, actorUser, actorStaff = null, fromStatus = null, toStatus, quantity = null, note = "", inventoryTransaction = null, eventKey }, session) => {
  await InventoryWorkflowEvent.create([{ salon, entityType, entity, action, actorUser, actorStaff, fromStatus, toStatus, quantity, note, inventoryTransaction, eventKey }], { session });
};
const populateRequest = (query, salon) => query
  .populate({ path: "product", match: { salon }, select: "name sku category brand unit quantityOnHand lowStockThreshold isActive" })
  .populate({ path: "staff", match: { salon }, select: "name email position status user" })
  .populate("decidedBy", "name");
const populateReport = (query, salon) => query
  .populate({ path: "product", match: { salon }, select: "name sku category brand unit quantityOnHand lowStockThreshold isActive" })
  .populate({ path: "staff", match: { salon }, select: "name email position status user" })
  .populate("resolvedBy", "name");
const matchesRequest = (prior, body) => idString(prior.product) === body.productId && prior.requestedQuantity === body.quantity && prior.reason === body.reason;
const matchesReport = (prior, body) => idString(prior.product) === body.productId && String(prior.note || "") === String(body.note || "");
const matchesReceipt = (prior, requestId, body) => String(prior.stockRequest || "") === requestId.toLowerCase()
  && prior.type === "STOCK_IN" && prior.quantity === body.quantity
  && prior.reason === body.reason && String(prior.notes || "") === String(body.notes || "")
  && String(prior.reference || "") === String(body.reference || "")
  && String(prior.supplier || "") === String(body.supplier || "");

async function createStaffStockRequest(req, res) {
  let session;
  try {
    const { _id: salon, staffId } = salonForStaff(req);
    const body = req.body;
    const existing = await StockRequest.findOne({ salon, staff: staffId, idempotencyKey: body.idempotencyKey }).lean();
    if (existing) {
      if (!matchesRequest(existing, body)) throw fail(409, "This request key was already used for a different stock request.");
      return res.json({ success: true, alreadyApplied: true, request: existing });
    }
    session = await mongoose.startSession();
    let created;
    await session.withTransaction(async () => {
      const product = await InventoryProduct.findOne({ _id: body.productId, salon, isActive: true }).session(session).select("_id name");
      if (!product) throw fail(404, "Active product not found in this salon.");
      await requireCurrentStaff(req, salon, staffId, session, "STAFF_REQUEST_LINK_CHANGED");
      [created] = await StockRequest.create([{ salon, staff: staffId, product: product._id, requestedQuantity: body.quantity, reason: body.reason, idempotencyKey: body.idempotencyKey }], { session });
      await audit({ salon, entityType: "StockRequest", entity: created._id, action: "SUBMITTED", actorUser: req.userId, actorStaff: staffId, toStatus: "PENDING", quantity: body.quantity, note: body.reason, eventKey: `request:${body.idempotencyKey}` }, session);
      const salonRecord = await Salon.findById(salon).session(session).select("owner");
      if (!salonRecord?.owner) throw fail(409, "The linked salon has no owner to receive this request.");
      const owner = await User.findById(salonRecord.owner).session(session).select("_id");
      if (!owner) throw fail(409, "The linked salon has no owner to receive this request.");
      await notify({ salon, recipientUser: owner._id, actorUser: req.userId, type: "STOCK_REQUEST", entityType: "StockRequest", entity: created._id, title: "New stock request", message: `A staff member requested ${body.quantity} units of ${product.name}.`, dedupeKey: `request:${created._id}:submitted` }, session);
    });
    void publishSalonEvent(salon, { type: "INVENTORY_ALERT", payload: { entityType: "StockRequest", entityId: String(created._id), status: created.status } });
    return res.status(201).json({ success: true, message: "Stock request submitted.", request: created });
  } catch (error) {
    if (error?.code === 11000) {
      const { _id: salon, staffId } = salonForStaff(req);
      const prior = await StockRequest.findOne({ salon, staff: staffId, idempotencyKey: req.body.idempotencyKey }).lean();
      if (prior && matchesRequest(prior, req.body)) return res.json({ success: true, alreadyApplied: true, request: prior });
    }
    return respondError(res, error, "Unable to submit the stock request.");
  } finally { if (session) await session.endSession(); }
}

async function listStaffProducts(req, res) {
  try {
    const { _id: salon } = salonForStaff(req);
    const { search = "", category, page, limit } = req.query;
    const filter = { salon, isActive: true };
    if (category) filter.category = category;
    if (search) filter.$or = ["name", "sku", "category", "brand"].map((field) => ({ [field]: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }));
    const [items, total, categories] = await Promise.all([
      InventoryProduct.find(filter).select("name sku category brand unit quantityOnHand lowStockThreshold isActive").sort({ name: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean(),
      InventoryProduct.countDocuments(filter),
      InventoryProduct.distinct("category", { salon, isActive: true }),
    ]);
    return res.json({ success: true, products: items.map(safeProduct), categories: categories.sort(), pagination: pagination(page, limit, total) });
  } catch (error) { return respondError(res, error, "Unable to load available products."); }
}

async function listStaffRequests(req, res) {
  try {
    const { _id: salon, staffId } = salonForStaff(req);
    const { status, productId, page, limit } = req.query;
    const filter = { salon, staff: staffId };
    if (status) filter.status = status;
    if (productId) filter.product = productId;
    const [items, total] = await Promise.all([
      populateRequest(StockRequest.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit), salon).lean(),
      StockRequest.countDocuments(filter),
    ]);
    return res.json({ success: true, requests: items.map((item) => ({ ...item, product: safeProduct(item.product) })), pagination: pagination(page, limit, total) });
  } catch (error) { return respondError(res, error, "Unable to load your stock requests."); }
}

async function getStaffRequest(req, res) {
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid request ID.");
    const { _id: salon, staffId } = salonForStaff(req);
    const request = await populateRequest(StockRequest.findOne({ _id: req.params.id, salon, staff: staffId }), salon).lean();
    if (!request) throw fail(404, "Stock request not found.");
    const events = await InventoryWorkflowEvent.find({ salon, entityType: "StockRequest", entity: request._id }).sort({ createdAt: 1 }).populate("actorUser", "name").lean();
    return res.json({ success: true, request: { ...request, product: safeProduct(request.product) }, events });
  } catch (error) { return respondError(res, error, "Unable to load the stock request."); }
}

async function cancelStaffRequest(req, res) {
  let session;
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid request ID.");
    const { _id: salon, staffId } = salonForStaff(req);
    session = await mongoose.startSession();
    let updated;
    await session.withTransaction(async () => {
      await requireCurrentStaff(req, salon, staffId, session, "STAFF_CANCELLATION_LINK_CHANGED");
      const current = await StockRequest.findOne({ _id: req.params.id, salon, staff: staffId }).session(session);
      if (!current) throw fail(404, "Stock request not found.");
      if (current.status !== "PENDING") throw fail(409, "Only pending requests can be cancelled by staff.");
      updated = await StockRequest.findOneAndUpdate({ _id: current._id, salon, staff: staffId, status: "PENDING", revision: current.revision }, { $set: { status: "CANCELLED", cancelledBy: req.userId, cancelledAt: new Date(), decisionNote: req.body.note || "" }, $inc: { revision: 1 } }, { returnDocument: "after", session, runValidators: true });
      if (!updated) throw fail(409, "The request changed. Refresh and try again.");
      await audit({ salon, entityType: "StockRequest", entity: current._id, action: "CANCELLED_BY_STAFF", actorUser: req.userId, actorStaff: staffId, fromStatus: "PENDING", toStatus: "CANCELLED", note: req.body.note, eventKey: `request:${current._id}:cancelled:${updated.revision}` }, session);
      const ownerId = (await Salon.findById(salon).session(session).select("owner")).owner;
      await notify({ salon, recipientUser: ownerId, actorUser: req.userId, type: "STOCK_REQUEST", entityType: "StockRequest", entity: current._id, title: "Stock request cancelled", message: "A pending stock request was cancelled.", dedupeKey: `request:${current._id}:cancelled:${updated.revision}` }, session);
    });
    return res.json({ success: true, request: updated });
  } catch (error) { return respondError(res, error, "Unable to cancel the stock request."); }
  finally { if (session) await session.endSession(); }
}

async function createStaffStockReport(req, res) {
  let session;
  try {
    const { _id: salon, staffId } = salonForStaff(req);
    const body = req.body;
    const existing = await StockReport.findOne({ salon, staff: staffId, idempotencyKey: body.idempotencyKey }).lean();
    if (existing) {
      if (!matchesReport(existing, body)) throw fail(409, "This report key was already used for a different report.");
      return res.json({ success: true, alreadyApplied: true, report: existing });
    }
    session = await mongoose.startSession();
    let created;
    await session.withTransaction(async () => {
      await requireCurrentStaff(req, salon, staffId, session, "STAFF_REPORT_LINK_CHANGED");
      const product = await InventoryProduct.findOne({ _id: body.productId, salon, isActive: true }).session(session).select("_id quantityOnHand lowStockThreshold");
      if (!product) throw fail(404, "Active product not found in this salon.");
      if (product.quantityOnHand > product.lowStockThreshold) throw fail(409, "This product is currently above its low-stock threshold.");
      const reportType = product.quantityOnHand === 0 ? "OUT_OF_STOCK" : "LOW_STOCK";
      [created] = await StockReport.create([{ salon, staff: staffId, product: product._id, reportType, observedQuantity: product.quantityOnHand, thresholdAtReport: product.lowStockThreshold, reportedAt: new Date(), note: body.note || "", idempotencyKey: body.idempotencyKey }], { session });
      await audit({ salon, entityType: "StockReport", entity: created._id, action: "REPORTED", actorUser: req.userId, actorStaff: staffId, toStatus: "OPEN", quantity: product.quantityOnHand, note: body.note, eventKey: `report:${body.idempotencyKey}` }, session);
      const ownerId = (await Salon.findById(salon).session(session).select("owner")).owner;
      await notify({ salon, recipientUser: ownerId, actorUser: req.userId, type: "STOCK_REPORT", entityType: "StockReport", entity: created._id, title: reportType === "OUT_OF_STOCK" ? "Out-of-stock report" : "Low-stock report", message: `A staff member reported ${reportType === "OUT_OF_STOCK" ? "an out-of-stock" : "a low-stock"} item.`, dedupeKey: `report:${created._id}:reported` }, session);
    });
    void publishSalonEvent(salon, { type: "INVENTORY_ALERT", payload: { entityType: "StockReport", entityId: String(created._id), status: created.status } });
    return res.status(201).json({ success: true, message: "Stock report submitted.", report: created });
  } catch (error) {
    if (error?.code === 11000) {
      const { _id: salon, staffId } = salonForStaff(req);
      const prior = await StockReport.findOne({ salon, staff: staffId, idempotencyKey: req.body.idempotencyKey }).lean();
      if (prior && matchesReport(prior, req.body)) return res.json({ success: true, alreadyApplied: true, report: prior });
    }
    return respondError(res, error, "Unable to submit the stock report.");
  } finally { if (session) await session.endSession(); }
}

async function listStaffReports(req, res) {
  try {
    const { _id: salon, staffId } = salonForStaff(req);
    const { status, productId, reportType, page, limit } = req.query;
    const filter = { salon, staff: staffId };
    if (status) filter.status = status;
    if (productId) filter.product = productId;
    if (reportType) filter.reportType = reportType;
    const [items, total] = await Promise.all([
      populateReport(StockReport.find(filter).sort({ reportedAt: -1 }).skip((page - 1) * limit).limit(limit), salon).lean(),
      StockReport.countDocuments(filter),
    ]);
    return res.json({ success: true, reports: items.map((item) => ({ ...item, product: safeProduct(item.product) })), pagination: pagination(page, limit, total) });
  } catch (error) { return respondError(res, error, "Unable to load your stock reports."); }
}

async function getStaffReport(req, res) {
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid report ID.");
    const { _id: salon, staffId } = salonForStaff(req);
    const report = await populateReport(StockReport.findOne({ _id: req.params.id, salon, staff: staffId }), salon).lean();
    if (!report) throw fail(404, "Stock report not found.");
    const events = await InventoryWorkflowEvent.find({ salon, entityType: "StockReport", entity: report._id }).sort({ createdAt: 1 }).populate("actorUser", "name").lean();
    return res.json({ success: true, report: { ...report, product: safeProduct(report.product) }, events });
  } catch (error) { return respondError(res, error, "Unable to load the stock report."); }
}

async function ownerRequestList(req, res) {
  try {
    const salon = await salonForOwner(req.userId);
    const { status, productId, page, limit } = req.query;
    const filter = { salon: salon._id };
    if (status) filter.status = status;
    if (productId) filter.product = productId;
    const [items, total] = await Promise.all([
      populateRequest(StockRequest.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit), salon._id).lean(),
      StockRequest.countDocuments(filter),
    ]);
    return res.json({ success: true, requests: items.map((item) => ({ ...item, product: safeProduct(item.product) })), pagination: pagination(page, limit, total) });
  } catch (error) { return respondError(res, error, "Unable to load stock requests."); }
}

async function ownerRequestDetail(req, res) {
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid request ID.");
    const salon = await salonForOwner(req.userId);
    const request = await populateRequest(StockRequest.findOne({ _id: req.params.id, salon: salon._id }), salon._id).lean();
    if (!request) throw fail(404, "Stock request not found.");
    const [events, receipts] = await Promise.all([
      InventoryWorkflowEvent.find({ salon: salon._id, entityType: "StockRequest", entity: request._id }).sort({ createdAt: 1 }).populate("actorUser", "name").lean(),
      InventoryTransaction.find({ salon: salon._id, stockRequest: request._id }).sort({ createdAt: 1 }).lean(),
    ]);
    return res.json({ success: true, request: { ...request, product: safeProduct(request.product) }, events, receipts });
  } catch (error) { return respondError(res, error, "Unable to load the stock request."); }
}

async function decideStockRequest(req, res) {
  let session;
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid request ID.");
    const salon = await salonForOwner(req.userId);
    session = await mongoose.startSession();
    let updated;
    await session.withTransaction(async () => {
      const current = await StockRequest.findOne({ _id: req.params.id, salon: salon._id }).session(session);
      if (!current) throw fail(404, "Stock request not found.");
      if (current.status !== "PENDING" || current.revision !== req.body.revision) throw fail(409, "The request has changed or is no longer pending. Refresh and try again.");
      if (req.body.decision === "APPROVE") {
        const product = await InventoryProduct.findOne({ _id: current.product, salon: salon._id, isActive: true }).session(session).select("_id");
        if (!product) throw fail(409, "Archived products cannot be approved for new stock receipts.");
        if (req.body.approvedQuantity > current.requestedQuantity) throw fail(400, "Approved quantity cannot exceed the requested quantity.");
      }
      const status = req.body.decision === "APPROVE" ? (req.body.approvedQuantity < current.requestedQuantity ? "PARTIALLY_APPROVED" : "APPROVED") : "REJECTED";
      updated = await StockRequest.findOneAndUpdate({ _id: current._id, salon: salon._id, status: "PENDING", revision: req.body.revision }, { $set: { status, approvedQuantity: status !== "REJECTED" ? req.body.approvedQuantity : 0, decisionNote: req.body.note || "", decidedBy: req.userId, decidedAt: new Date() }, $inc: { revision: 1 } }, { returnDocument: "after", session, runValidators: true });
      if (!updated) throw fail(409, "The request changed. Refresh and try again.");
      await audit({ salon: salon._id, entityType: "StockRequest", entity: current._id, action: status, actorUser: req.userId, fromStatus: "PENDING", toStatus: status, quantity: updated.approvedQuantity, note: req.body.note, eventKey: `request:${current._id}:decision:${updated.revision}` }, session);
      const staff = await Staff.findOne({ _id: current.staff, salon: salon._id }).session(session).select("user");
      const title = status === "REJECTED" ? "Stock request rejected" : status === "PARTIALLY_APPROVED" ? "Stock request partially approved" : "Stock request approved";
      const message = status === "REJECTED" ? "See My requests for the owner's reason." : `The owner approved ${updated.approvedQuantity} of ${current.requestedQuantity} requested units.`;
      await notify({ salon: salon._id, recipientUser: staff?.user, actorUser: req.userId, type: "STOCK_REQUEST", entityType: "StockRequest", entity: current._id, title, message, dedupeKey: `request:${current._id}:decision:${updated.revision}` }, session);
    });
    return res.json({ success: true, message: req.body.decision === "APPROVE" ? "Stock request approved. Record a receipt when stock arrives." : "Stock request rejected.", request: updated });
  } catch (error) { return respondError(res, error, "Unable to update the stock request."); }
  finally { if (session) await session.endSession(); }
}

async function cancelOwnerRequest(req, res) {
  let session;
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid request ID.");
    const salon = await salonForOwner(req.userId);
    session = await mongoose.startSession();
    let updated;
    await session.withTransaction(async () => {
      const current = await StockRequest.findOne({ _id: req.params.id, salon: salon._id }).session(session);
      if (!current) throw fail(404, "Stock request not found.");
      if (!["PENDING", "APPROVED", "PARTIALLY_APPROVED", "PARTIALLY_FULFILLED"].includes(current.status) || current.revision !== req.body.revision) throw fail(409, "This request cannot be cancelled in its current state.");
      updated = await StockRequest.findOneAndUpdate({ _id: current._id, salon: salon._id, status: current.status, revision: current.revision }, { $set: { status: "CANCELLED", cancelledBy: req.userId, cancelledAt: new Date(), decisionNote: req.body.note || current.decisionNote }, $inc: { revision: 1 } }, { returnDocument: "after", session, runValidators: true });
      if (!updated) throw fail(409, "The request changed. Refresh and try again.");
      await audit({ salon: salon._id, entityType: "StockRequest", entity: current._id, action: "CANCELLED_BY_OWNER", actorUser: req.userId, fromStatus: current.status, toStatus: "CANCELLED", quantity: current.receivedQuantity, note: req.body.note, eventKey: `request:${current._id}:cancelled:${updated.revision}` }, session);
      const staff = await Staff.findOne({ _id: current.staff, salon: salon._id }).session(session).select("user");
      await notify({ salon: salon._id, recipientUser: staff?.user, actorUser: req.userId, type: "STOCK_REQUEST", entityType: "StockRequest", entity: current._id, title: "Stock request cancelled", message: "The owner cancelled this request or its remaining quantity.", dedupeKey: `request:${current._id}:cancelled:${updated.revision}` }, session);
    });
    return res.json({ success: true, request: updated });
  } catch (error) { return respondError(res, error, "Unable to cancel the stock request."); }
  finally { if (session) await session.endSession(); }
}

async function receiveStockRequest(req, res) {
  let session;
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid request ID.");
    const salon = await salonForOwner(req.userId);
    const body = req.body;
    session = await mongoose.startSession();
    let transaction;
    let updatedRequest;
    let productAfter;
    let alreadyApplied = false;
    await session.withTransaction(async () => {
      const prior = await InventoryTransaction.findOne({ salon: salon._id, idempotencyKey: body.idempotencyKey }).session(session).lean();
      if (prior) {
        if (!matchesReceipt(prior, req.params.id, body)) throw fail(409, "This receipt key was already used for a different stock movement.");
        transaction = prior;
        updatedRequest = await StockRequest.findOne({ _id: req.params.id, salon: salon._id }).session(session).lean();
        productAfter = await InventoryProduct.findOne({ _id: prior.product, salon: salon._id }).session(session).lean();
        alreadyApplied = true;
        return;
      }
      const current = await StockRequest.findOne({ _id: req.params.id, salon: salon._id }).session(session);
      if (!current) throw fail(404, "Stock request not found.");
      if (!["APPROVED", "PARTIALLY_APPROVED", "PARTIALLY_FULFILLED"].includes(current.status) || current.revision !== body.revision) throw fail(409, "The request changed or is not awaiting receipt. Refresh and try again.");
      if (current.receivedQuantity + body.quantity > current.approvedQuantity) throw fail(409, "Received quantity cannot exceed the approved quantity remaining.");
      const product = await InventoryProduct.findOne({ _id: current.product, salon: salon._id, isActive: true }).session(session);
      if (!product) throw fail(409, "Archived products cannot receive new stock.");
      let supplier = null;
      if (body.supplier) {
        const record = await Supplier.findOne({ _id: body.supplier, salon: salon._id, isActive: true }).session(session).select("_id");
        if (!record) throw fail(400, "Supplier was not found in this salon or is archived.");
        supplier = record._id;
      }
      const before = product.quantityOnHand;
      const after = before + body.quantity;
      if (!Number.isSafeInteger(after)) throw fail(400, "Stock quantity is outside the supported range.");
      const changedProduct = await InventoryProduct.findOneAndUpdate({ _id: product._id, salon: salon._id, isActive: true, quantityOnHand: before }, { $inc: { quantityOnHand: body.quantity } }, { returnDocument: "after", session, runValidators: true });
      if (!changedProduct) throw fail(409, "Stock changed concurrently. Refresh and record the receipt again.");
      const receivedQuantity = current.receivedQuantity + body.quantity;
      const status = receivedQuantity === current.approvedQuantity ? "FULFILLED" : "PARTIALLY_FULFILLED";
      updatedRequest = await StockRequest.findOneAndUpdate({ _id: current._id, salon: salon._id, status: current.status, revision: body.revision, receivedQuantity: current.receivedQuantity, approvedQuantity: { $gte: receivedQuantity } }, { $set: { receivedQuantity, status }, $inc: { revision: 1 } }, { returnDocument: "after", session, runValidators: true });
      if (!updatedRequest) throw fail(409, "The request changed concurrently. No receipt was recorded.");
      [transaction] = await InventoryTransaction.create([{ salon: salon._id, product: product._id, type: "STOCK_IN", quantity: body.quantity, quantityBefore: before, quantityAfter: after, reason: body.reason, notes: body.notes || "", reference: body.reference || "", supplier, performedBy: req.userId, idempotencyKey: body.idempotencyKey, stockRequest: current._id }], { session });
      await audit({ salon: salon._id, entityType: "StockRequest", entity: current._id, action: "RECEIVED", actorUser: req.userId, fromStatus: current.status, toStatus: status, quantity: body.quantity, note: body.notes, inventoryTransaction: transaction._id, eventKey: `request:${current._id}:receipt:${body.idempotencyKey}` }, session);
      const staff = await Staff.findOne({ _id: current.staff, salon: salon._id }).session(session).select("user");
      await notify({ salon: salon._id, recipientUser: staff?.user, actorUser: req.userId, type: "STOCK_REQUEST", entityType: "StockRequest", entity: current._id, title: status === "FULFILLED" ? "Stock request fulfilled" : "Partial stock received", message: `${body.quantity} units have been recorded as received.`, dedupeKey: `request:${current._id}:receipt:${body.idempotencyKey}` }, session);
      productAfter = changedProduct;
    });
    const p = productAfter?.toObject ? productAfter.toObject() : productAfter;
    return res.status(alreadyApplied ? 200 : 201).json({ success: true, alreadyApplied, message: alreadyApplied ? "This receipt was already recorded." : "Stock receipt recorded in inventory history.", request: updatedRequest, product: p, transaction });
  } catch (error) {
    if (error?.code === 11000 && req.body?.idempotencyKey) {
      try {
        const salon = await salonForOwner(req.userId);
        const prior = await InventoryTransaction.findOne({ salon: salon._id, idempotencyKey: req.body.idempotencyKey }).lean();
        if (prior && matchesReceipt(prior, req.params.id, req.body)) {
          return res.status(200).json({ success: true, alreadyApplied: true, message: "This receipt was already recorded.", transaction: prior });
        }
        if (prior) throw fail(409, "This receipt key was already used for a different stock movement.");
      } catch (lookupError) {
        if (lookupError?.statusCode) return respondError(res, lookupError, "Unable to record the stock receipt.");
      }
    }
    return respondError(res, error, "Unable to record the stock receipt.");
  }
  finally { if (session) await session.endSession(); }
}

async function ownerReportList(req, res) {
  try {
    const salon = await salonForOwner(req.userId);
    const { status, productId, reportType, page, limit } = req.query;
    const filter = { salon: salon._id };
    if (status) filter.status = status;
    if (productId) filter.product = productId;
    if (reportType) filter.reportType = reportType;
    const [items, total] = await Promise.all([
      populateReport(StockReport.find(filter).sort({ reportedAt: -1 }).skip((page - 1) * limit).limit(limit), salon._id).lean(),
      StockReport.countDocuments(filter),
    ]);
    return res.json({ success: true, reports: items.map((item) => ({ ...item, product: safeProduct(item.product) })), pagination: pagination(page, limit, total) });
  } catch (error) { return respondError(res, error, "Unable to load stock reports."); }
}

async function ownerReportDetail(req, res) {
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid report ID.");
    const salon = await salonForOwner(req.userId);
    const report = await populateReport(StockReport.findOne({ _id: req.params.id, salon: salon._id }), salon._id).lean();
    if (!report) throw fail(404, "Stock report not found.");
    const events = await InventoryWorkflowEvent.find({ salon: salon._id, entityType: "StockReport", entity: report._id }).sort({ createdAt: 1 }).populate("actorUser", "name").lean();
    return res.json({ success: true, report: { ...report, product: safeProduct(report.product) }, events });
  } catch (error) { return respondError(res, error, "Unable to load the stock report."); }
}

async function updateStockReport(req, res) {
  let session;
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid report ID.");
    const salon = await salonForOwner(req.userId);
    session = await mongoose.startSession();
    let updated;
    await session.withTransaction(async () => {
      const current = await StockReport.findOne({ _id: req.params.id, salon: salon._id }).session(session);
      if (!current) throw fail(404, "Stock report not found.");
      if (current.revision !== req.body.revision) throw fail(409, "The report changed. Refresh and try again.");
      let status;
      if (req.body.action === "ACKNOWLEDGE" && current.status === "OPEN") status = "ACKNOWLEDGED";
      else if (req.body.action === "RESOLVE" && ["OPEN", "ACKNOWLEDGED"].includes(current.status)) status = "RESOLVED";
      else if (req.body.action === "DISMISS" && ["OPEN", "ACKNOWLEDGED"].includes(current.status)) status = "DISMISSED";
      else throw fail(409, "This report cannot be changed in its current state.");
      updated = await StockReport.findOneAndUpdate({ _id: current._id, salon: salon._id, status: current.status, revision: current.revision }, { $set: { status, resolutionNote: req.body.note || "", resolvedBy: ["RESOLVED", "DISMISSED"].includes(status) ? req.userId : null, resolvedAt: ["RESOLVED", "DISMISSED"].includes(status) ? new Date() : null }, $inc: { revision: 1 } }, { returnDocument: "after", session, runValidators: true });
      if (!updated) throw fail(409, "The report changed. Refresh and try again.");
      await audit({ salon: salon._id, entityType: "StockReport", entity: current._id, action: req.body.action, actorUser: req.userId, fromStatus: current.status, toStatus: status, note: req.body.note, eventKey: `report:${current._id}:${req.body.action.toLowerCase()}:${updated.revision}` }, session);
      const staff = await Staff.findOne({ _id: current.staff, salon: salon._id }).session(session).select("user");
      await notify({ salon: salon._id, recipientUser: staff?.user, actorUser: req.userId, type: "STOCK_REPORT", entityType: "StockReport", entity: current._id, title: `Stock report ${status.toLowerCase()}`, message: req.body.note || `The owner updated your report to ${status.toLowerCase()}.`, dedupeKey: `report:${current._id}:${status.toLowerCase()}:${updated.revision}` }, session);
    });
    return res.json({ success: true, report: updated });
  } catch (error) { return respondError(res, error, "Unable to update the stock report."); }
  finally { if (session) await session.endSession(); }
}

const staffNotificationScope = (req) => {
  const { _id: salon, staffId } = salonForStaff(req);
  return { salon, staffId };
};

const notificationScope = (salon, recipientUser, staffProfile) => ({
  salon,
  recipientUser,
  ...(staffProfile && staffProfile.permissions?.inventoryManagement !== true && { category: "appointments" }),
});

const getNotifications = (scopeFromRequest) => async (req, res) => {
  try {
    const scope = await scopeFromRequest(req);
    const { unreadOnly, page, limit } = req.query;
    const recipientFilter = notificationScope(scope.salon, req.userId, scope.staffId && req.staffProfile);
    const filter = { ...recipientFilter, ...(unreadOnly === "true" && { readAt: null }) };
    const [items, total, unreadCount] = await Promise.all([
      InventoryNotification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      InventoryNotification.countDocuments(filter),
      InventoryNotification.countDocuments({ ...recipientFilter, readAt: null }),
    ]);
    return res.json({ success: true, notifications: items, unreadCount, pagination: pagination(page, limit, total) });
  } catch (error) { return respondError(res, error, "Unable to load notifications."); }
};

const markNotificationRead = (scopeFromRequest) => async (req, res) => {
  let session;
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid notification ID.");
    const scope = await scopeFromRequest(req);
    const markRead = async () => {
      const staff = scope.staffId && await requireCurrentStaff(
        req, scope.salon, scope.staffId, session, "STAFF_NOTIFICATION_LINK_CHANGED", { requireInventory: false }
      );
      const notification = await InventoryNotification.findOneAndUpdate(
        { _id: req.params.id, ...notificationScope(scope.salon, req.userId, staff) },
        { $set: { readAt: new Date() } },
        { returnDocument: "after", ...(session && { session }) }
      );
      if (!notification) throw fail(404, "Notification not found.");
      return notification;
    };
    if (scope.staffId) session = await mongoose.startSession();
    const updated = session ? await session.withTransaction(markRead) : await markRead();
    return res.json({ success: true, notification: updated });
  } catch (error) { return respondError(res, error, "Unable to update notification."); }
  finally { if (session) await session.endSession(); }
};

const customerNotifications = async (req, res) => {
  try {
    const { unreadOnly, page, limit } = req.query;
    const recipientFilter = { recipientUser: req.userId, category: "appointments" };
    const filter = { ...recipientFilter, ...(unreadOnly === "true" && { readAt: null }) };
    const [items, total, unreadCount] = await Promise.all([
      InventoryNotification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      InventoryNotification.countDocuments(filter),
      InventoryNotification.countDocuments({ ...recipientFilter, readAt: null }),
    ]);
    return res.json({ success: true, notifications: items, unreadCount, pagination: pagination(page, limit, total) });
  } catch (error) { return respondError(res, error, "Unable to load appointment notifications."); }
};

const markCustomerNotificationRead = async (req, res) => {
  try {
    if (!validId(req.params.id)) throw fail(400, "Invalid notification ID.");
    const notification = await InventoryNotification.findOneAndUpdate(
      { _id: req.params.id, recipientUser: req.userId, category: "appointments" },
      { $set: { readAt: new Date() } }, { returnDocument: "after" },
    );
    if (!notification) throw fail(404, "Notification not found.");
    return res.json({ success: true, notification });
  } catch (error) { return respondError(res, error, "Unable to update notification."); }
};

module.exports = {
  listStaffProducts, createStaffStockRequest, listStaffRequests, getStaffRequest, cancelStaffRequest,
  createStaffStockReport, listStaffReports, getStaffReport, ownerRequestList, ownerRequestDetail,
  decideStockRequest, cancelOwnerRequest, receiveStockRequest, ownerReportList, ownerReportDetail,
  updateStockReport, staffNotifications: getNotifications(staffNotificationScope),
  ownerNotifications: getNotifications(async (req) => ({ salon: (await salonForOwner(req.userId))._id })),
  customerNotifications,
  markCustomerNotificationRead,
  markStaffNotificationRead: markNotificationRead(staffNotificationScope),
  markOwnerNotificationRead: markNotificationRead(async (req) => ({ salon: (await salonForOwner(req.userId))._id })),
};
