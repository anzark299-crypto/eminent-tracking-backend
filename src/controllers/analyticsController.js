const ServiceCycle = require("../models/serviceCycle");
const Invoice = require("../models/invoice");

const numeric = (value) => {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const monthKey = (value) => {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};

const getServiceType = (service) => {
  const type = service?.serviceType?.toString().toLowerCase();
  return type === "hardware" || type === "software" ? type : "uncategorised";
};

const getServiceProfitSummary = async (req, res) => {
  try {
    const cycles = await ServiceCycle.find({ status: { $ne: "cancelled" } })
      .sort({ cycleNumber: -1, createdAt: -1 })
      .populate({
        path: "agreement",
        select: "customer distributor service counterpartAgreement",
        populate: { path: "service", select: "name serviceType" },
      })
      .lean();

    const latestByAgreement = new Map();
    for (const cycle of cycles) {
      const agreementId = cycle.agreement?._id ? String(cycle.agreement._id) : String(cycle.agreement || "");
      if (!agreementId || latestByAgreement.has(agreementId)) continue;
      latestByAgreement.set(agreementId, cycle);
    }

    const serviceTotals = new Map();
    const monthlyTotals = new Map();
    let revenueTotal = 0;
    let costTotal = 0;
    let profitTotal = 0;
    let pricedCycles = 0;
    let incompleteCycles = 0;

    for (const cycle of latestByAgreement.values()) {
      const agreement = cycle.agreement || {};
      // Paired distributor agreements mirror the customer-side cycle. Count
      // the customer side once to avoid double-counting the same relationship.
      if (agreement.distributor && cycle.counterpartCycle) continue;

      const revenue = numeric(cycle.customerAmount);
      const cost = numeric(cycle.distributorAmount);
      if (revenue === null || cost === null) {
        incompleteCycles += 1;
        continue;
      }

      const profit = revenue - cost;
      const service = agreement.service || {};
      const serviceId = service._id ? String(service._id) : "unknown";
      const serviceName = service.name || "Unspecified service";
      const serviceType = getServiceType(service);
      const serviceEntry = serviceTotals.get(serviceId) || {
        serviceId,
        serviceName,
        serviceType,
        revenue: 0,
        cost: 0,
        profit: 0,
        cycles: 0,
      };
      serviceEntry.revenue += revenue;
      serviceEntry.cost += cost;
      serviceEntry.profit += profit;
      serviceEntry.cycles += 1;
      serviceTotals.set(serviceId, serviceEntry);

      const month = monthKey(cycle.startDate);
      if (month) {
        const monthEntry = monthlyTotals.get(month) || { month, revenue: 0, cost: 0, profit: 0 };
        monthEntry.revenue += revenue;
        monthEntry.cost += cost;
        monthEntry.profit += profit;
        monthlyTotals.set(month, monthEntry);
      }

      revenueTotal += revenue;
      costTotal += cost;
      profitTotal += profit;
      pricedCycles += 1;
    }

    const serviceBreakdown = [...serviceTotals.values()]
      .sort((a, b) => b.profit - a.profit)
      .map((item) => ({ ...item, marginPercent: item.revenue > 0 ? (item.profit / item.revenue) * 100 : null }));

    const monthlyTrend = [...monthlyTotals.values()].sort((a, b) => a.month.localeCompare(b.month)).slice(-12);

    return res.status(200).json({
      currency: "INR",
      totals: {
        revenue: revenueTotal,
        cost: costTotal,
        grossProfit: profitTotal,
        marginPercent: revenueTotal > 0 ? (profitTotal / revenueTotal) * 100 : null,
        pricedCycles,
        incompleteCycles,
      },
      serviceBreakdown,
      monthlyTrend,
    });
  } catch (error) {
    console.error("Service profit analytics error:", error);
    return res.status(500).json({ message: "Failed to calculate service profit analytics." });
  }
};


const getMonthlyBusinessReport = async (req, res) => {
  try {
    const year = Number(req.query.year);
    const month = Number(req.query.month);
    if (!Number.isInteger(year) || year < 2000 || year > 2200 ||
        !Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ message: "Provide a valid year and month (1-12)." });
    }

    // Use UTC month boundaries for stored date values; clients display dates in IST.
    const from = new Date(Date.UTC(year, month - 1, 1));
    const to = new Date(Date.UTC(year, month, 1));

    const cycles = await ServiceCycle.find({
      startDate: { $gte: from, $lt: to },
      status: { $ne: "cancelled" },
    }).populate({
      path: "agreement",
      populate: [
        { path: "customer", select: "companyName name" },
        { path: "distributor", select: "companyName name" },
        { path: "service", select: "name serviceType" },
      ],
    }).sort({ startDate: 1 }).lean();

    const invoices = await Invoice.find({
      invoiceDate: { $gte: from, $lt: to },
      status: { $ne: "cancelled" },
    }).populate("customer", "companyName name")
      .populate("distributor", "companyName name")
      .sort({ invoiceDate: 1 }).lean();

    const cycleRows = [];
    let revenue = 0, cost = 0, incomplete = 0;
    const seenRelationshipCycles = new Set();

    for (const cycle of cycles) {
      const agreement = cycle.agreement || {};
      // Count paired customer/distributor relationship only once.
      const counterpartKey = cycle.counterpartCycle
        ? [String(cycle._id), String(cycle.counterpartCycle)].sort().join(":")
        : String(cycle._id);
      if (seenRelationshipCycles.has(counterpartKey)) continue;
      seenRelationshipCycles.add(counterpartKey);

      const selling = numeric(cycle.customerAmount);
      const buying = numeric(cycle.distributorAmount);
      const complete = selling !== null && buying !== null;
      if (complete) { revenue += selling; cost += buying; }
      else incomplete += 1;

      cycleRows.push({
        cycleId: String(cycle._id),
        cycleNumber: cycle.cycleNumber,
        startDate: cycle.startDate,
        endDate: cycle.endDate,
        status: cycle.status,
        customer: agreement.customer?.companyName || agreement.customer?.name || "",
        distributor: agreement.distributor?.companyName || agreement.distributor?.name || "",
        service: agreement.service?.name || "",
        serviceType: getServiceType(agreement.service),
        customerAmount: selling,
        distributorAmount: buying,
        grossProfit: complete ? selling - buying : null,
        marginPercent: complete && selling > 0 ? ((selling - buying) / selling) * 100 : null,
        pricingComplete: complete,
      });
    }

    const invoiceRows = invoices.map((invoice) => {
      const paid = numeric(invoice.tallyPaymentAmount) ??
        (invoice.status === "paid" ? numeric(invoice.amount) : 0) ?? 0;
      return {
        invoiceId: String(invoice._id),
        invoiceNumber: invoice.invoiceNumber,
        invoiceDate: invoice.invoiceDate,
        partyType: invoice.customer ? "customer" : "distributor",
        party: invoice.customer?.companyName || invoice.customer?.name ||
          invoice.distributor?.companyName || invoice.distributor?.name || "",
        amount: numeric(invoice.amount) ?? 0,
        paidAmount: paid,
        outstanding: Math.max(0, (numeric(invoice.amount) ?? 0) - paid),
        status: invoice.status,
        paymentStatus: invoice.tallyPaymentStatus || invoice.status,
      };
    });

    const invoiceTotals = invoiceRows.reduce((a, row) => ({
      invoiced: a.invoiced + row.amount,
      received: a.received + row.paidAmount,
      outstanding: a.outstanding + row.outstanding,
    }), { invoiced: 0, received: 0, outstanding: 0 });

    return res.status(200).json({
      period: { year, month, from, toExclusive: to },
      currency: "INR",
      totals: {
        cycleRevenue: revenue,
        cycleCost: cost,
        grossProfit: revenue - cost,
        marginPercent: revenue > 0 ? ((revenue - cost) / revenue) * 100 : null,
        pricedCycles: cycleRows.filter((r) => r.pricingComplete).length,
        incompleteCycles: incomplete,
        ...invoiceTotals,
      },
      cycles: cycleRows,
      invoices: invoiceRows,
    });
  } catch (error) {
    console.error("Monthly business report error:", error);
    return res.status(500).json({ message: "Failed to generate monthly business report." });
  }
};

module.exports = { getServiceProfitSummary, getMonthlyBusinessReport };
