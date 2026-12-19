const ServiceAgreement = require("../models/serviceAgreement");
const ServiceCycle = require("../models/serviceCycle");
const CustomerService = require("../models/customerService");
const DistributorService = require("../models/distributorService");
const { getISTDateString } = require("../utils/dateOnly");

const idOf = (value) => value?._id ? String(value._id) : value ? String(value) : null;
const sameId = (left, right) => Boolean(left && right && idOf(left) === idOf(right));

function cycleStatus(startDate, endDate) {
  const today = getISTDateString(new Date());
  const start = getISTDateString(startDate);
  const end = getISTDateString(endDate);
  if (!start || !end || !today) return "draft";
  if (start > today) return "draft";
  if (end < today) return "expired";
  return "active";
}

async function findOrCreateAgreement({ customer, distributor, service }) {
  const query = customer
    ? { customer, service }
    : { distributor, service };
  const matches = await ServiceAgreement.find(query).sort({ createdAt: 1 }).limit(2);
  if (matches.length > 1) {
    throw new Error("Multiple service agreements already exist for this party and service; automatic cycle creation was stopped to protect history.");
  }
  if (matches.length === 1) return matches[0];
  return ServiceAgreement.create({
    customer: customer || null,
    distributor: distributor || null,
    service,
    title: "Service Contract",
    status: "active",
  });
}

async function findOrCreateInitialCycle({ agreement, customerService, distributorService }) {
  const cycles = await ServiceCycle.find({ agreement: agreement._id })
    .sort({ cycleNumber: 1 })
    .limit(2);
  if (cycles.length) {
    const initial = cycles.find((item) => item.cycleNumber === 1) || cycles[0];
    let changed = false;
    // Backfill missing commercial values only when no renewal exists. Never
    // rewrite historical cycle values from mutable assignment records.
    if (cycles.length === 1 && initial.cycleNumber === 1) {
      if (agreement.customer && customerService && initial.customerAmount == null) {
        initial.customerAmount = Number(customerService.amount);
        changed = true;
      }
      if (agreement.distributor && distributorService && initial.distributorAmount == null) {
        const cost = Number(distributorService.totalPayableAmount ?? (Number(distributorService.purchasePrice || 0) * Number(distributorService.quantity || 1)));
        if (Number.isFinite(cost)) { initial.distributorAmount = cost; changed = true; }
      }
    }
    if (agreement.customer && customerService && !sameId(initial.customerService, customerService._id)) {
      initial.customerService = customerService._id;
      changed = true;
    }
    if (agreement.distributor && distributorService && !sameId(initial.distributorService, distributorService._id)) {
      initial.distributorService = distributorService._id;
      changed = true;
    }
    if (changed) await initial.save();
    return initial;
  }

  const customerAssignment = customerService || null;
  const distributorAssignment = distributorService || null;
  const startDate = customerAssignment?.startDate || distributorAssignment?.serviceStartDate;
  const endDate = customerAssignment?.endDate || distributorAssignment?.serviceEndDate;
  if (!startDate || !endDate || new Date(endDate) <= new Date(startDate)) {
    throw new Error("A valid service start and end date are required before the initial cycle can be created.");
  }

  const distributorAmount = distributorAssignment
    ? Number(distributorAssignment.totalPayableAmount ?? (
        Number(distributorAssignment.purchasePrice || 0) * Number(distributorAssignment.quantity || 1)
      ))
    : null;

  return ServiceCycle.create({
    agreement: agreement._id,
    cycleNumber: 1,
    cycleType: "initial",
    startDate,
    endDate,
    customerAmount: customerAssignment ? Number(customerAssignment.amount) : null,
    distributorAmount: distributorAssignment && Number.isFinite(distributorAmount) ? distributorAmount : null,
    currency: "INR",
    status: cycleStatus(startDate, endDate),
    customerService: agreement.customer ? (customerAssignment?._id || null) : null,
    distributorService: agreement.distributor ? (distributorAssignment?._id || null) : null,
    notes: "Automatically created with the service assignment.",
  });
}

