
const Staff = require("../models/Staff");
const Service = require("../models/Service");
const Salon = require("../models/Salon");
const { randomUUID } = require("crypto");
const { Readable } = require("stream");
const { getMedia } = require("../config/cloudinary");
const { enqueueCloudinaryCleanup } = require("../services/cloudinaryCleanup");

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const categoryRegexPattern = (value) => value.split(/\s+/).map(escapeRegex).join("\\s+");

const normalizeServiceCategory = async (salonId, category) => {
  const normalized = String(category || "").trim().replace(/\s+/g, " ");
  const existing = await Service.findOne({
    salon: salonId,
    category: { $regex: `^${categoryRegexPattern(normalized)}$`, $options: "i" },
  })
    .sort({ createdAt: 1 })
    .select("category")
    .lean();

  return existing?.category || normalized;
};

const uniqueCategoryLabels = (categories) => Array.from(
  new Map(
    categories
      .filter((category) => typeof category === "string" && category.trim())
      .map((category) => {
        const label = category.trim().replace(/\s+/g, " ");
        return [label.toLocaleLowerCase(), label];
      })
  ).values()
);

const uploadServiceImage = (file) => {
  const cloudinary = getMedia();

  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: "salonsathi/services",
        public_id: randomUUID(),
        resource_type: "image",
        allowed_formats: ["jpg", "jpeg", "png", "webp"],
      },
      (error, result) => {
        if (error || !result) {
          const uploadError = new Error("Cloudinary upload failed.");
          uploadError.code = "CLOUDINARY_UPLOAD_FAILED";
          return reject(uploadError);
        }
        resolve({ imageUrl: result.secure_url, imagePublicId: result.public_id });
      }
    );

    const source = Readable.from(file.buffer);
    source.on("error", reject);
    source.pipe(uploadStream);
  });
};

const cleanupUploadedImage = async (image) => {
  if (!image?.imagePublicId) return;
  await enqueueCloudinaryCleanup(image.imagePublicId);
};

const imageUploadFailed = (error) =>
  error.code === "CLOUDINARY_UPLOAD_FAILED" || error.code === "CLOUDINARY_NOT_CONFIGURED";

// Create a new service
const createService = async (req, res) => {
  let uploadedImage;
  try {
    // Find salon belonging to logged-in owner
    const salon = await Salon.findOne({
      owner: req.userId,
    }).select("_id isProfileComplete onboardingCompleted").lean();

    if (!salon) {
      return res.status(404).json({
        success: false,
        message: "Salon profile not found",
      });
    }

    if (req.file) uploadedImage = await uploadServiceImage(req.file);
    const category = await normalizeServiceCategory(salon._id, req.body.category);

    const fields = {
      ...req.body,
      category,
      salon: salon._id,
      ...(uploadedImage || {}),
    };
    // Commit the first service and setup completion together for incomplete salons.
    const service = Salon.hasCompletedOnboarding(salon)
      ? await Service.create(fields)
      : await Salon.db.transaction(async (session) => {
        const ownedSalon = await Salon.findOneAndUpdate(
          { _id: salon._id, owner: req.userId },
          { $set: { onboardingCompleted: true } },
          { session, timestamps: false },
        );
        if (!ownedSalon) return null;
        const [created] = await Service.create([fields], { session });
        return created;
      }, { readPreference: "primary", writeConcern: { w: "majority" } });

    if (!service) {
      await cleanupUploadedImage(uploadedImage);
      return res.status(409).json({ success: false, message: "Salon setup changed. Reload and try again." });
    }

    return res.status(201).json({
      success: true,
      message: "Service created successfully",
      service,
    });
  } catch (error) {
    await cleanupUploadedImage(uploadedImage);
    if (imageUploadFailed(error)) {
      return res.status(502).json({
        success: false,
        message: "Unable to upload service image. Please try again.",
      });
    }
    const errorCode = Number.isInteger(error?.code) || (typeof error?.code === "string" && /^[A-Z0-9_]{1,64}$/.test(error.code))
      ? error.code : undefined;
    const errorName = typeof error?.name === "string" && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name)
      ? error.name : "Error";
    const codeName = typeof error?.codeName === "string" && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.codeName)
      ? error.codeName : undefined;
    console.error("Create service error.", {
      name: errorName,
      ...(errorCode !== undefined && { code: errorCode }),
      ...(codeName && { codeName }),
      message: codeName === "IllegalOperation"
        ? "MongoDB rejected a transaction; use a replica set or mongos."
        : `${errorName} while creating service.`,
    });

    return res.status(500).json({
      success: false,
      message: "Server error while creating service",
    });
  }
};

