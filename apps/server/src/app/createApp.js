function allowedFrontendOrigin(origin, mode, bookingOriginValue, frontendOrigin) {
  if (!origin) return false;
  if ([
    "http://localhost:5173",
    "http://localhost:5174",
    "https://salon-sathi-web.onrender.com",
    frontendOrigin,
    bookingOriginValue,
  ].filter(Boolean).includes(origin)) return true;
  if (mode === "isolated") {
    try {
      const parsed = new URL(origin);
      const octets = parsed.hostname.split(".").map(Number);
      const privateLanAddress = octets.length === 4 && octets.every(octet => Number.isInteger(octet) && octet >= 0 && octet <= 255) &&
        (octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
          (octets[0] === 192 && octets[1] === 168));
      if (parsed.protocol === "http:" && parsed.port === "5173" && parsed.origin === origin && privateLanAddress) return true;
    } catch {
      return false;
    }
  }
  return origin === bookingOriginValue;
}

function createApp(policy, { ready, components, serving = ready }) {
  require("../bootstrap/startupPolicy").authorize(policy, "http");
  const express = require("express");
  const helmet = require("helmet");
  const cookieParser = require("cookie-parser");
  const cors = require("cors");

  const { bookingOrigin } = require("../config/bookingReadiness");
  const frontendOrigin = String(process.env.FRONTEND_URL || "").trim().replace(/\/+$/, "");
  const requestObservability = require("../middleware/requestObservabilityMiddleware");
  const healthController = require("../controllers/healthController");

  const {
    csrfTokenResponse,
    doubleCsrfProtection,
  } = require("../middleware/csrfMiddleware");

  const app = express();
  if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
  app.use(requestObservability);

  // Validate that an imported handler is a function
  const checkHandler = (name, handler) => {
    if (typeof handler !== "function") {
      throw new Error(
        `${name} must be a function, but received ${typeof handler}`
      );
    }

    console.log(`${name}: OK`);
  };

  // Security middleware
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          imgSrc: ["'self'", "data:", "https://res.cloudinary.com"],
        },
      },
    })
  );

  // CORS configuration. Requests without an Origin header continue normally.
  const corsOptions = {
    origin: (origin, callback) => callback(null, !origin || allowedFrontendOrigin(origin, policy.mode, bookingOrigin(), frontendOrigin)),
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token", "x-csrf-token", "X-SalonSathi-Session", "Idempotency-Key"],
  };
  app.options(/.*/, cors(corsOptions));
  app.use(cors(corsOptions));

  // General middleware
  app.use("/api/public/booking", express.json({ limit: "4kb" }), (error, req, res, next) => {
    if (error.type === "entity.too.large" || error.type === "entity.parse.failed") {
      return res.status(error.status || 400).json({ success: false, message: "Invalid booking request body." });
    }
    return next(error);
  });
  app.use(express.json());
  app.use(cookieParser());

  app.get("/api/healthz/live", healthController.live);
  app.get("/api/healthz/ready", healthController.createReadinessController({ isReady: ready }));
  app.get("/api/healthz/components", (_req, res) => {
    res.set("Cache-Control", "no-store");
    return res.status(ready() ? 200 : 503).json(components());
  });
  app.use((_req, res, next) => serving() ? next() : res.status(503).json({ success: false, message: "Application unavailable." }));

  // Test route
  app.get("/", (req, res) => {
    res.status(200).json({
      success: true,
      message: "Welcome to SalonSathi API",
    });
  });
  // Load routes
  const authRoutes = require("../routes/authRoutes");
  const salonRoutes = require("../routes/salonRoutes");
  const serviceRoutes = require("../routes/serviceRoutes");
  const staffRoutes = require("../routes/staffRoutes");
  const appointmentRoutes = require("../routes/appointmentRoutes");
  const customerRoutes = require("../routes/customerRoutes");
  const dashboardRoutes = require("../routes/dashboardRoutes");
  const reportRoutes = require("../routes/reportRoutes");
  const inventoryRoutes = require("../routes/inventoryRoutes");
  const subscriptionRoutes = require("../routes/subscriptionRoutes");

  // Validate route exports
  checkHandler("Auth Routes", authRoutes);
  checkHandler("Salon Routes", salonRoutes);
  checkHandler("Service Routes", serviceRoutes);
  checkHandler("Staff Routes", staffRoutes);
  checkHandler("Appointment Routes", appointmentRoutes);
  checkHandler("Customer Routes", customerRoutes);
  checkHandler("Dashboard Routes", dashboardRoutes);
  checkHandler("Report Routes", reportRoutes);
  checkHandler("Inventory Routes", inventoryRoutes);
  checkHandler("Subscription Routes", subscriptionRoutes);

  // Validate CSRF middleware
  checkHandler("CSRF Token Response", csrfTokenResponse);
  checkHandler("Double CSRF Protection", doubleCsrfProtection);

  // Generate CSRF token
  app.get("/api/csrf-token", csrfTokenResponse);

  // These routes run their own CSRF check after authentication and role checks.
  app.use("/api/appointments", appointmentRoutes.paymentRoutes);
  app.use(["/api/subscription", "/api/subscriptions"], subscriptionRoutes);

  // Protect subsequent requests against CSRF
  app.use(doubleCsrfProtection);

  // Authentication routes
  app.use("/api/auth", authRoutes);

  // Salon routes
  app.use("/api/salons", salonRoutes);

  // Service routes
  app.use("/api/services", serviceRoutes);

  // Staff routes
  app.use("/api/staff", staffRoutes);

  // Appointment routes
  app.use("/api/appointments", appointmentRoutes);
  app.use("/api/public/booking", require("../routes/publicBookingRoutes"));
  app.use("/api/customers", customerRoutes);

  // Dashboard routes
  app.use("/api/dashboard", dashboardRoutes);
  app.use("/api/reports", reportRoutes);

  // Owner-only inventory endpoints use the same authentication and CSRF protections.
  app.use("/api/inventory", inventoryRoutes);
  app.use("/api/events/stream", require("../routes/eventRoutes"));


  // 404 handler
  app.use((req, res) => {
    return res.status(404).json({
      success: false,
      message: "API route not found.",
    });
  });

  // Error handling middleware
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.code === "EBADCSRFTOKEN") {
      return res.status(403).json({
        success: false,
        code: "EBADCSRFTOKEN",
        message: "Invalid CSRF token. Please refresh and try again.",
      });
    }

    console.error("API request failed.");

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  });

  return app;
}
module.exports = { createApp, allowedFrontendOrigin };
