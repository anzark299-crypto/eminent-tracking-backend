const CustomerService = require("../models/customerService");
const Customer = require("../models/customer");
const Service = require("../models/service");
const Distributor = require("../models/distributor");
const DistributorService = require("../models/distributorService");
const ServiceCycle = require("../models/serviceCycle");
const Activity = require("../models/activity");
const CycleInventory = require("../models/cycleInventory");
const Invoice = require("../models/invoice");
const PurchaseOrder = require("../models/purchaseOrder");
const Quotation = require("../models/quotation");
const TallyTransaction = require("../models/tallyTransaction");
const { parseDateOnly, deriveServiceStatus } = require("../utils/dateOnly");
const { ensureInitialCyclesForAssignment } = require("../services/serviceCycleProvisioningService");

const getLatestCustomerCycle = async (assignmentId) => ServiceCycle.findOne({ customerService: assignmentId })
  .sort({ cycleNumber: -1, createdAt: -1 })
  .lean();

const resolveCounterpartDistributorServiceId = async (customerService) => {
  const distributorId =
    customerService.linkedDistributor?._id ||
    customerService.linkedDistributor;
  const customerId =
    customerService.customer?._id || customerService.customer;
  const serviceId =
    customerService.service?._id || customerService.service;

  if (!distributorId || !customerId || !serviceId) return null;

  const matches = await DistributorService.find({
    distributor: distributorId,
    linkedCustomer: customerId,
    service: serviceId,
  }).select("_id").limit(2).lean();

  return matches.length === 1 ? matches[0]._id : null;
};


// ------------------------------------
// CREATE CUSTOMER SERVICE
// ------------------------------------
const createCustomerService = async (req, res) => {
  try {
    const {
      customer,
      service,
      startDate,
      endDate,
      amount,
      poNumber,
      billingCycle,
      reminderDaysBefore,
      paymentStatus,
      paymentDate,
      linkedDistributor,
    } = req.body;

    // Validate required fields
    if (!customer) {
      return res.status(400).json({
        message: "Customer is required",
      });
    }

    if (!service) {
      return res.status(400).json({
        message: "Service is required",
      });
    }

    if (!startDate) {
      return res.status(400).json({
        message: "Start date is required",
      });
    }

    if (!endDate) {
      return res.status(400).json({
        message: "End date is required",
      });
    }

    if (amount === undefined || amount === null) {
      return res.status(400).json({
        message: "Amount is required",
      });
    }

    // Check customer exists
    const existingCustomer = await Customer.findById(customer);

    if (!existingCustomer) {
      return res.status(404).json({
        message: "Customer not found",
      });
    }

    // Validate optional linked distributor
    if (linkedDistributor) {
      const existingDistributor = await Distributor.findById(linkedDistributor);
      if (!existingDistributor) {
        return res.status(404).json({ message: "Linked distributor not found" });
      }
    }

    // Check service exists
    const existingService = await Service.findById(service);

    if (!existingService) {
      return res.status(404).json({
        message: "Service not found",
      });
    }

    // Validate dates
    const start = parseDateOnly(startDate);
    const end = parseDateOnly(endDate);

    if (!start || !end) {
      return res.status(400).json({
        message: "Invalid service dates",
      });
    }

    if (end <= start) {
      return res.status(400).json({
        message: "End date must be after start date",
      });
    }

    const parsedPaymentDate = paymentDate ? parseDateOnly(paymentDate) : null;
    if (paymentDate && !parsedPaymentDate) {
      return res.status(400).json({ message: "Invalid payment date" });
    }

    // Create customer service
    const customerService = await CustomerService.create({
      customer,
      service,
      linkedDistributor: linkedDistributor || null,
      startDate: start,
      endDate: end,
      status: deriveServiceStatus(end),
      amount,
      poNumber,
      billingCycle,
      reminderDaysBefore,
      paymentStatus,
      paymentDate: parsedPaymentDate,
    });

    // Safely sync the reverse relationship only for a unique match.
    if (linkedDistributor) {
      try {
        const matchingDistributorServices = await DistributorService.find({
          distributor: linkedDistributor,
          service,
        });

        if (matchingDistributorServices.length === 1) {
          const distributorService = matchingDistributorServices[0];
          const existingCustomerId =
            distributorService.linkedCustomer?.toString();

          if (
            !existingCustomerId ||
            existingCustomerId === customer.toString()
          ) {
            distributorService.linkedCustomer = customer;
            await distributorService.save();
          } else {
            console.log(
              "Relationship sync skipped: distributor service belongs to another customer."
            );
          }
        } else {
          console.log(
            "Relationship sync skipped: no unique distributor service match."
          );
        }
      } catch (syncError) {
        console.error(
          "Customer-service reverse relationship sync failed:",
          syncError.message
        );
      }
    }

    // Create the initial service cycle on the server so manual entry and
    // integrations using this endpoint follow the same idempotent path.
    let cycleProvisioning = null;
    try {
      cycleProvisioning = await ensureInitialCyclesForAssignment({
        serviceType: "customer",
        assignmentId: customerService._id,
      });
    } catch (cycleError) {
      // The assignment is already saved. Keep the successful assignment
      // response usable; the cycle GET endpoint retries provisioning safely.
      console.error("Initial customer cycle provisioning warning:", cycleError.message);
      cycleProvisioning = { created: false, warning: cycleError.message };
    }

    // Return populated data
    await customerService.populate("customer");
    await customerService.populate("service");
    await customerService.populate("linkedDistributor");

    // ------------------------------------
    // CREATE ACTIVITY
    // ------------------------------------
    await Activity.create({
      customer: customerService.customer._id,
      type: "service_assigned",
      title: "Service Assigned",
      description: `${customerService.service.name} assigned to customer`,
      customerService: customerService._id,
    });

    res.status(201).json({
      message: "Customer service created successfully",
      customerService,
      cycleProvisioning,
    });
  } catch (error) {
    console.error(
      "Create customer service error:",
      error.message
    );

    res.status(500).json({
      message: "Server error",
    });
  }
};

