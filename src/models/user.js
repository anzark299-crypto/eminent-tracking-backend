const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },

    phone: {
      type: String,
      trim: true,
      default: "",
    },

    password: {
      type: String,
      required: true,
    },

    role: {
      type: String,
      enum: ["staff", "admin"],
      default: "staff",
    },

    // Hashed rotating refresh tokens; raw tokens are only stored on the client.
    refreshTokens: {
      type: [{
        tokenHash: { type: String, required: true },
        expiresAt: { type: Date, required: true },
        createdAt: { type: Date, default: Date.now },
      }],
      default: [],
      select: false,
    },

    notificationPreferences: {
      dailyRemindersEnabled: { type: Boolean, default: true },
      dailyReminderTime: { type: String, default: "09:00" },
      categories: {
        type: [String],
        default: ["customer_service", "distributor_service", "payment", "purchase_order", "inventory", "quotation", "import", "tally"],
      },
    },

    // Firebase Cloud Messaging tokens
    fcmTokens: {
      type: [String],
      default: [],
    },

    passwordResetTokenHash: {
      type: String,
      default: undefined,
    },

    passwordResetExpiresAt: {
      type: Date,
      default: undefined,
    },
  },
  {
    timestamps: true,
  }
);

const User = mongoose.model("User", userSchema);

module.exports = User;
