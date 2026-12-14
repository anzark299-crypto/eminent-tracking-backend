const express = require("express");

const {
  registerUser,
  loginUser,
  refreshSession,
  logoutSession,
  saveFcmToken,
  getProfile,
  updateProfile,
  deleteAccount,
  forgotPassword,
  resetPassword,
} = require("../controllers/authController");

const protect = require("../middleware/authMiddleware");

const router = express.Router();

router.post("/register", registerUser);

router.post("/login", loginUser);
router.post("/refresh", refreshSession);
router.post("/logout", logoutSession);
router.post("/forgot-password", forgotPassword);
router.post("/reset-password", resetPassword);

router.post("/fcm-token", protect, saveFcmToken);

// Profile
router.get("/profile", protect, getProfile);

router.put("/profile", protect, updateProfile);
router.delete("/account", protect, deleteAccount);

// Protected test route
router.get("/me", protect, (req, res) => {
  res.json({
    message: "You are authenticated!",
    user: req.user,
  });
});

module.exports = router;