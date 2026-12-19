const mongoose = require("mongoose");

const excelImportBatchSchema = new mongoose.Schema(
  {
    batchId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    fileName: {
      type: String,
      required: true,
      trim: true,
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["uploaded", "previewed", "committed", "failed"],
      default: "uploaded",
      index: true,
    },
    workbookMetadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    summary: {
      totalSheets: { type: Number, default: 0 },
      totalRows: { type: Number, default: 0 },
      newRecords: { type: Number, default: 0 },
      modifiedRecords: { type: Number, default: 0 },
      unchangedRecords: { type: Number, default: 0 },
      missingRecords: { type: Number, default: 0 },
      warningCount: { type: Number, default: 0 },
      errorCount: { type: Number, default: 0 },
    },
    preview: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    mappingPreview: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    issues: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    committedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

excelImportBatchSchema.index({ createdAt: -1 });

module.exports = mongoose.model("ExcelImportBatch", excelImportBatchSchema);
