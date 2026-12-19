require("dotenv").config();
const quotationRoutes = require("./src/routes/quotationRoutes");
const admin = require("./src/config/firebaseAdmin");
const cron = require("node-cron");
const express = require("express");
const cors = require("cors");
const distributorRoutes = require("./src/routes/distributorRoutes");
const distributorServiceRoutes = require("./src/routes/distributorServiceRoutes");
const tallyRoutes = require("./src/routes/tallyRoutes");
// ==========================
// CONFIG
// ==========================

const connectDatabase = require("./src/config/database");

// ==========================
// ROUTES
// ==========================

const notificationRoutes = require("./src/routes/notificationRoutes");
const authRoutes = require("./src/routes/authRoutes");
const customerRoutes = require("./src/routes/customerRoutes");
const serviceRoutes = require("./src/routes/serviceRoutes");
const customerServiceRoutes = require("./src/routes/customerServiceRoutes");
const serviceCycleRoutes = require("./src/routes/serviceCycleRoutes");
const serviceInventoryRoutes = require("./src/routes/serviceInventoryRoutes");
const purchaseOrderRoutes = require("./src/routes/purchaseOrderRoutes");
const invoiceRoutes = require("./src/routes/invoiceRoutes");
const activityRoutes = require("./src/routes/activityRoutes");
const analyticsRoutes = require("./src/routes/analyticsRoutes");
const excelImportRoutes = require("./src/routes/excelImportRoutes");

// ==========================
// SERVICES
// ==========================

const {
  checkServiceExpiryNotifications,
  syncServiceExpiryStatuses,
} = require("./src/services/serviceExpiryChecker");

// ==========================
// APP
// ==========================

const app = express();

const PORT = process.env.PORT || 4000;

// ==========================
// MIDDLEWARE
// ==========================

// Allow local Flutter Web and production Vercel origins.
app.use(cors({
  origin: (origin, callback) => {
    const isLocalFlutterWeb =
      origin &&
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

    const isProductionFlutterWeb =
      origin === "https://eminent-tracking.vercel.app";

    callback(
      null,
      isLocalFlutterWeb || isProductionFlutterWeb ? origin : false
    );
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 204,
}));
// Parse JSON request bodies
// IMPORTANT: This MUST come before all routes.
// Allow the hosted password-reset page to call the reset API.
app.use("/api/auth/reset-password", cors({
  origin: "https://lucky-meadow-874a.anzark299.workers.dev",
  methods: ["POST"],
  allowedHeaders: ["Content-Type"],
}));
app.use(express.json({ limit: "10mb" }));
app.use("/api/quotations", quotationRoutes);


app.use("/api/tally", tallyRoutes);
app.use(
  "/api/distributor-services",
  distributorServiceRoutes
);
// ==========================
// ROUTES
// ==========================
app.use("/api/distributors", distributorRoutes);
// Purchase Orders
app.use("/api/purchase-orders", purchaseOrderRoutes);

// Invoices
app.use("/api/invoices", invoiceRoutes);

// Notifications
app.use("/api/notifications", notificationRoutes);

// Authentication
app.use("/api/auth", authRoutes);

// Customers
app.use("/api/customers", customerRoutes);

// Services
app.use("/api/services", serviceRoutes);

// Customer Services
app.use("/api/customer-services", customerServiceRoutes);
app.use("/api/service-cycles", serviceCycleRoutes);
app.use("/api/service-inventory", serviceInventoryRoutes);


app.use("/api/activities", activityRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/excel-imports", excelImportRoutes);

// ==========================
// ROOT ROUTE
// ==========================

app.get("/", (req, res) => {
  res.json({
    message: "Eminent Tracking Backend is running!",
  });
});

// ==========================
// START SERVER
// ==========================

const startServer = async () => {
  try {
    // Connect to MongoDB
    await connectDatabase();

    if (process.env.ENABLE_EXPIRY_STATUS_SYNC !== "false") {
      // Status calculation is business logic and must run even when notifications
      // are disabled. End dates remain valid through the complete IST calendar day.
      try {
        await syncServiceExpiryStatuses();
      } catch (statusError) {
        console.error("Initial service expiry status sync failed:", statusError.message);
      }

      cron.schedule(
        "5 0 * * *",
        async () => {
          console.log("Running daily IST service expiry status sync...");
          try {
            await syncServiceExpiryStatuses();
          } catch (statusError) {
            console.error("Scheduled service expiry status sync failed:", statusError.message);
          }
        },
        { timezone: "Asia/Kolkata" }
      );
    } else {
      console.log("Service expiry status synchronization is disabled.");
    }

    // Notification delivery remains opt-in and is independent of status sync.
    if (process.env.ENABLE_EXPIRY_NOTIFICATIONS === "true") {
      await checkServiceExpiryNotifications();
      cron.schedule(
        "0 9 * * *",
        async () => {
          console.log("Running scheduled service expiry notification check...");
          await checkServiceExpiryNotifications();
        },
        { timezone: "Asia/Kolkata" }
      );
    } else {
      console.log("Service expiry notifications are disabled; status synchronization remains enabled.");
    }

    // Start server
    app.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });   
  } catch (error) {
    console.error(
      "Failed to start server:",
      error.message
    );
  }
};

startServer();