// Get all services belonging to logged-in owner's salon
const getServices = async (req, res) => {
  try {
    const salon = await Salon.findOne({
      owner: req.userId,
    });

    if (!salon) {
      return res.status(404).json({
        success: false,
        message: "Salon profile not found",
      });
    }

    const services = await Service.find({
      salon: salon._id,
    }).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: services.length,
      services,
    });
  } catch (error) {
    console.error("Get services error.");

    return res.status(500).json({
      success: false,
      message: "Server error while fetching services",
    });
  }
};

// Get one service
const getServiceById = async (req, res) => {
  try {
    const salon = await Salon.findOne({
      owner: req.userId,
    });

    if (!salon) {
      return res.status(404).json({
        success: false,
        message: "Salon profile not found",
      });
    }

    const service = await Service.findOne({
      _id: req.params.id,
      salon: salon._id,
    });

    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    return res.status(200).json({
      success: true,
      service,
    });
  } catch (error) {
    console.error("Get service error.");

    return res.status(500).json({
      success: false,
      message: "Server error while fetching service",
    });
  }
};

// List available services with their salon details for the customer catalogue.
const getServiceCatalogue = async (req, res) => {
  try {
    const filter = {
      isAvailable: true,
      isArchived: { $ne: true },
    };
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const category = typeof req.query.category === "string"
      ? req.query.category.trim().replace(/\s+/g, " ").slice(0, 100)
      : "";

    if (search) {
      const searchRegex = { $regex: escapeRegex(search), $options: "i" };
      filter.$or = [
        { name: searchRegex },
        { category: searchRegex },
        { description: searchRegex },
      ];
    }
    if (category) {
      filter.category = { $regex: `^${categoryRegexPattern(category)}$`, $options: "i" };
    }

    const [services, categories] = await Promise.all([
      Service.find(filter)
      .populate("salon", "salonName address.city")
        .sort({ createdAt: -1 }),
      Service.distinct("category", {
        isAvailable: true,
        isArchived: { $ne: true },
      }),
    ]);

    let staffByService;
    if (req.query.includeStaff === "true") {
      try {
        const salons = new Map(services.map(service => [String(service._id), String(service.salon?._id)]));
        const members = await Staff.find({
          status: "active", assignedServices: { $in: services.map(service => service._id) },
        }).select("_id name position salon assignedServices").lean();
        staffByService = Object.fromEntries(services.map(service => [service._id, []]));
        for (const member of members) {
          for (const id of member.assignedServices) {
            if (salons.get(String(id)) === String(member.salon)) {
              staffByService[id].push({ _id: member._id, name: member.name, position: member.position });
            }
          }
        }
      } catch {
        // The individual service lookup remains available if the batch read fails.
        staffByService = undefined;
      }
    }

    return res.status(200).json({
      success: true,
      count: services.length,
      ...(staffByService && { staffByService }),
      categories: uniqueCategoryLabels(categories),
      services,
    });
  } catch (error) {
    console.error("Get service catalogue error.");
    return res.status(500).json({
      success: false,
      message: "Server error while fetching the service catalogue",
    });
  }
};

