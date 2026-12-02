const TallyTransaction = require("../models/tallyTransaction");
const TallyOutstanding = require("../models/tallyOutstanding");
const Payment = require("../models/payment");
const TallyPartyApproval = require("../models/tallyPartyApproval");

const getTallySyncStatus = async (_req, res) => {
  try {
    const [transactions, outstanding, payments, pendingParties, unmatched, ambiguous] = await Promise.all([
      TallyTransaction.findOne().sort({ lastSyncedAt: -1, updatedAt: -1 }).select("lastSyncedAt updatedAt syncBatchId"),
      TallyOutstanding.findOne().sort({ syncedAt: -1, updatedAt: -1 }).select("syncedAt updatedAt syncBatchId"),
      Payment.findOne({ source: /tally/i }).sort({ syncedAt: -1, updatedAt: -1 }).select("syncedAt updatedAt syncBatchId"),
      TallyPartyApproval.countDocuments({ status: "pending" }),
      TallyTransaction.countDocuments({ relationshipLinkStatus: "unlinked" }),
      TallyTransaction.countDocuments({ relationshipLinkStatus: "ambiguous" }),
    ]);
    const latest = [transactions?.lastSyncedAt, transactions?.updatedAt, outstanding?.syncedAt, outstanding?.updatedAt, payments?.syncedAt, payments?.updatedAt]
      .filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0] || null;
    return res.status(200).json({
      success: true,
      status: latest ? "data_available" : "no_sync_data",
      latestDataUpdate: latest,
      datasets: {
        transactionsLastSyncedAt: transactions?.lastSyncedAt || transactions?.updatedAt || null,
        outstandingLastSyncedAt: outstanding?.syncedAt || null,
        paymentsLastSyncedAt: payments?.syncedAt || payments?.updatedAt || null,
      },
      review: { pendingParties, unlinkedTransactions: unmatched, ambiguousTransactions: ambiguous },
      note: "This reflects timestamps stored in MongoDB. It cannot prove that the Tally PC worker is currently online.",
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Failed to load Tally sync status" });
  }
};

const getTallyReviewQueue = async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit || "100", 10) || 100, 1), 250);
    const [transactions, parties] = await Promise.all([
      TallyTransaction.find({ relationshipLinkStatus: { $in: ["unlinked", "ambiguous"] } })
        .sort({ transactionDate: -1 }).limit(limit)
        .select("partyType partyName voucherType voucherNumber transactionDate totalAmount relationshipLinkStatus relationshipLinkReason tallyVoucherIdentity"),
      TallyPartyApproval.find({ status: "pending" }).sort({ createdAt: -1 }).limit(limit)
        .select("tallyName companyName detectedPartyType tallyParent createdAt"),
    ]);
    return res.status(200).json({ success: true, transactions, pendingParties: parties });
  } catch (error) {
    return res.status(500).json({ success: false, message: "Failed to load Tally review queue" });
  }
};

module.exports = { getTallySyncStatus, getTallyReviewQueue };
