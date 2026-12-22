const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const { verifyStaffSession } = require("../middleware/staffIdentityMiddleware");
const { stream } = require("../controllers/eventsController");

const router = express.Router();

// EventSource cannot set the app's tab-session header. This optional selector
// chooses a scoped cookie only; the salon is always resolved from authUser.
router.get("/", (req, _res, next) => {
  const scope = req.query?.sessionScope;
  if (req.headers["x-salonsathi-session"] === undefined && scope !== undefined) {
    req.headers["x-salonsathi-session"] = typeof scope === "string" ? scope : "invalid";
  }
  next();
}, protect, verifyStaffSession, stream);

module.exports = router;