async function ensureInitialCyclesForAssignment({ serviceType, assignmentId }) {
  if (!assignmentId || !["customer", "distributor"].includes(serviceType)) {
    throw new Error("A valid service type and assignment ID are required.");
  }

  const isCustomer = serviceType === "customer";
  const ownAssignment = await (isCustomer ? CustomerService : DistributorService).findById(assignmentId);
  if (!ownAssignment) throw new Error("Service assignment not found.");

  let customerService = isCustomer ? ownAssignment : null;
  let distributorService = isCustomer ? null : ownAssignment;

  const linkedParty = isCustomer ? ownAssignment.linkedDistributor : ownAssignment.linkedCustomer;
  if (linkedParty) {
    const query = isCustomer
      ? {
          distributor: linkedParty,
          linkedCustomer: ownAssignment.customer,
          service: ownAssignment.service,
        }
      : {
          customer: linkedParty,
          linkedDistributor: ownAssignment.distributor,
          service: ownAssignment.service,
        };
    const matches = await (isCustomer ? DistributorService : CustomerService).find(query).limit(2);
    if (matches.length === 1) {
      if (isCustomer) distributorService = matches[0];
      else customerService = matches[0];
    }
  }

  const customerId = customerService?.customer || null;
  const distributorId = distributorService?.distributor || null;
  const serviceId = ownAssignment.service;

  const ownAgreement = await findOrCreateAgreement({
    customer: isCustomer ? ownAssignment.customer : null,
    distributor: isCustomer ? null : ownAssignment.distributor,
    service: serviceId,
  });
  const ownCycle = await findOrCreateInitialCycle({
    agreement: ownAgreement,
    customerService,
    distributorService,
  });

  let counterpartAgreement = null;
  let counterpartCycle = null;
  if (customerService && distributorService) {
    if (!sameId(customerService.linkedDistributor, distributorService.distributor) ||
        !sameId(distributorService.linkedCustomer, customerService.customer) ||
        !sameId(customerService.service, distributorService.service)) {
      return { created: false, paired: false, cycle: ownCycle, reason: "Counterpart assignments are not mutually linked." };
    }

    counterpartAgreement = await findOrCreateAgreement({
      customer: isCustomer ? null : customerService.customer,
      distributor: isCustomer ? distributorService.distributor : null,
      service: serviceId,
    });
    counterpartCycle = await findOrCreateInitialCycle({
      agreement: counterpartAgreement,
      customerService,
      distributorService,
    });

    const existingOwnCounterpart = idOf(ownAgreement.counterpartAgreement);
    const existingCounterpart = idOf(counterpartAgreement.counterpartAgreement);
    const existingCycleCounterpart = idOf(ownCycle.counterpartCycle);
    const existingCounterpartCycle = idOf(counterpartCycle.counterpartCycle);

    if ((existingOwnCounterpart && existingOwnCounterpart !== idOf(counterpartAgreement)) ||
        (existingCounterpart && existingCounterpart !== idOf(ownAgreement)) ||
        (existingCycleCounterpart && existingCycleCounterpart !== idOf(counterpartCycle)) ||
        (existingCounterpartCycle && existingCounterpartCycle !== idOf(ownCycle))) {
      throw new Error("Existing counterpart links conflict with this service relationship. No links were overwritten.");
    }

    let agreementsChanged = false;
    if (!existingOwnCounterpart) { ownAgreement.counterpartAgreement = counterpartAgreement._id; agreementsChanged = true; }
    if (!existingCounterpart) { counterpartAgreement.counterpartAgreement = ownAgreement._id; agreementsChanged = true; }
    if (agreementsChanged) await Promise.all([ownAgreement.save(), counterpartAgreement.save()]);

    let cyclesChanged = false;
    if (!existingCycleCounterpart) { ownCycle.counterpartCycle = counterpartCycle._id; cyclesChanged = true; }
    if (!existingCounterpartCycle) { counterpartCycle.counterpartCycle = ownCycle._id; cyclesChanged = true; }
    const ownIsCustomer = Boolean(ownAgreement.customer);
    if (ownIsCustomer && !sameId(ownCycle.customerService, customerService._id)) {
      ownCycle.customerService = customerService._id;
      cyclesChanged = true;
    }
    if (!ownIsCustomer && !sameId(ownCycle.distributorService, distributorService._id)) {
      ownCycle.distributorService = distributorService._id;
      cyclesChanged = true;
    }
    const counterpartIsCustomer = Boolean(counterpartAgreement.customer);
    if (counterpartIsCustomer && !sameId(counterpartCycle.customerService, customerService._id)) {
      counterpartCycle.customerService = customerService._id;
      cyclesChanged = true;
    }
    if (!counterpartIsCustomer && !sameId(counterpartCycle.distributorService, distributorService._id)) {
      counterpartCycle.distributorService = distributorService._id;
      cyclesChanged = true;
    }
    if (cyclesChanged) await Promise.all([ownCycle.save(), counterpartCycle.save()]);
  }

  return {
    created: true,
    paired: Boolean(counterpartCycle),
    agreement: ownAgreement,
    cycle: ownCycle,
    counterpartAgreement,
    counterpartCycle,
    customerId: idOf(customerId),
    distributorId: idOf(distributorId),
  };
}

module.exports = { ensureInitialCyclesForAssignment };
