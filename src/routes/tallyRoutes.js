const express = require("express");

const router = express.Router();


const protect = require("../middleware/authMiddleware");
const {
  listPending,
  approveParty,
  declineParty,
} = require("../controllers/tallyPartyApprovalController");
// ============================================================
// TALLY CONTROLLERS
// ============================================================

const {
  testTallySync,
  syncTallyData,
  syncTallyPayments,
  getTallyPayments,
  confirmTallyPaymentForInvoice,
} = require("../controllers/tallyController");

const {
  syncTallyTransactions,
  getCustomerTallyTransactions,
  getDistributorTallyTransactions,
} = require("../controllers/tallyTransactionController");

const {
  syncTallyMasters,
} = require("../controllers/tallyMasterController");

const {
  syncTallyOutstanding,
  getCustomerTallyOutstanding,
  getDistributorTallyOutstanding,
} = require("../controllers/tallyOutstandingController");

const {
  getDistributorAccountSummary,
} = require("../controllers/distributorAccountController");
const { getTallySyncStatus, getTallyReviewQueue } = require("../controllers/tallyStatusController");

router.get("/sync-status", protect, getTallySyncStatus);
router.get("/review-queue", protect, getTallyReviewQueue);

// ============================================================
// EXISTING TALLY ROUTES
// ============================================================

router.post(
  "/test",
  testTallySync
);

router.post(
  "/sync",
  (req, res) => {
    return res.status(410).json({
      success: false,
      message: "Legacy Tally sync endpoint is retired. Use /api/tally/sync-masters instead.",
    });
  }
);

router.post(
  "/sync-payments",
  syncTallyPayments
);

router.post(
  "/payments/confirm-invoice",
  protect,
  confirmTallyPaymentForInvoice
);

router.post(
  "/sync-masters",
  syncTallyMasters
);

router.post(
  "/sync-transactions",
  syncTallyTransactions
);

// ============================================================
// EXISTING TRANSACTION GET ROUTES
// ============================================================

router.get(
  "/customer/:customerId/transactions",
  protect,
  getCustomerTallyTransactions
);

router.get(
  "/distributor/:distributorId/transactions",
  protect,
  getDistributorTallyTransactions
);

// ============================================================
// TALLY PAYMENT ROUTES
// ============================================================

router.get(
  "/customer/:customerId/payments",
  protect,
  (req, res, next) => {
    req.query.customerId = req.params.customerId;
    next();
  },
  getTallyPayments
);

router.get(
  "/distributor/:distributorId/payments",
  protect,
  (req, res, next) => {
    req.query.distributorId = req.params.distributorId;
    next();
  },
  getTallyPayments
);

// ============================================================
// DISTRIBUTOR ACCOUNTING SUMMARY
// ============================================================

router.get(
  "/distributor/:distributorId/account-summary",
  protect,
  getDistributorAccountSummary
);

// ============================================================
// TALLY OUTSTANDING ROUTES
// ============================================================

router.post(
  "/sync-outstanding",
  syncTallyOutstanding
);

router.get(
  "/customer/:customerId/outstanding",
  protect,
  getCustomerTallyOutstanding
);

router.get(
  "/distributor/:distributorId/outstanding",
  protect,
  getDistributorTallyOutstanding
);

// ============================================================
// EXPORT
// ============================================================


// Tally party approval endpoints
router.get("/party-approvals/pending", protect, listPending);
router.post("/party-approvals/:id/approve", protect, approveParty);
router.post("/party-approvals/:id/decline", protect, declineParty);
module.exports = router;


