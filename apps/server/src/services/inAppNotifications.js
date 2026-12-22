const User = require("../models/User");
const Staff = require("../models/Staff");
const InventoryNotification = require("../models/InventoryNotification");

const enabledByDefault = (user, category) => category === "security" || user.notificationPreferences?.[category] !== false;
const shouldNotifyLowStock = (before, after, threshold) =>
  (before > threshold && after <= threshold) || (before > 0 && after === 0);

async function deliver({ salon, recipients, actorUser = null, category, type, entityType, entity, title, message, details, dedupeKey }, session) {
  const recipientIds = [...new Set((recipients || []).filter(Boolean).map(String))];
  if (!recipientIds.length) return;
  let query = User.find({ _id: { $in: recipientIds }, isActive: true }).select("_id notificationPreferences");
  if (session) query = query.session(session);
  const users = await query.lean();
  const operations = users.filter((user) => enabledByDefault(user, category)).map((user) => ({
    updateOne: {
      filter: { salon, recipientUser: user._id, dedupeKey: `${dedupeKey}:${user._id}` },
      update: { $setOnInsert: {
        salon, recipientUser: user._id, actorUser, category, type, entityType, entity,
        title, message, ...(details && { details }), dedupeKey: `${dedupeKey}:${user._id}`,
      } },
      upsert: true,
    },
  }));
  if (operations.length) await InventoryNotification.bulkWrite(operations, { session, ordered: true });
}

async function deliverAppointment({ salon, ownerId, customerId, staffId, staffIds = [], actorUser = null, appointment, category = "appointments", type, title, message, dedupeKey }, session) {
  const recipients = [ownerId, customerId];
  const assignedIds = [...new Set([staffId, ...staffIds].filter(Boolean).map(String))];
  if (assignedIds.length) {
    let query = Staff.find({ _id: { $in: assignedIds }, salon, status: "active", user: { $ne: null } }).select("user");
    if (session) query = query.session(session);
    const linkedStaff = await query.lean();
    recipients.push(...linkedStaff.map(({ user }) => user).filter(Boolean));
  }
  return deliver({ salon, recipients, actorUser, category, type, entityType: "Appointment", entity: appointment, title, message, dedupeKey }, session);
}

async function deliverLowStock({ salon, ownerId, product, transactionId, actorUser }, session) {
  let query = Staff.find({ salon, status: "active", user: { $ne: null }, "permissions.inventoryManagement": true })
    .select("user permissions.inventoryManagement");
  if (session) query = query.session(session);
  const staff = await query.lean();
  const out = product.quantityOnHand === 0;
  return deliver({
    salon,
    recipients: [ownerId, ...staff.filter(({ permissions }) => permissions?.inventoryManagement === true).map(({ user }) => user)],
    actorUser,
    category: "inventory",
    type: "LOW_STOCK",
    entityType: "InventoryProduct",
    entity: product._id,
    title: out ? "Item out of stock" : "Low stock alert",
    message: `${product.name} ${out ? "is out of stock" : `has ${product.quantityOnHand} remaining`}.`,
    dedupeKey: `low-stock:${transactionId}`,
  }, session);
}

module.exports = { deliver, deliverAppointment, deliverLowStock, shouldNotifyLowStock, enabledByDefault };