// ------------------------------------
// GET ALL CUSTOMER SERVICES
// ------------------------------------
const getCustomerServices = async (req, res) => {
  try {
    const customerServices = await CustomerService.find()
      .populate("customer")
      .populate("service")
      .populate("linkedDistributor")
      .sort({ createdAt: -1 });

    res.status(200).json({
      customerServices: await Promise.all(customerServices.map(async (item) => ({
        ...item.toObject(),
        counterpartServiceId:
          await resolveCounterpartDistributorServiceId(item),
        currentCycle: await getLatestCustomerCycle(item._id),
      }))),
    });
  } catch (error) {
    console.error(
      "Get customer services error:",
      error.message
    );

    res.status(500).json({
      message: "Server error",
    });
  }
};

// ------------------------------------
// GET SERVICES FOR ONE CUSTOMER
// ------------------------------------
const getCustomerServicesByCustomer = async (req, res) => {
  try {
    const customerServices = await CustomerService.find({
      customer: req.params.customerId,
    })
      .populate("customer")
      .populate("service")
      .populate("linkedDistributor")
      .sort({ createdAt: -1 });

    res.status(200).json({
      customerServices: await Promise.all(customerServices.map(async (item) => ({
        ...item.toObject(),
        counterpartServiceId:
          await resolveCounterpartDistributorServiceId(item),
        currentCycle: await getLatestCustomerCycle(item._id),
      }))),
    });
  } catch (error) {
    console.error(
      "Get customer services by customer error:",
      error.message
    );

    res.status(500).json({
      message: "Server error",
    });
  }
};

// ------------------------------------
// GET SINGLE CUSTOMER SERVICE
// ------------------------------------
const getCustomerServiceById = async (req, res) => {
  try {
    const customerService = await CustomerService.findById(
      req.params.id
    )
      .populate("customer")
      .populate("service")
      .populate("linkedDistributor");

    if (!customerService) {
      return res.status(404).json({
        message: "Customer service not found",
      });
    }

    res.status(200).json({
      customerService: {
        ...customerService.toObject(),
        counterpartServiceId:
          await resolveCounterpartDistributorServiceId(customerService),
        currentCycle: await getLatestCustomerCycle(customerService._id),
      },
    });
  } catch (error) {
    console.error(
      "Get customer service error:",
      error.message
    );

    res.status(500).json({
      message: "Server error",
    });
  }
};

