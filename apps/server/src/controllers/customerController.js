const Salon = require("../models/Salon");
const SalonCustomer = require("../models/SalonCustomer");
const directory = require("../services/customerDirectory");

async function requireOwnedSalon(req, res, next) {
  try {
    const salon = await Salon.findOne({ owner: req.userId }).select("_id").lean();
    if (!salon) return res.status(404).json({ success: false, message: "Salon profile not found." });
    req.customerSalon = salon._id;
  } catch {
    return res.status(503).json({ success: false, message: "Unable to verify salon access." });
  }
  res.set("Cache-Control", "private, no-store");
  return next();
}

const notFound = (res) => res.status(404).json({ success: false, message: "Customer not found in this salon." });
const duplicate = (res) => res.status(409).json({ success: false, message: "A customer in this salon already uses that email or phone." });
const apiError = (res, error) => {
  if (error.code === 11000) return duplicate(res);
  console.error("Customer management operation failed.");
  return res.status(500).json({ success: false, message: "Unable to complete the customer operation. Please try again." });
};

async function list(req, res) {
  try {
    return res.json({ success: true, ...await directory.listCustomers(req.customerSalon, req.customerQuery) });
  } catch (error) { return apiError(res, error); }
}

async function create(req, res) {
  const salon = req.customerSalon;
  try {
    if (await directory.emailConflicts(salon, req.body.email)) return duplicate(res);
    const record = await SalonCustomer.create({ salon, ...directory.contactFields(req.body) });
    return res.status(201).json({ success: true, customer: directory.customerResponse({ kind: "contact", record }) });
  } catch (error) { return apiError(res, error); }
}

async function detail(req, res) {
  const salon = req.customerSalon;
  try {
    const customer = await directory.findCustomer(salon, req.params.id);
    if (!customer) return notFound(res);
    const statistics = await directory.customerStatistics(await directory.appointmentScope(salon, customer));
    return res.json({ success: true, customer: directory.customerResponse(customer), statistics });
  } catch (error) { return apiError(res, error); }
}

async function history(req, res) {
  const salon = req.customerSalon;
  try {
    const customer = await directory.findCustomer(salon, req.params.id);
    if (!customer) return notFound(res);
    const scope = await directory.appointmentScope(salon, customer);
    return res.json({ success: true, ...await directory.appointmentHistory(scope, req.customerQuery) });
  } catch (error) { return apiError(res, error); }
}

async function update(req, res) {
  const salon = req.customerSalon;
  try {
    const customer = await directory.findCustomer(salon, req.params.id);
    if (!customer) return notFound(res);
    const profile = { ...directory.customerResponse(customer), ...req.body };
    if (!profile.email && !profile.phone) {
      return res.status(400).json({ success: false, message: "Provide an email address or phone number." });
    }

    const user = customer.kind === "account" ? customer.record._id : await directory.findContactAccount(salon, customer.record);
    if (await directory.emailConflicts(salon, profile.email, user)) return duplicate(res);
    const fields = directory.contactFields(profile);
    let record;
    if (customer.kind === "account") {
      record = await SalonCustomer.create({ salon, user, registeredAt: profile.registeredAt, ...fields });
    } else {
      const removed = ["email", "phone", "phoneKey"].filter((key) => fields[key] === undefined);
      record = await SalonCustomer.findOneAndUpdate(
        { _id: customer.record._id, salon, __v: customer.record.__v },
        {
          $set: { ...fields, ...(user && { user }) },
          ...(removed.length && { $unset: Object.fromEntries(removed.map((key) => [key, 1])) }),
          $inc: { __v: 1 },
        },
        { returnDocument: "after", runValidators: true },
      ).lean();
      if (!record) return res.status(409).json({ success: false, message: "This customer changed. Refresh the profile and try again." });
    }
    return res.json({ success: true, customer: directory.customerResponse({ kind: "contact", record }) });
  } catch (error) { return apiError(res, error); }
}

module.exports = { requireOwnedSalon, list, create, detail, history, update };
