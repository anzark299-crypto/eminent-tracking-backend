const express = require("express");
const protect = require("../middleware/authMiddleware");
const uploadExcel = require("../middleware/uploadExcel");

const {
  uploadAndInspectWorkbook,
  getImportHistory,
  getImportBatch,
} = require("../controllers/excelImportController");

const router = express.Router();

router.use(protect);
router.get("/history", getImportHistory);
router.get("/history/:id", getImportBatch);
router.post("/inspect", uploadExcel.single("file"), uploadAndInspectWorkbook);

module.exports = router;
