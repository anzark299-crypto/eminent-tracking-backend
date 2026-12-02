const Service = require("../models/service");

// ------------------------------------
// CREATE SERVICE
// ------------------------------------
const createService = async (req, res) => {
  try {
    const {
      name,
      description,
      oem,
      category,
      serviceType,
      unit,
      parentService,
      serviceRole,
      sourceSystem,
      tallyStockItemName,
    } = req.body;

    if (!name) {
      return res.status(400).json({
        message: "Service name is required",
      });
    }

    const service = await Service.create({
      name,
      description,
      oem,
      category,
      serviceType,
      unit,
      parentService: parentService || null,
      serviceRole: serviceRole || (parentService ? "equipment" : "standalone"),
      sourceSystem: sourceSystem || "manual",
      tallyStockItemName: tallyStockItemName || "",
    });

    res.status(201).json({
      message: "Service created successfully",
      service,
    });
  } catch (error) {
    console.error("Create service error:", error.message);

    res.status(500).json({
      message: "Server error",
    });
  }
};

// ------------------------------------
// GET ALL SERVICES
// ------------------------------------
const getServices = async (req, res) => {
  try {
    const services = await Service.find().populate("parentService", "name serviceRole").sort({ createdAt: -1 });

    res.status(200).json({
      services,
    });
  } catch (error) {
    console.error("Get services error:", error.message);

    res.status(500).json({
      message: "Server error",
    });
  }
};

// ------------------------------------
// GET SINGLE SERVICE
// ------------------------------------
const getServiceById = async (req, res) => {
  try {
    const service = await Service.findById(req.params.id).populate("parentService", "name serviceRole");

    if (!service) {
      return res.status(404).json({
        message: "Service not found",
      });
    }

    res.status(200).json({
      service,
    });
  } catch (error) {
    console.error("Get service error:", error.message);

    res.status(500).json({
      message: "Server error",
    });
  }
};

// ------------------------------------
// GET SERVICE HIERARCHY (read-only)
// ------------------------------------
const getServiceTree = async (req, res) => {
  try {
    const root = await Service.findById(req.params.id).populate("parentService", "name serviceRole");
    if (!root) return res.status(404).json({ message: "Service not found" });
    const rootId = root.parentService?._id || root._id;
    const rootService = root.parentService
      ? await Service.findById(rootId).populate("parentService", "name serviceRole")
      : root;
    const children = await Service.find({ parentService: rootId }).sort({ name: 1 });
    return res.status(200).json({ success: true, service: rootService, children });
  } catch (error) {
    return res.status(500).json({ message: "Failed to load service hierarchy" });
  }
};

// ------------------------------------
// UPDATE SERVICE
// ------------------------------------
const updateService = async (req, res) => {
  try {
    const service = await Service.findById(req.params.id);

    if (!service) {
      return res.status(404).json({
        message: "Service not found",
      });
    }

    const {
      name,
      description,
      oem,
      category,
      serviceType,
      unit,
      status,
      parentService,
      serviceRole,
      sourceSystem,
      tallyStockItemName,
    } = req.body;

    service.name = name ?? service.name;
    service.description = description ?? service.description;
    service.oem = oem ?? service.oem;
    service.category = category ?? service.category;
    service.serviceType = serviceType ?? service.serviceType;
    service.unit = unit ?? service.unit;
    if (parentService !== undefined) {
      if (parentService && String(parentService) === String(service._id)) {
        return res.status(400).json({ message: "A service cannot be its own parent" });
      }
      if (parentService) {
        const parent = await Service.findById(parentService);
        if (!parent) return res.status(400).json({ message: "Parent service not found" });
        if (parent.parentService) return res.status(400).json({ message: "Equipment can only be linked directly under a top-level service" });
        const serviceHasChildren = await Service.exists({ parentService: service._id });
        if (serviceHasChildren) return res.status(400).json({ message: "A parent service with linked equipment cannot become a child" });
      }
      service.parentService = parentService || null;
    }
    service.serviceRole = serviceRole ?? (service.parentService ? "equipment" : service.serviceRole);
    service.sourceSystem = sourceSystem ?? service.sourceSystem;
    service.tallyStockItemName = tallyStockItemName ?? service.tallyStockItemName;
    service.status = status ?? service.status;

    await service.save();

    res.status(200).json({
      message: "Service updated successfully",
      service,
    });
  } catch (error) {
    console.error("Update service error:", error.message);

    res.status(500).json({
      message: "Server error",
    });
  }
};

// ------------------------------------
// DELETE SERVICE
// ------------------------------------
const deleteService = async (req, res) => {
  try {
    const service = await Service.findById(req.params.id);

    if (!service) {
      return res.status(404).json({
        message: "Service not found",
      });
    }

    const childCount = await Service.countDocuments({ parentService: service._id });
    if (childCount > 0) {
      return res.status(409).json({
        message: "Unlink or reassign covered equipment before deleting this parent service",
      });
    }

    await service.deleteOne();

    res.status(200).json({
      message: "Service deleted successfully",
    });
  } catch (error) {
    console.error("Delete service error:", error.message);

    res.status(500).json({
      message: "Server error",
    });
  }
};

module.exports = {
  createService,
  getServices,
  getServiceById,
  getServiceTree,
  updateService,
  deleteService,
};
