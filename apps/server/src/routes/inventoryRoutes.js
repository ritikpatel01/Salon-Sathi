const express = require("express");
const { protect, requireRole } = require("../middleware/authMiddleware");
const validate = require("../middleware/validateMiddleware");
const {
  productCreateSchema, productUpdateSchema, supplierCreateSchema, supplierUpdateSchema,
  stockMovementSchema, listQuerySchema, supplierQuerySchema, transactionQuerySchema,
  reportQuerySchema,
} = require("../validations/inventoryValidation");
const controller = require("../controllers/inventoryController");
const workflow = require("../controllers/stockWorkflowController");
const {
  listQuery: workflowListQuerySchema, decideStockRequestSchema, receiveStockSchema,
  cancelOwnerStockRequestSchema, updateStockReportSchema, notificationQuerySchema,
} = require("../validations/stockWorkflowValidation");

const router = express.Router();

const requireActiveSalonOwner = requireRole("salonOwner");

const validateQuery = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.query);
  if (!result.success) return res.status(400).json({ success: false, message: "Invalid query parameters.", errors: result.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })) });
  Object.defineProperty(req, "query", { value: result.data, configurable: true, enumerable: true });
  return next();
};

const validateWorkflowQuery = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.query);
  if (!result.success) return res.status(400).json({ success: false, message: "Invalid query parameters.", errors: result.error.issues.map((issue) => ({ field: issue.path.join("."), message: issue.message })) });
  Object.defineProperty(req, "query", { value: result.data, configurable: true, enumerable: true });
  return next();
};

router.use(protect, requireActiveSalonOwner);

router.get("/products", validateQuery(listQuerySchema), controller.listProducts);
router.post("/products", validate(productCreateSchema), controller.createProduct);
router.get("/products/:id", controller.getProduct);
router.put("/products/:id", validate(productUpdateSchema), controller.updateProduct);
router.patch("/products/:id/archive", controller.archiveProduct);

router.get("/stock-requests", validateWorkflowQuery(workflowListQuerySchema), workflow.ownerRequestList);
router.get("/stock-requests/:id", workflow.ownerRequestDetail);
router.patch("/stock-requests/:id/decision", validate(decideStockRequestSchema), workflow.decideStockRequest);
router.post("/stock-requests/:id/receipts", validate(receiveStockSchema), workflow.receiveStockRequest);
router.post("/stock-requests/:id/cancel", validate(cancelOwnerStockRequestSchema), workflow.cancelOwnerRequest);
router.get("/stock-reports", validateWorkflowQuery(workflowListQuerySchema), workflow.ownerReportList);
router.get("/stock-reports/:id", workflow.ownerReportDetail);
router.patch("/stock-reports/:id/status", validate(updateStockReportSchema), workflow.updateStockReport);
router.get("/notifications", validateWorkflowQuery(notificationQuerySchema), workflow.ownerNotifications);
router.patch("/notifications/:id/read", workflow.markOwnerNotificationRead);

router.get("/suppliers", validateQuery(supplierQuerySchema), controller.listSuppliers);
router.post("/suppliers", validate(supplierCreateSchema), controller.createSupplier);
router.get("/suppliers/:id", controller.getSupplier);
router.put("/suppliers/:id", validate(supplierUpdateSchema), controller.updateSupplier);
router.patch("/suppliers/:id/archive", controller.archiveSupplier);

router.post("/transactions", validate(stockMovementSchema), controller.createStockMovement);
router.get("/transactions", validateQuery(transactionQuerySchema), controller.listTransactions);
router.get("/transactions/:id", controller.getTransaction);
router.get("/alerts/low-stock", controller.getLowStock);
router.get("/reports/summary", validateQuery(reportQuerySchema), controller.getInventoryReport);

module.exports = router;