// Update a service
const updateService = async (req, res) => {
  let uploadedImage;
  try {
    const salon = await Salon.findOne({
      owner: req.userId,
    });

    if (!salon) {
      return res.status(404).json({
        success: false,
        message: "Salon profile not found",
      });
    }

    const service = await Service.findOne({
      _id: req.params.id,
      salon: salon._id,
    });

    if (!service) {
      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    if (service.isArchived) {
      return res.status(409).json({
        success: false,
        message: "Restore this service before editing it.",
      });
    }

    if (req.file) uploadedImage = await uploadServiceImage(req.file);
    const previousImagePublicId = service.imagePublicId;
    if (req.body.category !== undefined) {
      req.body.category = await normalizeServiceCategory(salon._id, req.body.category);
    }

    const allowedFields = [
      "name",
      "description",
      "price",
      "duration",
      "category",
      "isAvailable",
    ];

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        service[field] = req.body[field];
      }
    });

    if (uploadedImage) {
      service.imageUrl = uploadedImage.imageUrl;
      service.imagePublicId = uploadedImage.imagePublicId;
    }

    await service.save();

    if (uploadedImage && previousImagePublicId && previousImagePublicId !== uploadedImage.imagePublicId) {
      await enqueueCloudinaryCleanup(previousImagePublicId);
    }

    return res.status(200).json({
      success: true,
      message: "Service updated successfully",
      service,
    });
  } catch (error) {
    await cleanupUploadedImage(uploadedImage);
    if (imageUploadFailed(error)) {
      return res.status(502).json({
        success: false,
        message: "Unable to upload service image. Please try again.",
      });
    }
    console.error("Update service error.");

    return res.status(500).json({
      success: false,
      message: "Server error while updating service",
    });
  }
};

// Delete a service
const deleteService = async (req, res) => {
  try {
    const salon = await Salon.findOne({
      owner: req.userId,
    });

    if (!salon) {
      return res.status(404).json({
        success: false,
        message: "Salon profile not found",
      });
    }

    const service = await Service.findOneAndUpdate(
      {
        _id: req.params.id,
        salon: salon._id,
        isArchived: { $ne: true },
      },
      {
        $set: { isArchived: true, isAvailable: false },
        $inc: { __v: 1 },
      },
      { returnDocument: "after", runValidators: true }
    );

    if (!service) {
      const existingService = await Service.findOne({
        _id: req.params.id,
        salon: salon._id,
      });

      if (existingService?.isArchived) {
        return res.status(200).json({
          success: true,
          archived: true,
          service: existingService,
          message: "Service is already archived",
        });
      }

      return res.status(404).json({
        success: false,
        message: "Service not found",
      });
    }

    return res.status(200).json({
      success: true,
      archived: true,
      service,
      message: "Service archived successfully",
    });
  } catch (error) {
    console.error("Delete service error.");

    return res.status(500).json({
      success: false,
      message: "Server error while deleting service",
    });
  }
};

const restoreService = async (req, res) => {
  try {
    const salon = await Salon.findOne({ owner: req.userId });
    if (!salon) {
      return res.status(404).json({ success: false, message: "Salon profile not found" });
    }

    const service = await Service.findOne({ _id: req.params.id, salon: salon._id });
    if (!service) {
      return res.status(404).json({ success: false, message: "Service not found" });
    }

    if (!service.isArchived) {
      return res.status(409).json({ success: false, message: "Service is not archived" });
    }

    service.isArchived = false;
    service.isAvailable = false;
    await service.save();

    return res.status(200).json({
      success: true,
      message: "Service restored. Make it available when you are ready to accept bookings.",
      service,
    });
  } catch (error) {
    console.error("Restore service error.");
    return res.status(500).json({
      success: false,
      message: "Server error while restoring service",
    });
  }
};

module.exports = {
  createService,
  getServices,
  getServiceById,
  getServiceCatalogue,
  updateService,
  deleteService,
  restoreService,
};
