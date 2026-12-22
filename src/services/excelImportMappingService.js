const SOFTWARE_PATTERN = /\b(license|licence|subscription|software|suse|was|mq|rhel|windows|operating system)\b/i;
const EMPTY_VALUES = new Set(["", "-", "?", "N/A", "NA", "NULL"]);

function clean(value) {
  if (value == null) return "";
  return String(value).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function meaningful(value) {
  const text = clean(value);
  return text && !EMPTY_VALUES.has(text.toUpperCase()) ? text : "";
}

function parseAmount(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = clean(value);
  if (!text || EMPTY_VALUES.has(text.toUpperCase())) return null;
  const normalized = text.replace(/[â‚¹,\s]/g, "").replace(/[^0-9.()-]/g, "");
  if (!normalized || normalized === ".") return null;
  const negative = normalized.startsWith("(") && normalized.endsWith(")");
  const number = Number(normalized.replace(/[()]/g, ""));
  if (!Number.isFinite(number)) return null;
  return negative ? -number : number;
}

function dateFrom(record, field) {
  const value = record.normalizedDates?.[field];
  return value || null;
}

function mapWorkbookForImport(parsed) {
  const rows = parsed.preview || [];
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.groupId)) groups.set(row.groupId, []);
    groups.get(row.groupId).push(row);
  }

  const customers = new Map();
  const distributors = new Map();
  const services = [];
  const serviceByName = new Map();
  const serviceAssignments = [];
  const invoices = [];
  const purchaseOrders = [];
  const mappedGroups = [];
  const issues = [];

  for (const [groupId, groupRows] of groups) {
    const parent = groupRows[0];
    const values = parent.values || {};
    const companyName = meaningful(values["Company Name"]);
    const address = meaningful(values.Address);
    const serviceName = meaningful(values["Service Provided"]);
    const distributorName = meaningful(values["PO Issued To"]);
    const invoiceNumber = meaningful(values["Invoice No"]);
    const customerPoNumber = meaningful(values["PO No"]);
    const ourPoNumber = meaningful(values["Our PO No"]);
    const amount = parseAmount(values.Amount);
    const startDate = dateFrom(parent, "Service Start Date");
    const endDate = dateFrom(parent, "Service End Date");
    const invoiceDate = dateFrom(parent, "Invoice Date");
    const customerPoDate = dateFrom(parent, "PO Date");
    const ourPoDate = dateFrom(parent, "PO Date (2)");

    if (companyName) {
      const key = companyName.toLocaleLowerCase();
      const current = customers.get(key) || { companyName, addresses: new Set(), sourceRows: [] };
      if (address) current.addresses.add(address);
      current.sourceRows.push(parent.rowNumber);
      customers.set(key, current);
    } else {
      issues.push({ type: "mapping", severity: "warning", row: parent.rowNumber, message: "Company name is missing; customer cannot be matched or created." });
    }

    if (distributorName) {
      const key = distributorName.toLocaleLowerCase();
      const current = distributors.get(key) || { companyName: distributorName, sourceRows: [] };
      current.sourceRows.push(parent.rowNumber);
      distributors.set(key, current);
    }

    const childItems = groupRows.slice(1).map(row => {
      const child = row.values || {};
      const itemName = meaningful(child["Service Provided"]);
      const serialNumber = meaningful(row.rawFields?.["SN."]);
      const partNumber = meaningful(row.rawFields?.["PART NO."]);
      const software = SOFTWARE_PATTERN.test(itemName) || SOFTWARE_PATTERN.test(partNumber);
      const physical = Boolean(serialNumber || (partNumber && !software));
      return {
        sourceRow: row.rowNumber,
        name: itemName,
        serialNumber: serialNumber || null,
        partNumber: partNumber || null,
        kind: physical ? "asset_candidate" : software ? "software_related_item" : "service_component_review",
        requiresReview: !physical
      };
    }).filter(item => item.name || item.serialNumber || item.partNumber);

    const softwareService = SOFTWARE_PATTERN.test(serviceName);
    let serviceCandidate = null;
    if (serviceName) {
      const serviceKey = serviceName.toLocaleLowerCase();
      serviceCandidate = serviceByName.get(serviceKey);
      if (!serviceCandidate) {
        serviceCandidate = {
          name: serviceName,
          serviceType: softwareService ? "software" : "hardware",
          serviceRole: childItems.length ? "contract" : "standalone",
          sourceRows: [],
        };
        serviceByName.set(serviceKey, serviceCandidate);
        services.push(serviceCandidate);
      } else if (childItems.length) {
        serviceCandidate.serviceRole = "contract";
      }
      serviceCandidate.sourceRows.push(...groupRows.map(row => row.rowNumber));
    }

    let assignmentStatus = "blocked";
    let assignmentReason = "";
    if (!companyName || !serviceName) assignmentReason = "Customer and service are both required.";
    else if (!startDate || !endDate) assignmentReason = "Valid service start and end dates are required.";
    else if (new Date(endDate) <= new Date(startDate)) assignmentReason = "Service end date must be after start date.";
    else if (amount == null || amount < 0) assignmentReason = "Customer billing Amount is missing or invalid.";
    else {
      assignmentStatus = "ready_for_review";
      assignmentReason = "Customer-side assignment fields are present; confirm customer/service matching before import.";
      serviceAssignments.push({ customer: companyName, service: serviceName, address: address || null, startDate, endDate, amount, sourceRow: parent.rowNumber, status: assignmentStatus });
    }

    if (invoiceNumber) {
      const invoice = { invoiceNumber, invoiceDate, amount, customer: companyName || null, service: serviceName || null, sourceRow: parent.rowNumber };
      if (invoiceDate && amount != null && amount >= 0 && companyName && serviceName) invoices.push({ ...invoice, status: "ready_for_review" });
      else invoices.push({ ...invoice, status: "blocked", reason: "Invoice requires invoice number, valid date, non-negative amount, customer and service." });
    }

    if (customerPoNumber || ourPoNumber || distributorName) {
      const po = {
        customerPoNumber: customerPoNumber || null,
        customerPoDate,
        ourPoNumber: ourPoNumber || null,
        ourPoDate,
        poIssuedTo: distributorName || null,
        customer: companyName || null,
        service: serviceName || null,
        sourceRow: parent.rowNumber,
        status: "blocked",
        reason: "PO model requires a PO amount. The workbook Amount is explicitly mapped to customer billing, not distributor purchase cost, so it will not be reused as PO amount."
      };
      purchaseOrders.push(po);
    }

    if (distributorName) {
      issues.push({ type: "mapping", severity: "warning", row: parent.rowNumber, message: `Supplier/distributor "${distributorName}" identified from PO Issued To. Distributor purchase price and purchase date are not provided clearly, so no DistributorService can be created safely.` });
    }
    if (startDate && endDate && new Date(endDate) <= new Date(startDate)) {
      issues.push({ type: "mapping", severity: "error", row: parent.rowNumber, message: "Service end date is not after service start date." });
    }

    mappedGroups.push({
      groupId,
      parentRow: parent.rowNumber,
      sourceRows: groupRows.map(row => row.rowNumber),
      customer: companyName ? { companyName, address: address || null, action: "match_or_create" } : null,
      distributor: distributorName ? { companyName: distributorName, action: "match_or_create_supplier" } : null,
      service: serviceCandidate,
      customerService: { status: assignmentStatus, reason: assignmentReason, address: address || null, startDate, endDate, amount },
      invoice: invoiceNumber ? { invoiceNumber, invoiceDate, amount, status: invoiceDate && amount != null && companyName && serviceName ? "ready_for_review" : "blocked" } : null,
      customerPurchaseOrder: { number: customerPoNumber || null, date: customerPoDate },
      eminentPurchaseOrder: { number: ourPoNumber || null, date: ourPoDate, issuedTo: distributorName || null },
      amountMeaning: "customer_billing_amount",
      childItems
    });
  }

  const serialRows = new Map();
  const invoiceRows = new Map();
  const poRows = new Map();
  for (const group of mappedGroups) {
    for (const child of group.childItems) {
      if (!child.serialNumber) continue;
      const key = child.serialNumber.toLowerCase();
      if (!serialRows.has(key)) serialRows.set(key, []);
      serialRows.get(key).push(child.sourceRow);
    }
    const invoice = group.invoice?.invoiceNumber;
    if (invoice) {
      const key = invoice.toLowerCase();
      if (!invoiceRows.has(key)) invoiceRows.set(key, []);
      invoiceRows.get(key).push(group.parentRow);
    }
    const po = group.customerPurchaseOrder?.number;
    if (po) {
      const key = po.toLowerCase();
      if (!poRows.has(key)) poRows.set(key, []);
      poRows.get(key).push(group.parentRow);
    }
  }
  for (const [serial, sourceRows] of serialRows) {
    if (sourceRows.length > 1) issues.push({ type: "duplicate", severity: "warning", rows: sourceRows, message: `Serial number ${serial} appears more than once in the workbook; asset matching requires review.` });
  }
  for (const [invoice, sourceRows] of invoiceRows) {
    if (sourceRows.length > 1) issues.push({ type: "duplicate", severity: "warning", rows: sourceRows, message: `Invoice number ${invoice} appears more than once in the workbook; do not create duplicate invoices automatically.` });
  }
  for (const [po, sourceRows] of poRows) {
    if (sourceRows.length > 1) issues.push({ type: "duplicate", severity: "warning", rows: sourceRows, message: `Customer PO number ${po} appears on multiple rows; confirm whether these are one shared PO or separate assignments.` });
  }

  const uniqueCustomers = [...customers.values()].map(item => ({
    companyName: item.companyName,
    addresses: [...item.addresses],
    sourceRows: item.sourceRows,
    action: "match_or_create"
  }));
  const uniqueDistributors = [...distributors.values()].map(item => ({ ...item, action: "match_or_create_supplier" }));
  for (const customer of uniqueCustomers) {
    if (customer.addresses.length > 1) {
      issues.push({ type: "mapping", severity: "warning", rows: customer.sourceRows, message: `Customer "${customer.companyName}" has multiple addresses in the workbook. Confirm the correct address before updating an existing customer.` });
    }
  }

  return {
    mappingVersion: 1,
    rules: {
      amount: "Customer-side billing/invoice amount only; never distributor purchase price or PO amount.",
      poIssuedTo: "Distributor/supplier receiving Eminent's PO.",
      poDate: "First PO Date belongs to customer PO; second PO Date belongs to Eminent's own PO.",
      mergedRows: "Parent service remains one Service; child physical equipment is Asset/Cycle Inventory candidate; software and ambiguous child rows remain review items."
    },
    entities: { customers: uniqueCustomers, distributors: uniqueDistributors, services },
    candidates: { customerServices: serviceAssignments, invoices, purchaseOrders, distributorServices: [] },
    groups: mappedGroups,
    issues,
    summary: {
      customerCandidates: uniqueCustomers.length,
      distributorCandidates: uniqueDistributors.length,
      serviceCandidates: services.length,
      equipmentCandidates: mappedGroups.reduce((n, group) => n + group.childItems.filter(x => x.kind === "asset_candidate").length, 0),
      softwareRelatedItems: mappedGroups.reduce((n, group) => n + group.childItems.filter(x => x.kind === "software_related_item").length, 0),
      customerServiceReadyForReview: serviceAssignments.length,
      invoiceReadyForReview: invoices.filter(x => x.status === "ready_for_review").length,
      invoiceBlocked: invoices.filter(x => x.status === "blocked").length,
      purchaseOrdersBlocked: purchaseOrders.length,
      distributorServicesBlocked: uniqueDistributors.length,
      warningCount: issues.filter(issue => issue.severity === "warning").length
    }
  };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}