// ------------------------------------
// UPDATE CUSTOMER SERVICE
// ------------------------------------
const updateCustomerService = async (req, res) => {
  try {
    const customerService = await CustomerService.findById(
      req.params.id
    );

    if (!customerService) {
      return res.status(404).json({
        message: "Customer service not found",
      });
    }

    const previousDistributorId = customerService.linkedDistributor
      ? customerService.linkedDistributor.toString()
      : null;
    const previousCustomerId = customerService.customer.toString();
    const previousServiceId = customerService.service.toString();

    const {
      customer,
      service,
      startDate,
      endDate,
      amount,
      poNumber,
      billingCycle,
      status,
      reminderDaysBefore,
      paymentStatus,
      paymentDate,
      linkedDistributor,
    } = req.body;

    if (customer) {
      const existingCustomer = await Customer.findById(customer);

      if (!existingCustomer) {
        return res.status(404).json({
          message: "Customer not found",
        });
      }

      customerService.customer = customer;
    }

    if (service) {
      const existingService = await Service.findById(service);

      if (!existingService) {
        return res.status(404).json({
          message: "Service not found",
        });
      }

      customerService.service = service;
    }

    // Update optional linked distributor when explicitly provided
    if (linkedDistributor !== undefined) {
      if (linkedDistributor === null || linkedDistributor === "") {
        customerService.linkedDistributor = null;
      } else {
        const existingDistributor = await Distributor.findById(linkedDistributor);

        if (!existingDistributor) {
          return res.status(404).json({
            message: "Linked distributor not found",
          });
        }

        customerService.linkedDistributor = linkedDistributor;
      }
    }

    if (startDate) {
      const parsedStartDate = parseDateOnly(startDate);
      if (!parsedStartDate) {
        return res.status(400).json({ message: "Invalid service start date" });
      }
      customerService.startDate = parsedStartDate;
    }

    if (endDate) {
      const parsedEndDate = parseDateOnly(endDate);
      if (!parsedEndDate) {
        return res.status(400).json({ message: "Invalid service end date" });
      }
      customerService.endDate = parsedEndDate;
    }

    if (amount !== undefined) {
      customerService.amount = amount;
    }

    if (poNumber !== undefined) {
      customerService.poNumber = poNumber;
    }

    if (billingCycle !== undefined) {
      customerService.billingCycle = billingCycle;
    }

    if (status !== undefined && !["active", "expired", "cancelled"].includes(status)) {
      return res.status(400).json({ message: "Invalid customer service status" });
    }

    if (reminderDaysBefore !== undefined) {
      customerService.reminderDaysBefore = reminderDaysBefore;
    }

    // ------------------------------------
    // PAYMENT STATUS
    // ------------------------------------
    if (paymentStatus !== undefined) {
      customerService.paymentStatus = paymentStatus;

      if (paymentStatus === "unpaid") {
        customerService.paymentDate = null;
      }
    }

    if (
      paymentDate !== undefined &&
      paymentStatus !== "unpaid"
    ) {
      customerService.paymentDate =
        paymentDate === null || paymentDate === ""
          ? null
          : parseDateOnly(paymentDate);
      if (paymentDate && !customerService.paymentDate) {
        return res.status(400).json({ message: "Invalid payment date" });
      }
    }

    // Validate dates after updating
    if (
      customerService.endDate <=
      customerService.startDate
    ) {
      return res.status(400).json({
        message: "End date must be after start date",
      });
    }

    customerService.status = deriveServiceStatus(
      customerService.endDate,
      customerService.status,
      status
    );

    await customerService.save();

    // Clear the old reverse link only if it still belongs to this customer.
    const currentDistributorId = customerService.linkedDistributor
      ? customerService.linkedDistributor.toString()
      : null;
    const relationshipChanged =
      previousDistributorId !== currentDistributorId ||
      previousServiceId !== customerService.service.toString() ||
      previousCustomerId !== customerService.customer.toString();

    if (relationshipChanged && previousDistributorId) {
      try {
        const previousMatches = await DistributorService.find({
          distributor: previousDistributorId,
          service: previousServiceId,
        });
        if (previousMatches.length === 1) {
          const previousMatch = previousMatches[0];
          if (previousMatch.linkedCustomer && previousMatch.linkedCustomer.toString() === previousCustomerId) {
            previousMatch.linkedCustomer = null;
            await previousMatch.save();
          }
        }
      } catch (syncError) {
        console.error("Previous relationship cleanup failed:", syncError.message);
      }
    }

    // Safely synchronize the reverse link without changing payment fields.
    const selectedDistributorId = customerService.linkedDistributor
      ? customerService.linkedDistributor.toString()
      : null;
    const customerId = customerService.customer.toString();
    const serviceId = customerService.service.toString();

    if (selectedDistributorId) {
      try {
        const matches = await DistributorService.find({
          distributor: selectedDistributorId,
          service: serviceId,
        });

        if (matches.length === 1) {
          const match = matches[0];
          const existingCustomerId = match.linkedCustomer
            ? match.linkedCustomer.toString()
            : null;

          if (!existingCustomerId || existingCustomerId === customerId) {
            match.linkedCustomer = customerService.customer;
            await match.save();
          }
        } else {
          console.log(
            "Relationship sync skipped: no unique distributor service match."
          );
        }
      } catch (syncError) {
        console.error("Relationship sync failed:", syncError.message);
      }
    }

    await customerService.populate("customer");
    await customerService.populate("service");
    await customerService.populate("linkedDistributor");

    res.status(200).json({
      message: "Customer service updated successfully",
      customerService,
    });
  } catch (error) {
    console.error(
      "Update customer service error:",
      error.message
    );

    res.status(500).json({
      message: "Server error",
    });
  }
};
// ============================================================
// PAYMENT SCHEDULE HELPERS
// ============================================================

