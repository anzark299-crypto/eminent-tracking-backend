const mongoose = require("mongoose");

const serviceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      trim: true,
    },

    oem: {
      type: String,
      trim: true,
    },

    serviceType: {
      type: String,
      enum: ["hardware", "software"],
      trim: true,
    },

    category: {
      type: String,
      trim: true,
    },

    unit: {
      type: String,
      trim: true,
      default: "Piece",
    },

    // Hierarchy: billable AMC/service contract may own covered equipment/components.
    // Existing records remain standalone until explicitly reviewed and linked.
    parentService: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Service",
      default: null,
      index: true,
    },

    serviceRole: {
      type: String,
      enum: ["standalone", "contract", "equipment", "component"],
      default: "standalone",
      index: true,
    },

    sourceSystem: {
      type: String,
      enum: ["manual", "tally"],
      default: "manual",
    },

    tallyStockItemName: {
      type: String,
      trim: true,
      default: "",
    },

    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
    },
  },
  {
    timestamps: true,
  }
);

serviceSchema.index({ parentService: 1, name: 1 });

const Service = mongoose.model("Service", serviceSchema);

module.exports = Service;