function exactRegex(value) {
  return { $regex: `^${escapeRegex(String(value).trim())}$`, $options: "i" };
}

function setDependentMatch(item, matches, contextAvailable) {
  if (!contextAvailable) {
    item.match = {
      status: "needs_manual_review",
      reason: "Existing record ownership could not be verified."
    };
  } else if (matches.length === 1) {
    item.match = { status: "matched", id: String(matches[0]._id) };
  } else if (matches.length > 1) {
    item.match = { status: "ambiguous", count: matches.length };
  } else {
    item.match = { status: "create_candidate" };
  }
}

function addReviewIssue(mapping, type, message, sourceRows) {
  mapping.issues.push({
    type,
    severity: "warning",
    message,
    sourceRows: sourceRows || []
  });
}
async function attachExistingRecordMatches(mapping) {
  const Customer = require("../models/customer");
  const Distributor = require("../models/distributor");
  const Service = require("../models/service");
  const Asset = require("../models/asset");
  const Invoice = require("../models/invoice");
  const PurchaseOrder = require("../models/purchaseOrder");

  const exactRegex = value =>
    new RegExp(`^${String(value).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");

  const loadExactMatches = async (Model, field, values) => {
    const unique = [...new Set(
      values.filter(Boolean).map(value => String(value).trim())
    )];

    const matches = new Map();

    for (const value of unique) {
      const documents = await Model.find({
        [field]: exactRegex(value)
      }).select(`_id ${field}`).limit(1000).lean();

      matches.set(value.toLowerCase(), documents);
    }

    return matches;
  };

  const setEntityMatch = (item, matchMap, value) => {
    const matches = matchMap.get(String(value || "").trim().toLowerCase()) || [];

    item.match = matches.length === 1
      ? { status: "matched", id: String(matches[0]._id) }
      : matches.length > 1
        ? { status: "ambiguous", count: matches.length }
        : { status: "create_candidate" };
  };

  const setDependentMatch = (item, matches, contextAvailable) => {
    if (!contextAvailable) {
      item.match = {
        status: "needs_manual_review",
        reason: "Existing ownership context could not be confirmed."
      };
    } else if (matches.length === 1) {
      item.match = { status: "matched", id: String(matches[0]._id) };
    } else if (matches.length > 1) {
      item.match = { status: "ambiguous", count: matches.length };
    } else {
      item.match = { status: "create_candidate" };
    }
  };

  const customerMatches = await loadExactMatches(
    Customer, "companyName",
    mapping.entities.customers.map(item => item.companyName)
  );

  const distributorMatches = await loadExactMatches(
    Distributor, "companyName",
    mapping.entities.distributors.map(item => item.companyName)
  );

  const serviceMatches = await loadExactMatches(
    Service, "name",
    mapping.entities.services.map(item => item.name)
  );

  for (const item of mapping.entities.customers) {
    setEntityMatch(item, customerMatches, item.companyName);
  }

  for (const item of mapping.entities.distributors) {
    setEntityMatch(item, distributorMatches, item.companyName);
  }

  for (const item of mapping.entities.services) {
    setEntityMatch(item, serviceMatches, item.name);
  }

  const customerByName = new Map(
    mapping.entities.customers.map(item => [
      item.companyName.toLowerCase(), item
    ])
  );

  const distributorByName = new Map(
    mapping.entities.distributors.map(item => [
      item.companyName.toLowerCase(), item
    ])
  );

  const serviceByName = new Map(
    mapping.entities.services.map(item => [
      item.name.toLowerCase(), item
    ])
  );


  for (const group of mapping.groups) {
    const customer = group.customer
      ? customerByName.get(group.customer.companyName.toLowerCase())
      : null;

    const service = group.service
      ? serviceByName.get(group.service.name.toLowerCase())
      : null;

    const distributor = group.distributor
      ? distributorByName.get(group.distributor.companyName.toLowerCase())
      : null;

    group.customerMatch = customer?.match || null;
    group.serviceMatch = service?.match || null;
    group.distributorMatch = distributor?.match || null;

    const customerId =
      customer?.match?.status === "matched" ? customer.match.id : null;

    const serviceId =
      service?.match?.status === "matched" ? service.match.id : null;

    const distributorId =
      distributor?.match?.status === "matched" ? distributor.match.id : null;

    const customerContextAvailable = Boolean(customerId);
    const assetContextAvailable = Boolean(customerId && serviceId);

    // Assets: serial number must match within the confirmed customer AND service.
    for (const child of group.childItems || []) {
      if (!child.serialNumber) continue;

      if (!assetContextAvailable) {
        setDependentMatch(child, [], false);
        continue;
      }

      const matches = await Asset.find({
        serialNumber: exactRegex(child.serialNumber),
        customer: customerId,
        service: serviceId
      }).select("_id serialNumber customer service").limit(1000).lean();

      setDependentMatch(child, matches, true);
    }

    // Invoices: customer-side invoice number, scoped to the confirmed customer.
    if (group.invoice?.invoiceNumber) {
      if (!customerContextAvailable) {
        setDependentMatch(group.invoice, [], false);
      } else {
        const matches = await Invoice.find({
          invoiceNumber: exactRegex(group.invoice.invoiceNumber),
          customer: customerId,
          distributor: null
        }).select("_id invoiceNumber customer").limit(1000).lean();

        setDependentMatch(group.invoice, matches, true);
      }

      const invoiceCandidate = mapping.candidates.invoices.find(
        item => item.sourceRow === group.parentRow
      );

      if (invoiceCandidate) {
        invoiceCandidate.match = group.invoice.match;
      }
    }

    // Customer PO: match the primary PO number within the confirmed customer.
    // Verify Eminent's internal PO number and supplier text when supplied.
    const po = mapping.candidates.purchaseOrders.find(
      item => item.sourceRow === group.parentRow
    );

    if (po?.customerPoNumber) {
      if (!customerContextAvailable) {
        setDependentMatch(po, [], false);
      } else {
        const rawMatches = await PurchaseOrder.find({
          poNumber: exactRegex(po.customerPoNumber),
          customer: customerId,
          distributor: null
        }).select(
          "_id poNumber ourPoNumber poIssuedTo customer"
        ).limit(1000).lean();

        const verifiedMatches = rawMatches.filter(existing => {
          const sameOurPo = !po.ourPoNumber ||
            String(existing.ourPoNumber || "").trim().toLowerCase() ===
            String(po.ourPoNumber).trim().toLowerCase();

          const sameSupplier = !po.poIssuedTo ||
            String(existing.poIssuedTo || "").trim().toLowerCase() ===
            String(po.poIssuedTo).trim().toLowerCase();

          return sameOurPo && sameSupplier;
        });

        if (rawMatches.length > 0 && verifiedMatches.length === 0) {
          po.match = {
            status: "needs_manual_review",
            reason: "PO number exists for this customer, but internal PO number or supplier reference does not match."
          };
        } else {
          setDependentMatch(po, verifiedMatches, true);
        }
      }

      group.customerPurchaseOrder.match = po.match;
      group.eminentPurchaseOrder.match = po.match;
    } else if (po) {
      po.match = {
        status: "needs_manual_review",
        reason: "Customer PO number is missing; no existing PO can be safely matched."
      };
      group.customerPurchaseOrder.match = po.match;
      group.eminentPurchaseOrder.match = po.match;
    }

    const dependentItems = [
      ...(group.childItems || []).filter(item => item.serialNumber),
      ...(group.invoice ? [group.invoice] : []),
      ...(po ? [po] : [])
    ];

    const requiresReview = [
      group.customerMatch,
      group.serviceMatch,
      group.distributorMatch,
      ...dependentItems.map(item => item.match)
    ].some(match =>
      match?.status === "ambiguous" ||
      match?.status === "needs_manual_review"
    );

    group.requiresManualMatch = Boolean(requiresReview);

    if (requiresReview) {
      addReviewIssue( 
        mapping,
        "manual_match_required",
        "One or more records need manual ownership or duplicate-match review. No automatic link will be made.",
        group.sourceRows
      );
    }
  }

  mapping.summary.existingCustomersMatched =
    mapping.entities.customers.filter(x => x.match?.status === "matched").length;

  mapping.summary.newCustomerCandidates =
    mapping.entities.customers.filter(x => x.match?.status === "create_candidate").length;

  mapping.summary.ambiguousCustomers =
    mapping.entities.customers.filter(x => x.match?.status === "ambiguous").length;

  mapping.summary.existingDistributorsMatched =
    mapping.entities.distributors.filter(x => x.match?.status === "matched").length;

  mapping.summary.newDistributorCandidates =
    mapping.entities.distributors.filter(x => x.match?.status === "create_candidate").length;

  mapping.summary.ambiguousDistributors =
    mapping.entities.distributors.filter(x => x.match?.status === "ambiguous").length;

  mapping.summary.existingServicesMatched =
    mapping.entities.services.filter(x => x.match?.status === "matched").length;

  mapping.summary.newServiceCandidates =
    mapping.entities.services.filter(x => x.match?.status === "create_candidate").length;

  mapping.summary.ambiguousServices =
    mapping.entities.services.filter(x => x.match?.status === "ambiguous").length;

  mapping.summary.existingAssetsMatched =
    mapping.groups.reduce((total, group) =>
      total + (group.childItems || []).filter(
        item => item.match?.status === "matched"
      ).length, 0);

  mapping.summary.existingInvoicesMatched =
    mapping.groups.filter(group =>
      group.invoice?.match?.status === "matched"
    ).length;

  mapping.summary.existingPurchaseOrdersMatched =
    mapping.candidates.purchaseOrders.filter(
      item => item.match?.status === "matched"
    ).length;

  for (const [label, items] of [
    ["customer", mapping.entities.customers],
    ["supplier", mapping.entities.distributors],
    ["service", mapping.entities.services]
  ]) {
    for (const item of items.filter(
      value => value.match?.status === "ambiguous"
    )) {
      mapping.issues.push({
        type: "duplicate_match",
        severity: "error",
        message: `More than one existing ${label} matches "${item.companyName || item.name}". Manual selection is required; no automatic link will be made.`,
        sourceRows: item.sourceRows || []
      });
    }
  }

  mapping.summary.warningCount = mapping.issues.filter(issue => issue.severity === "warning").length;
  return mapping;
}
module.exports = { mapWorkbookForImport, parseAmount, attachExistingRecordMatches };












