const express = require("express");
const { protect, requireRole } = require("../middleware/authMiddleware");
const validate = require("../middleware/validateMiddleware");
const { customerId, createCustomer, updateCustomer, listing, historyQuery } = require("../validations/customerValidation");
const controller = require("../controllers/customerController");

const router = express.Router();
router.use(protect, requireRole("salonOwner"), controller.requireOwnedSalon);
router.param("id", (req, res, next, id) => customerId.safeParse(id).success
  ? next()
  : res.status(400).json({ success: false, message: "Invalid customer ID." }));

const validateQuery = (schema) => (req, res, next) => {
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: "Invalid customer query.",
      errors: parsed.error.issues.map(({ path, message }) => ({ field: path.join("."), message })),
    });
  }
  req.customerQuery = parsed.data;
  return next();
};

router.get("/", validateQuery(listing), controller.list);
router.post("/", validate(createCustomer), controller.create);
router.get("/:id", controller.detail);
router.get("/:id/appointments", validateQuery(historyQuery), controller.history);
router.patch("/:id", validate(updateCustomer), controller.update);

module.exports = router;
