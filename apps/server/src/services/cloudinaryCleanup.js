const { getMedia } = require("../config/cloudinary");
const { randomUUID } = require("crypto");

const MAX_ATTEMPTS = 5;
const LEASE_MILLISECONDS = 2 * 60 * 1000;
const LEASE_RENEWAL_MILLISECONDS = Math.floor(LEASE_MILLISECONDS / 3);
const BASE_RETRY_MILLISECONDS = 30 * 1000;
const MAX_RETRY_MILLISECONDS = 60 * 60 * 1000;
const BATCH_LIMIT = 10;
const WORKER_INTERVAL_MILLISECONDS = 30 * 1000;

const safeFailureCode = (error) => {
  const value = String(error?.code || error?.name || "CLEANUP_FAILED");
  return /^[a-zA-Z0-9_-]{1,80}$/.test(value) ? value : "CLEANUP_FAILED";
};

const enqueueCloudinaryCleanup = async (publicId) => {
  if (!publicId) return;
  const CloudinaryCleanupTask = require("../models/CloudinaryCleanupTask");

  try {
    await CloudinaryCleanupTask.updateOne(
      {
        publicId,
        $or: [
          { status: "failed" },
          { status: "completed", lastFailureCode: "IMAGE_STILL_REFERENCED" },
        ],
      },
      {
        $set: {
          status: "pending",
          attempts: 0,
          nextAttemptAt: new Date(),
          lockedUntil: null,
          leaseToken: "",
          lastFailureCode: "",
          completedAt: null,
        },
      }
    );
    await CloudinaryCleanupTask.updateOne(
      { publicId },
      {
        $setOnInsert: {
          publicId,
          status: "pending",
          attempts: 0,
          nextAttemptAt: new Date(),
        },
      },
      { upsert: true }
    );
  } catch (error) {
    console.warn("Unable to queue Cloudinary image cleanup.", safeFailureCode(error));
  }
};

