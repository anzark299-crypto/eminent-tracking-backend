const mongoose = require("mongoose");

const quotationSchema = new mongoose.Schema(
  {
    // ==========================================
    // CUSTOMER / DISTRIBUTOR
    // ==========================================

    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      default: null,
    },

    distributor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Distributor",
      default: null,
    },

    // Optional link to a specific customer service assignment.
    customerService: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "CustomerService",
      default: null,
    },

    serviceCycle: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ServiceCycle",
      default: null,
      index: true,
    },

    // Optional link to a specific distributor service assignment.
    distributorService: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "DistributorService",
      default: null,
    },

    // ==========================================
    // QUOTATION DETAILS
    // ==========================================

    quotationNumber: {
      type: String,
      required: true,
      trim: true,
    },

    quotationDate: {
      type: Date,
      required: true,
    },

    providedDate: {
      type: Date,
      default: null,
    },

    amount: {
      type: Number,
      required: true,
      min: 0,
    },

    // Structured data for the Eminent quotation template.
    subject: { type: String, trim: true, default: "" },
    salutation: { type: String, trim: true, default: "Dear Sir," },
    recipientAddress: { type: String, trim: true, default: "" },
    introduction: { type: String, trim: true, default: "" },
    version: { type: String, trim: true, default: "0.1" },
    taxPercent: { type: Number, min: 0, max: 100, default: 18 },
    items: [{
      sku: { type: String, trim: true, default: "" },
      description: { type: String, trim: true, required: true },
      quantity: { type: Number, min: 0, required: true },
      terms: { type: String, trim: true, default: "" },
      unitPrice: { type: Number, min: 0, required: true },
      totalPrice: { type: Number, min: 0, required: true },
    }],
    termsAndConditions: {
      payment: { type: String, trim: true, default: "100% against delivery of material should be made by Cheque/DD/ECS favouring Eminent Infosolutions India Private Limited" },
      validity: { type: String, trim: true, default: "" },
      delivery: { type: String, trim: true, default: "Online within 1 Week of the Order received" },
      taxation: { type: String, trim: true, default: "GST 18% Extra" },
      forceMajeure: { type: String, trim: true, default: "" },
      arbitration: { type: String, trim: true, default: "" },
    },

    notes: {
      type: String,
      trim: true,
      default: "",
    },

    // ==========================================
    // STATUS
    // ==========================================

    status: {
      type: String,
      enum: [
        "draft",
        "sent",
        "accepted",
        "rejected",
        "expired",
        "cancelled",
      ],
      default: "draft",
    },

    // ==========================================
    // PDF
    // ==========================================

    pdfUrl: {
      type: String,
      default: "",
    },

    pdfFileName: {
      type: String,
      default: "",
    },

    pdfPublicId: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("Quotation", quotationSchema);
