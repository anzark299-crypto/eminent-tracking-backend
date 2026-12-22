const express = require("express");

const {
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
} = require("../controllers/notificationController");

const protect = require("../middleware/authMiddleware");

const router = express.Router();

// ==========================================
// EMAIL NOTIFICATION
// ==========================================


router.post("/test-email", protect, sendTestEmail);

// ==========================================
// PUSH NOTIFICATION
// ==========================================

router.post("/test-push", protect, sendTestPushNotification);

// ==========================================
// CREATE TEST NOTIFICATION
// ==========================================

router.post("/test", protect, createTestNotification);

// ==========================================
// Notification catalogue, audit history and per-user reminder preferences.
router.get("/overview", protect, getNotificationOverview);
router.get("/history", protect, getNotificationHistory);
router.get("/preferences", protect, getNotificationPreferences);
router.put("/preferences", protect, updateNotificationPreferences);
router.put("/clear-all", protect, clearMyNotifications);

router.get("/today", protect, getTodayBusinessEvents);

// GET ALL MY NOTIFICATIONS
// ==========================================

router.get("/", protect, getMyNotifications);

// ==========================================
// GET UNREAD COUNT
// ==========================================

router.get("/unread-count", protect, getUnreadNotificationCount);

// ==========================================
// MARK ONE AS READ
// ==========================================

router.put("/:id/read", protect, markNotificationAsRead);
router.put("/:id/unread", protect, markNotificationAsUnread);
router.put("/:id/pin", protect, setNotificationPinned);
router.delete("/:id", protect, dismissNotification);

// ==========================================
// MARK ALL AS READ
// ==========================================

router.put("/read-all", protect, markAllNotificationsAsRead);

module.exports = router;