const processCleanupTask = async () => {
  const CloudinaryCleanupTask = require("../models/CloudinaryCleanupTask");
  const Service = require("../models/Service");
  const now = new Date();
  await CloudinaryCleanupTask.updateMany(
    {
      status: "processing",
      lockedUntil: { $lte: now },
      attempts: { $gte: MAX_ATTEMPTS },
    },
    {
      $set: {
        status: "failed",
        lockedUntil: null,
        leaseToken: "",
        lastFailureCode: "RETRY_LIMIT_REACHED",
      },
    }
  );
  const leaseToken = randomUUID();
  const task = await CloudinaryCleanupTask.findOneAndUpdate(
    {
      $or: [
        { status: "pending", nextAttemptAt: { $lte: now }, attempts: { $lt: MAX_ATTEMPTS } },
        { status: "processing", lockedUntil: { $lte: now }, attempts: { $lt: MAX_ATTEMPTS } },
      ],
    },
    {
      $set: {
        status: "processing",
        lockedUntil: new Date(now.getTime() + LEASE_MILLISECONDS),
        leaseToken,
      },
      $inc: { attempts: 1 },
    },
    { sort: { nextAttemptAt: 1, createdAt: 1 }, returnDocument: "after" }
  );

  if (!task) return false;

  let stopped = false;
  let ownershipLost = false;
  let renewalTimer;
  let renewalPromise = Promise.resolve();
  const renewLease = async () => {
    renewalPromise = (async () => {
      try {
        const renewalTime = new Date();
        const renewal = await CloudinaryCleanupTask.updateOne(
          {
            _id: task._id,
            status: "processing",
            leaseToken,
            lockedUntil: { $gt: renewalTime },
          },
          { $set: { lockedUntil: new Date(renewalTime.getTime() + LEASE_MILLISECONDS) } }
        );
        if (renewal.matchedCount !== 1) ownershipLost = true;
      } catch (error) {
        ownershipLost = true;
        console.warn("Cloudinary cleanup lease renewal failed.", safeFailureCode(error));
      }
    })();
    await renewalPromise;
    if (!stopped && !ownershipLost) {
      renewalTimer = setTimeout(renewLease, LEASE_RENEWAL_MILLISECONDS);
      renewalTimer.unref?.();
    }
  };
  const stopLeaseRenewal = async () => {
    stopped = true;
    clearTimeout(renewalTimer);
    await renewalPromise;
    return !ownershipLost;
  };
  renewalTimer = setTimeout(renewLease, LEASE_RENEWAL_MILLISECONDS);
  renewalTimer.unref?.();

  try {
    if (await Service.exists({ imagePublicId: task.publicId })) {
      if (!await stopLeaseRenewal()) return true;
      await CloudinaryCleanupTask.updateOne(
        { _id: task._id, status: "processing", leaseToken },
        {
          $set: {
            status: "completed",
            completedAt: new Date(),
            lockedUntil: null,
            leaseToken: "",
            lastFailureCode: "IMAGE_STILL_REFERENCED",
          },
        }
      );
      return true;
    }

    const cloudinary = getMedia();
    const result = await cloudinary.uploader.destroy(task.publicId, {
      resource_type: "image",
      invalidate: true,
    });

    if (!result || !["ok", "not found"].includes(result.result)) {
      const cleanupError = new Error("Cloudinary cleanup did not complete.");
      cleanupError.code = "CLOUDINARY_DELETE_INCOMPLETE";
      throw cleanupError;
    }

    if (!await stopLeaseRenewal()) return true;
    await CloudinaryCleanupTask.updateOne(
      { _id: task._id, status: "processing", leaseToken },
      {
        $set: {
          status: "completed",
          completedAt: new Date(),
          lockedUntil: null,
          leaseToken: "",
          lastFailureCode: "",
        },
      }
    );
  } catch (error) {
    if (!await stopLeaseRenewal()) return true;
    const attempts = task.attempts;
    const status = attempts >= MAX_ATTEMPTS ? "failed" : "pending";
    const delay = Math.min(
      BASE_RETRY_MILLISECONDS * (2 ** (attempts - 1)),
      MAX_RETRY_MILLISECONDS
    );

    await CloudinaryCleanupTask.updateOne(
      { _id: task._id, status: "processing", leaseToken },
      {
        $set: {
          status,
          attempts,
          nextAttemptAt: new Date(Date.now() + delay),
          lockedUntil: null,
          leaseToken: "",
          lastFailureCode: safeFailureCode(error),
        },
      }
    );
    console.warn("Cloudinary image cleanup attempt failed.", safeFailureCode(error));
    return "retry";
  }

  return true;
};

function createCleanupWorker(policy, processTask = processCleanupTask) {
  require("../bootstrap/startupPolicy").authorize(policy, "cleanup");
  let interval;
  let active;
  let healthy = false;
  let lastScan = 0;
  async function batch() {
    let successful = true;
    if (processTask === processCleanupTask) require("../config/cloudinary").verifyMediaOwner(policy);
    for (let index = 0; interval && index < BATCH_LIMIT; index++) {
      const result = await processTask();
      if (!result) break;
      if (result === "retry") successful = false;
    }
    lastScan = Date.now();
    healthy = successful;
  }
  function run() {
    if (active || !interval) return;
    active = batch().catch(error => {
      healthy = false;
      console.warn("Cloudinary cleanup queue processing failed.", safeFailureCode(error));
    }).finally(() => { active = undefined; });
  }
  return {
    start() {
      if (processTask === processCleanupTask) require("../config/cloudinary").verifyMediaOwner(policy);
      if (interval || active) throw new Error("Cleanup already active");
      interval = setInterval(run, WORKER_INTERVAL_MILLISECONDS);
      interval.unref?.();
      run();
    },
    healthy: () => Boolean(interval && healthy && Date.now() - lastScan < 4 * WORKER_INTERVAL_MILLISECONDS),
    async stop() {
      clearInterval(interval);
      interval = undefined;
      await active;
    },
  };
}

module.exports = { enqueueCloudinaryCleanup, createCleanupWorker };
