const crypto = require("crypto");
const ExcelImportBatch = require("../models/excelImportBatch");
const { parseWorkbook } = require("../services/excelWorkbookParser");
const { mapWorkbookForImport, attachExistingRecordMatches } = require("../services/excelImportMappingService");

const uploadAndInspectWorkbook = async (req, res) => {
  try {
    if (!req.file?.buffer) {
      return res.status(400).json({
        success: false,
        message: "Please select an .xlsx file."
      });
    }

    const parsed = await parseWorkbook(req.file.buffer);
    const mappingPreview = await attachExistingRecordMatches(
      mapWorkbookForImport(parsed)
    );
    const combinedIssues = [...parsed.issues, ...mappingPreview.issues];

    const batch = await ExcelImportBatch.create({
      batchId: crypto.randomUUID(),
      fileName: req.file.originalname,
      uploadedBy: req.user.userId,
      status: "previewed",
      workbookMetadata: {
        sheetCount: parsed.sheets.length,
        sheets: parsed.sheets
      },
      summary: { ...parsed.summary, ...mappingPreview.summary, warningCount: combinedIssues.length },
      preview: parsed.preview,
      mappingPreview,
      issues: combinedIssues
    });

    return res.status(201).json({
      success: true,
      message: "Workbook inspected. No business records were changed.",
      batch: {
        id: batch._id,
        batchId: batch.batchId,
        fileName: batch.fileName,
        status: batch.status,
        summary: batch.summary,
        workbookMetadata: batch.workbookMetadata,
        mappingPreview: batch.mappingPreview,
        preview: batch.preview,
        issues: batch.issues
      }
    });
  } catch (error) {
    console.error("Excel workbook inspection failed:", error);
    return res.status(400).json({
      success: false,
      message: error.message || "Unable to read this Excel workbook."
    });
  }
};

const getImportHistory = async (req, res) => {
  try {
    const batches = await ExcelImportBatch.find()
      .sort({ createdAt: -1 })
      .select("-preview -mappingPreview")
      .limit(100)
      .lean();

    return res.json({ success: true, batches });
  } catch (error) {
    console.error("Excel import history failed:", error.message);
    return res.status(500).json({
      success: false,
      message: "Unable to load import history."
    });
  }
};

const getImportBatch = async (req, res) => {
  try {
    const batch = await ExcelImportBatch.findById(req.params.id).lean();

    if (!batch) {
      return res.status(404).json({
        success: false,
        message: "Import batch not found."
      });
    }

    return res.json({ success: true, batch });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: "Invalid import batch ID."
    });
  }
};

module.exports = {
  uploadAndInspectWorkbook,
  getImportHistory,
  getImportBatch
};
