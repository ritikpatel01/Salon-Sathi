
const express = require("express");
const multer = require("multer");
const router = express.Router();

const { protect, requireRole } = require("../middleware/authMiddleware");
const validate = require("../middleware/validateMiddleware");

const {
  createService,
  getServices,
  getServiceById,
  updateService,
  deleteService,
  restoreService,
  getServiceCatalogue,
} = require("../controllers/serviceController");

const { createServiceSchema } = require("../validations/serviceValidation");

const allowedImageTypes = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 6, parts: 7 },
  fileFilter: (req, file, callback) => {
    if (!allowedImageTypes.has(file.mimetype)) {
      const error = new Error("Only JPG, PNG, and WebP images are allowed.");
      error.code = "UNSUPPORTED_SERVICE_IMAGE";
      return callback(error);
    }
    callback(null, true);
  },
});

const matchesImageSignature = (file) => {
  const { buffer, mimetype } = file;
  if (mimetype === "image/jpeg" || mimetype === "image/jpg") {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimetype === "image/png") {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mimetype === "image/webp") {
    return buffer.length >= 12
      && buffer.toString("ascii", 0, 4) === "RIFF"
      && buffer.toString("ascii", 8, 12) === "WEBP";
  }
  return false;
};

const parseServiceImage = (req, res, next) => {
  if (!req.is("multipart/form-data")) return next();

  multerUpload.single("image")(req, res, (error) => {
    if (error) {
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      return res.status(status).json({
        success: false,
        message: status === 413
          ? "Image must be 5 MB or smaller."
          : error.code === "UNSUPPORTED_SERVICE_IMAGE"
          ? error.message
          : "Unable to process the uploaded image.",
      });
    }

    if (req.file && !matchesImageSignature(req.file)) {
      return res.status(400).json({
        success: false,
        message: "The uploaded file is not a valid JPG, PNG, or WebP image.",
      });
    }

    const body = req.body || {};
    if (body.price !== undefined) body.price = Number(body.price);
    if (body.duration !== undefined) body.duration = Number(body.duration);
    if (body.isAvailable === "true") body.isAvailable = true;
    else if (body.isAvailable === "false") body.isAvailable = false;
    next();
  });
};

// Allow only salon owners
const requireSalonOwner = requireRole("salonOwner");
const requireCustomer = requireRole("customer");

// Customer catalogue (registered customers only)
router.get("/catalogue", protect, requireCustomer, getServiceCatalogue);

// Create service
router.post(
  "/",
  protect,
  requireSalonOwner,
  parseServiceImage,
  validate(createServiceSchema),
  createService
);

// Get all services
router.get(
  "/",
  protect,
  requireSalonOwner,
  getServices
);

// Get one service
router.get(
  "/:id",
  protect,
  requireSalonOwner,
  getServiceById
);

// Update service
router.put(
  "/:id",
  protect,
  requireSalonOwner,
  parseServiceImage,
  validate(createServiceSchema.partial()),
  updateService
);

// Restore an archived service belonging to the logged-in owner's salon
router.patch(
  "/:id/restore",
  protect,
  requireSalonOwner,
  restoreService
);

// Archive service while preserving appointment references
router.delete(
  "/:id",
  protect,
  requireSalonOwner,
  deleteService
);

module.exports = router;