const addMonths = (date, months) => {
  const result = new Date(date);

  const originalDay = result.getDate();

  result.setDate(1);
  result.setMonth(result.getMonth() + months);

  const lastDay = new Date(
    result.getFullYear(),
    result.getMonth() + 1,
    0
  ).getDate();

  result.setDate(Math.min(originalDay, lastDay));

  return result;
};

const getFrequencyMonths = (frequency) => {
  switch (frequency) {
    case "monthly":
      return 1;

    case "quarterly":
      return 3;

    case "half_yearly":
      return 6;

    case "yearly":
      return 12;

    default:
      return 0;
  }
};

const generateInstallments = ({
  paymentType,
  installmentAmount,
  numberOfInstallments,
  firstPaymentDueDate,
  installmentFrequency,
}) => {
  if (paymentType !== "installment") {
    return [];
  }

  const count = Number(numberOfInstallments);
  const amount = Number(installmentAmount);
  const months = getFrequencyMonths(installmentFrequency);

  if (
    !count ||
    count < 1 ||
    !amount ||
    amount <= 0 ||
    !firstPaymentDueDate ||
    !months
  ) {
    return [];
  }

  const installments = [];

  for (let i = 0; i < count; i++) {
    const dueDate = addMonths(firstPaymentDueDate, months * i);

    installments.push({
      installmentNumber: i + 1,
      amount,
      dueDate,
      status: "upcoming",
      paymentDate: null,
      invoiceNumber: null,
      invoicePdfUrl: null,
      invoicePdfFileName: null,
      invoicePdfPublicId: null,
    });
  }

  return installments;
};

// ------------------------------------
// DELETE CUSTOMER SERVICE
// ------------------------------------
const deleteCustomerService = async (req, res) => {
  try {
    const customerService = await CustomerService.findById(req.params.id);

    if (!customerService) {
      return res.status(404).json({
        message: "Customer service not found",
      });
    }

    if (customerService.tallyLinkedAutomatically === true) {
      return res.status(409).json({
        message: "Tally-linked services cannot be deleted here.",
      });
    }

    const id = customerService._id;

    const checks = await Promise.all([
      Activity.exists({ customerService: id }),
      CycleInventory.exists({ customerService: id }),
      Invoice.exists({ customerService: id }),
      PurchaseOrder.exists({ customerService: id }),
      Quotation.exists({ customerService: id }),
      ServiceCycle.exists({ customerService: id }),
      TallyTransaction.exists({ customerService: id }),
    ]);

    const dependencies = [
      "activity history",
      "cycle inventory",
      "invoices",
      "purchase orders",
      "quotations",
      "service cycles",
      "Tally transactions",
    ].filter((label, index) => checks[index]);

    if (dependencies.length > 0) {
      return res.status(409).json({
        message: `Cannot delete this customer service because it has linked records: ${dependencies.join(", ")}.`,
        dependencies,
      });
    }

    await customerService.deleteOne();

    return res.status(200).json({
      message: "Customer service deleted successfully",
    });
  } catch (error) {
    console.error("Delete customer service error:", error.message);
    return res.status(500).json({ message: "Server error" });
  }
};

module.exports = {
  createCustomerService,
  getCustomerServices,
  getCustomerServicesByCustomer,
  getCustomerServiceById,
  updateCustomerService,
  deleteCustomerService,
};
