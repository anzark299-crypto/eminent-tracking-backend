  const mongoose = require("mongoose");
  const Notification = require("../models/notification");
  const User = require("../models/user");
  const Invoice = require("../models/invoice");
  const CycleInventory = require("../models/cycleInventory");
  const DistributorService = require("../models/distributorService");
  const CustomerService = require("../models/customerService");
  const ServiceCycle = require("../models/serviceCycle");
  const { getMessaging } = require("firebase-admin/messaging");
  const { sendEmailNotification } = require("../services/emailNotificationService");
  // ==========================================
  // GET MY NOTIFICATIONS
  // ==========================================

  const getMyNotifications = async (req, res) => {
    try {
      console.log("Logged in user ID:", req.user.userId);

      const notifications = await Notification.find({
        recipients: { $elemMatch: { user: req.user.userId, dismissedAt: null } },
      })
        .populate("customer", "companyName")
        .populate(
          "customerService",
          "startDate endDate amount status"
        )

        .sort({ createdAt: -1 });

      // Find this user's individual read status
      const formattedNotifications = notifications.map(
        (notification) => {
          const notificationData = notification.toObject();

          const recipient = notification.recipients.find(
            (item) => String(item.user) === String(req.user.userId)
          );

          
          // Flutter already expects notification["read"]
          notificationData.read = recipient ? recipient.read : false;
          notificationData.pinned = recipient ? recipient.pinned === true : false;
          delete notificationData.recipients;
          return notificationData;
        }
      );

      console.log(
        "Notifications found:",
        formattedNotifications.length
      );

      res.status(200).json({
        success: true,
        notifications: formattedNotifications,
      });
    } catch (error) {
      console.error(
        "Get notifications error:",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Failed to fetch notifications",
      });
    }
  };


  // TODAY'S BUSINESS EVENTS (read-only; no notification records are generated here)
  const getTodayBusinessEvents = async (req, res) => {
    try {
      const now = new Date();
      const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
      const yyyy = istNow.getUTCFullYear();
      const mm = istNow.getUTCMonth();
      const dd = istNow.getUTCDate();

      const start = new Date(Date.UTC(yyyy, mm, dd) - 5.5 * 60 * 60 * 1000);
      const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

      const services = await CustomerService.find({
        status: { $ne: "cancelled" },
      })
        .populate("customer", "companyName")
        .populate("service", "name serviceName")
        .lean();

      const serviceIds = services.map((item) => item._id);

      const serviceCycles = serviceIds.length
        ? await ServiceCycle.find({
            customerService: { $in: serviceIds },
          })
            .populate("agreement", "status customer")
            .sort({ cycleNumber: 1, createdAt: 1 })
            .lean()
        : [];

      const cyclesByService = new Map();

      for (const cycle of serviceCycles) {
        const serviceId = String(cycle.customerService);

        if (!cyclesByService.has(serviceId)) {
          cyclesByService.set(serviceId, []);
        }

        cyclesByService.get(serviceId).push(cycle);
      }

      const [invoices, inventory, distributorServices] = await Promise.all([
        Invoice.find({
          dueDate: { $gte: start, $lt: end },
          status: "unpaid",
          manualPaymentStatus: { $ne: "paid" },
          tallyPaymentStatus: { $ne: "paid" },
        })
          .populate("customer", "companyName")
          .populate("distributor", "companyName")
          .populate("customerService", "service")
          .lean(),

        CycleInventory.find({
          "entries.warrantyEndDate": { $gte: start, $lt: end },
        })
          .populate("customerService", "customer")
          .populate("customerService.customer", "companyName")
          .populate("service", "name serviceName")
          .lean(),

        DistributorService.find({
          status: { $ne: "cancelled" },
          installments: {
            $elemMatch: {
              dueDate: { $gte: start, $lt: end },
              status: { $ne: "paid" },
            },
          },
        })
          .populate("distributor", "companyName")
          .populate("service", "name serviceName")
          .lean(),
      ]);

      const events = [];

      // Use an active cycle under an active agreement.
      // Draft renewals must not hide the currently effective cycle.
      // Parent dates are only a fallback for services with no cycle history.
      for (const item of services) {
        const itemCycles = cyclesByService.get(String(item._id)) || [];
        const hasCycleHistory = itemCycles.length > 0;

        const activeCycles = itemCycles.filter(
          (cycle) =>
            cycle.status === "active" &&
            cycle.agreement?.status === "active" &&
            String(cycle.agreement?.customer || "") ===
              String(item.customer?._id || item.customer || "")
        );

        const activeCycle = activeCycles.length
          ? activeCycles[activeCycles.length - 1]
          : null;

        const expiryDate = activeCycle
          ? activeCycle.endDate
          : !hasCycleHistory
            ? item.endDate
            : null;

        if (
          expiryDate &&
          new Date(expiryDate) >= start &&
          new Date(expiryDate) < end
        ) {
          events.push({
            id: `service-expiry-${item._id}-${activeCycle?._id || "legacy"}`,
            type: "service_expiry",
            title: "Customer service expires today",
            message: `${item.customer?.companyName || "Customer"} - ${item.service?.name || item.service?.serviceName || "Service"}`,
            recordType: "customer_service",
            recordId: String(item._id),
            customerServiceId: String(item._id),
            serviceCycleId: activeCycle ? String(activeCycle._id) : null,
          });
        }
      }

      for (const item of invoices) {
        events.push({
          id: `invoice-due-${item._id}`,
          type: "payment_due",
          title: "Customer payment due today",
          message: `${item.customer?.companyName || item.distributor?.companyName || "Party"} - Invoice ${item.invoiceNumber}`,
          recordType: "invoice",
          recordId: String(item._id),
          invoiceId: String(item._id),
        });
      }

      for (const inventoryRecord of inventory) {
        for (const entry of inventoryRecord.entries || []) {
          if (!entry.warrantyEndDate) continue;

          const date = new Date(entry.warrantyEndDate);

          if (date >= start && date < end) {
            events.push({
              id: `warranty-${inventoryRecord._id}-${entry._id}`,
              type: "inventory_warranty",
              title: "Equipment warranty expires today",
              message: `${entry.assetName || "Equipment"}${entry.serialNumber ? ` - ${entry.serialNumber}` : ""}`,
              recordType: "cycle_inventory",
              recordId: String(inventoryRecord._id),
              customerServiceId: inventoryRecord.customerService?._id
                ? String(inventoryRecord.customerService._id)
                : null,
            });
          }
        }
      }

      for (const service of distributorServices) {
        for (const installment of service.installments || []) {
          const date = new Date(installment.dueDate);

          if (date >= start && date < end && installment.status !== "paid") {
            events.push({
              id: `installment-${service._id}-${installment._id}`,
              type: "payment_due",
              title: "Distributor installment due today",
              message: `${service.distributor?.companyName || "Distributor"} - Installment ${installment.installmentNumber}`,
              recordType: "distributor_service",
              recordId: String(service._id),
              distributorServiceId: String(service._id),
              installmentId: String(installment._id),
            });
          }
        }
      }

      return res.json({
        success: true,
        date: `${yyyy}-${String(mm + 1).padStart(2, "0")}-${String(dd).padStart(2, "0")}`,
        events,
      });
    } catch (error) {
      console.error("Today's business events error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Failed to load today's business events",
      });
    }
  };

  // ==========================================
  // CREATE TEST NOTIFICATION
  // ==========================================

  const createTestNotification = async (req, res) => {
    try {
      const notification = await Notification.create({
        title: "Test Notification",
        message: "Your notification system is working!",
        type: "general",

        recipients: [
          {
            user: req.user.userId,
            read: false,
          },
        ],
      });

      res.status(201).json({
        success: true,
        message: "Test notification created",
        notification,
      });
    } catch (error) {
      console.error(
        "Create test notification error:",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Failed to create test notification",
      });
    }
  };

  // ==========================================
  // GET UNREAD COUNT
  // ==========================================

  const getUnreadNotificationCount = async (req, res) => {
    try {
      const count = await Notification.countDocuments({
        recipients: {
          $elemMatch: {
            user: req.user.userId,
            read: false,
            dismissedAt: null,
          },
        },
      });

      res.status(200).json({
        success: true,
        count,
      });
    } catch (error) {
      console.error(
        "Unread notification count error:",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Failed to get unread notification count",
      });
    }
  };

  // ==========================================
  // MARK ONE NOTIFICATION AS READ
  // ==========================================

  const markNotificationAsRead = async (req, res) => {
    try {
      const notification =
        await Notification.findOneAndUpdate(
          {
            _id: req.params.id,

            recipients: {
              $elemMatch: {
                user: req.user.userId,
                dismissedAt: null,
              },
            },
          },

          {
            $set: {
              "recipients.$.read": true,
            },
          },

          {
            new: true,
          }
        );

      if (!notification) {
        return res.status(404).json({
          success: false,
          message: "Notification not found",
        });
      }

      res.status(200).json({
        success: true,
        message: "Notification marked as read",
      });
    } catch (error) {
      console.error(
        "Mark notification read error:",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Failed to mark notification as read",
      });
    }
  };

  // ==========================================
  // MARK ALL NOTIFICATIONS AS READ
  // ==========================================

  const markAllNotificationsAsRead = async (req, res) => {
    try {
      await Notification.updateMany(
        {
          recipients: {
            $elemMatch: {
              user: req.user.userId,
              read: false,
              dismissedAt: null,
            },
          },
        },

        {
          $set: {
            "recipients.$[recipient].read": true,
          },
        },

        {
          arrayFilters: [
            {
              "recipient.user": req.user.userId,
              "recipient.read": false,
              "recipient.dismissedAt": null,
            },
          ],
        }
      );

      res.status(200).json({
        success: true,
        message: "All notifications marked as read",
      });
    } catch (error) {
      console.error(
        "Mark all notifications read error:",
        error.message
      );

      res.status(500).json({
        success: false,
        message: "Failed to mark notifications as read",
      });
    }
  };
  // MARK ONE AS UNREAD
  const markNotificationAsUnread = async (req, res) => {
    try {
      const notification = await Notification.findOneAndUpdate(
        { _id: req.params.id, recipients: { $elemMatch: { user: req.user.userId, dismissedAt: null } } },
        { $set: { "recipients.$.read": false } },
        { new: true }
      );
      if (!notification) return res.status(404).json({ success: false, message: "Notification not found" });
      return res.json({ success: true, message: "Marked as unread" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Failed to mark as unread" });
    }
  };

  // PIN / UNPIN FOR THE CURRENT USER
  const setNotificationPinned = async (req, res) => {
    try {
      const pinned = req.body?.pinned === true;
      const notification = await Notification.findOneAndUpdate(
        { _id: req.params.id, recipients: { $elemMatch: { user: req.user.userId, dismissedAt: null } } },
        { $set: { "recipients.$.pinned": pinned } },
        { new: true }
      );
      if (!notification) return res.status(404).json({ success: false, message: "Notification not found" });
      return res.json({ success: true, pinned });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Failed to update pin" });
    }
  };

  // DISMISS IS PER-USER: preserve shared notification/history for other recipients.
  const dismissNotification = async (req, res) => {
    try {
      const result = await Notification.updateOne(
        { _id: req.params.id, recipients: { $elemMatch: { user: req.user.userId } } },
        { $set: { "recipients.$.dismissedAt": new Date(), "recipients.$.pinned": false } }
      );
      if (!result.matchedCount) return res.status(404).json({ success: false, message: "Notification not found" });
      return res.json({ success: true, message: "Notification removed from your inbox" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Failed to remove notification" });
    }
  };

  const clearMyNotifications = async (req, res) => {
    try {
      await Notification.updateMany(
        { recipients: { $elemMatch: { user: req.user.userId, dismissedAt: null, pinned: { $ne: true } } } },
        { $set: { "recipients.$[recipient].dismissedAt": new Date() } },
        { arrayFilters: [{ "recipient.user": req.user.userId, "recipient.dismissedAt": null, "recipient.pinned": { $ne: true } }] }
      );
      return res.json({ success: true, message: "Your notification inbox was cleared" });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Failed to clear notifications" });
    }
  };

  const getNotificationOverview = async (req, res) => {
    try {
      const generated = await Notification.aggregate([
        {
          $match: {
            "recipients.user": new mongoose.Types.ObjectId(req.user.userId),
          },
        },
        {
          $group: {
            _id: "$type",
            lastGenerated: { $max: "$createdAt" },
            totalGenerated: { $sum: 1 },
          },
        },
      ]);
      const generatedByType = new Map(generated.map((item) => [item._id, item]));
      const expiryEnabled = process.env.ENABLE_EXPIRY_NOTIFICATIONS === "true";
      const catalog = [
        { type: "service_expiry", name: "Customer and distributor service expiry", module: "Customer Services + Distributor Services", trigger: "Configured expiry milestones (30/15/7 days where applicable)", channels: ["in-app", "push"], frequency: "Daily check at 9:00 AM IST", recipients: "Staff/admin users; related contacts where configured", enabled: expiryEnabled },
        { type: "service_expired", name: "Customer and distributor service expired", module: "Customer Services + Distributor Services", trigger: "Service end date reached", channels: ["in-app", "push"], frequency: "Daily check at 9:00 AM IST", recipients: "Staff/admin users; related contacts where configured", enabled: expiryEnabled },
        { type: "payment_due", name: "Payment due", module: "Payments", trigger: "7 days before / on due date", channels: ["in-app", "push"], frequency: "Daily check at 9:00 AM IST", recipients: "Staff/admin users", enabled: expiryEnabled },
        { type: "payment_overdue", name: "Payment overdue", module: "Payments", trigger: "Past due date", channels: ["in-app", "push"], frequency: "Daily check at 9:00 AM IST", recipients: "Staff/admin users", enabled: expiryEnabled },
        { type: "invoice", name: "Invoice notifications", module: "Billing", trigger: "No automated trigger verified in current checker", channels: ["in-app"], frequency: "Event-based when created by an application workflow", recipients: "Assigned recipients", enabled: false },
        { type: "purchase_order", name: "Purchase order information", module: "Relations / PO", trigger: "No automated trigger verified", channels: ["in-app"], frequency: "Not scheduled", recipients: "Not configured", enabled: false },
        { type: "inventory", name: "Inventory warranty / coverage", module: "Inventory", trigger: "Not currently scheduled", channels: ["in-app"], frequency: "Not scheduled", recipients: "Not configured", enabled: false },
        { type: "quotation", name: "Quotation follow-up", module: "Quotations", trigger: "Not currently scheduled", channels: ["in-app"], frequency: "Not scheduled", recipients: "Not configured", enabled: false },
        { type: "import", name: "Excel import issues", module: "Imports", trigger: "Not currently scheduled", channels: ["in-app"], frequency: "Not scheduled", recipients: "Not configured", enabled: false },
        { type: "tally", name: "Tally sync failures", module: "Tally", trigger: "Not currently scheduled", channels: ["in-app"], frequency: "Not scheduled", recipients: "Not configured", enabled: false },
        { type: "general", name: "General / system notifications", module: "System", trigger: "Created by application workflows or test action", channels: ["in-app"], frequency: "Event-based", recipients: "Explicitly assigned recipients", enabled: true },
      ].map((item) => {
        const stats = generatedByType.get(item.type);
        return {
          ...item,
          lastGenerated: stats?.lastGenerated || null,
          totalGenerated: stats?.totalGenerated || 0,
          deliveryStatus: item.channels.includes("push")
            ? "In-app enabled; push delivery depends on device registration. Notification email delivery is disabled."
            : "In-app only. Notification email delivery is disabled.",
        };
      });
      return res.json({ success: true, notifications: catalog });
    } catch (error) {
      console.error("Notification overview error:", error.message);
      return res.status(500).json({ success: false, message: "Failed to load notification overview" });
    }
  };

  const getNotificationHistory = async (req, res) => {
    try {
      const records = await Notification.find({ "recipients.user": req.user.userId })
        .sort({ createdAt: -1 }).limit(300).lean();
      const history = records.map((record) => {
        const recipient = (record.recipients || []).find(
          (item) => String(item.user) === String(req.user.userId)
        ) || {};

        const { recipients, ...safeRecord } = record;

        return {
          ...safeRecord,
          read: recipient.read === true,
          pinned: recipient.pinned === true,
          dismissedAt: recipient.dismissedAt || null,
        };
      });
      return res.json({ success: true, notifications: history });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Failed to load notification history" });
    }
  };

  const getNotificationPreferences = async (req, res) => {
    try {
      const user = await User.findById(req.user.userId).select("notificationPreferences");
      if (!user) return res.status(404).json({ success: false, message: "User not found" });
      return res.json({ success: true, preferences: user.notificationPreferences || {} });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Failed to load preferences" });
    }
  };

  const updateNotificationPreferences = async (req, res) => {
    try {
      const time = String(req.body?.dailyReminderTime || "09:00");
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return res.status(400).json({ success: false, message: "Time must use HH:MM format" });
      const allowedCategories = [
        "customer_service",
        "distributor_service",
        "payment",
        "purchase_order",
        "inventory",
        "quotation",
        "import",
        "tally",
      ];

      if (!Array.isArray(req.body?.categories)) {
        return res.status(400).json({
          success: false,
          message: "Categories must be an array",
        });
      }

      if (
        req.body.categories.some(
          (category) =>
            typeof category !== "string" ||
            !allowedCategories.includes(category)
        )
      ) {
        return res.status(400).json({
          success: false,
          message: "One or more notification categories are invalid",
        });
      }

      const categories = [...new Set(req.body.categories)];
      const user = await User.findByIdAndUpdate(req.user.userId, {
        $set: { "notificationPreferences.dailyRemindersEnabled": req.body?.dailyRemindersEnabled !== false, "notificationPreferences.dailyReminderTime": time, "notificationPreferences.categories": categories },
      }, { new: true, runValidators: true }).select("notificationPreferences");
      if (!user) return res.status(404).json({ success: false, message: "User not found" });
      return res.json({ success: true, preferences: user.notificationPreferences });
    } catch (error) {
      return res.status(500).json({ success: false, message: "Failed to save preferences" });
    }
  };

  const sendTestPushNotification = async (req, res) => {
    try {
      const user = await User.findById(req.user.userId).select("fcmTokens");

      if (!user) {
        return res.status(404).json({
          success: false,
          message: "User not found",
        });
      }

      if (!user.fcmTokens || user.fcmTokens.length === 0) {
        return res.status(400).json({
          success: false,
          message: "No FCM tokens found for this user",
        });
      }

      const message = {
        notification: {
          title: "Eminent Tracking",
          body: "Push notifications are working! ÃƒÂ°Ã…Â¸Ã…Â¡Ã¢â€šÂ¬",
        },
        tokens: user.fcmTokens,
      };

      const response = await getMessaging().sendEachForMulticast(message);

      console.log("Push notification result:");
      console.log("Successful:", response.successCount);
      console.log("Failed:", response.failureCount);

      res.status(200).json({
        success: true,
        message: "Push notification sent",
        successCount: response.successCount,
        failureCount: response.failureCount,
      });
    } catch (error) {
      console.error("Test push notification error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to send push notification",
        error: error.message,
      });
    }
  };

  const sendTestEmail = async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select("email");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (!user.email) {
      return res.status(400).json({
        success: false,
        message: "No email address found for this user",
      });
    }

    await sendEmailNotification(
      [user],
      "Eminent Tracking - Test Email",
      "Congratulations! Your Eminent Tracking email notification system is working successfully."
    );

    res.status(200).json({
      success: true,
      message: "Test email sent successfully",
    });
  } catch (error) {
    console.error("Test email error:", error.message);

    res.status(500).json({
      success: false,
      message: "Failed to send test email",
    });
  }
};
  // ==========================================
  // EXPORTS
  // ==========================================

  module.exports = {
    getMyNotifications,
    getTodayBusinessEvents,
    getUnreadNotificationCount,
    markNotificationAsRead,
    markAllNotificationsAsRead,
    markNotificationAsUnread,
    setNotificationPinned,
    dismissNotification,
    clearMyNotifications,
    getNotificationOverview,
    getNotificationHistory,
    getNotificationPreferences,
    updateNotificationPreferences,
    createTestNotification,
    sendTestPushNotification,
    sendTestEmail,
  };


