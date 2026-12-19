const express = require("express");
const protect = require("../middleware/authMiddleware");
const { getServiceProfitSummary, getMonthlyBusinessReport } = require("../controllers/analyticsController");

const router = express.Router();
router.use(protect);
router.get("/service-profit", getServiceProfitSummary);
router.get("/monthly-report", getMonthlyBusinessReport);

module.exports = router;
