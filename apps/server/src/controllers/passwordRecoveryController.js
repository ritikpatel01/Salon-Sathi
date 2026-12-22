const { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } = require("node:crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const { sessionGeneration, sessionGenerationFilter, nextSessionGeneration } = require("../services/sessionGeneration");
const { sendPasswordRecoveryCode, verifyRecoveryTransport } = require("../services/emailService");

const OTP_MINUTES = 10;
const OTP_ATTEMPTS = 5;
const RESEND_SECONDS = 60;
const RESET_MINUTES = 5;
const acceptedMessage = "If this account is eligible and email can be delivered, a verification code will arrive. Check your inbox and spam folder.";
const invalidCodeMessage = "This code is incorrect, expired, or already used. Check your code or request a new one.";
const invalidAuthorizationMessage = "Your verification has expired or already been used. Request a new code.";

const hashCode = (email, code) => createHmac("sha256", process.env.JWT_SECRET)
  .update("salonsathi:password-recovery-otp:")
  .update(email)
  .update(":")
  .update(code)
  .digest("hex");
const hashAuthorization = (authorization) => createHash("sha256").update(authorization).digest("hex");

function logDeliveryFailure(stage, result) {
  console.warn("Password recovery email failure", {
    stage,
    code: result.error?.code,
    diagnostic: result.error?.diagnostic,
    acceptedCount: result.acceptedCount,
    rejectedCount: result.rejectedCount,
  });
}

function logDeliverySuccess(result) {
  if (process.env.SALONSATHI_RUNTIME !== "isolated"
    || process.env.SALONSATHI_LOCAL_SMTP_ENABLED !== "true") return;
  console.info("Local SMTP password recovery email accepted", {
    stage: "recipient-delivery",
    acceptedCount: result.acceptedCount,
    rejectedCount: result.rejectedCount,
  });
}

const forgotPassword = async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { email } = req.body;
  try {
    // Probe infrastructure for every address so a relay outage cannot reveal account existence.
    const transport = await verifyRecoveryTransport();
    if (!transport.success) {
      logDeliveryFailure("transport", transport);
      return res.status(503).json({ success: false, message: "Recovery email is temporarily unavailable. Please try again later." });
    }

    const previous = await User.findOne({ email, isActive: true }).select("+passwordRecovery").lean();
    let code;
    let otpHash;
    do {
      code = String(randomInt(1_000_000)).padStart(6, "0");
      otpHash = hashCode(email, code);
    } while (otpHash === previous?.passwordRecovery?.otpHash);
    const issuedAt = new Date();
    const user = await User.findOneAndUpdate(
      {
        email,
        isActive: true,
        "passwordRecovery.otpHash": { $ne: otpHash },
        $or: [
          { "passwordRecovery.otpIssuedAt": { $exists: false } },
          { "passwordRecovery.otpIssuedAt": { $lte: new Date(issuedAt.getTime() - RESEND_SECONDS * 1000) } },
        ],
      },
      {
        $set: {
          passwordRecovery: {
            otpHash,
            otpIssuedAt: issuedAt,
            otpExpiresAt: new Date(issuedAt.getTime() + OTP_MINUTES * 60_000),
            attemptsRemaining: OTP_ATTEMPTS,
          },
        },
      },
      { projection: { email: 1 }, timestamps: false }
    ).lean();

    // SMTP recipient-specific results are private, including rejection and cooldown.
    res.status(202).json({ success: true, message: acceptedMessage, resendAfterSeconds: RESEND_SECONDS });
    if (!user) return;

    const delivery = await sendPasswordRecoveryCode({ email: user.email, code, expiresInMinutes: OTP_MINUTES });
    if (!delivery.success) {
      logDeliveryFailure("recipient-delivery", delivery);
      await User.updateOne(
        { _id: user._id, "passwordRecovery.otpHash": otpHash, "passwordRecovery.otpIssuedAt": issuedAt },
        { $set: { "passwordRecovery.otpExpiresAt": new Date() } },
        { timestamps: false }
      );
    } else {
      logDeliverySuccess(delivery);
    }
  } catch {
    console.error("Password recovery request failed.");
    if (!res.headersSent) res.status(503).json({ success: false, message: "Password recovery is temporarily unavailable." });
  }
};

const verifyPasswordOtp = async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { email, otp } = req.body;
  const invalidCode = () => res.status(400).json({ success: false, message: invalidCodeMessage });
  const activeOtp = () => ({
    email,
    isActive: true,
    "passwordRecovery.otpExpiresAt": { $gt: new Date() },
    "passwordRecovery.attemptsRemaining": { $gt: 0 },
    "passwordRecovery.resetHash": { $exists: false },
  });
  try {
    const user = await User.findOne(activeOtp()).select("+passwordRecovery").lean();
    const pending = user?.passwordRecovery;
    if (!pending?.otpHash) return invalidCode();
    const currentOtp = {
      ...activeOtp(),
      _id: user._id,
      "passwordRecovery.otpHash": pending.otpHash,
      "passwordRecovery.otpIssuedAt": pending.otpIssuedAt,
    };
    const expected = Buffer.from(pending.otpHash, "hex");
    const submitted = Buffer.from(hashCode(email, otp), "hex");
    if (expected.length !== submitted.length || !timingSafeEqual(expected, submitted)) {
      await User.updateOne(currentOtp, { $inc: { "passwordRecovery.attemptsRemaining": -1 } }, { timestamps: false });
      return invalidCode();
    }

    const resetAuthorization = randomBytes(32).toString("hex");
    const { modifiedCount } = await User.updateOne(currentOtp, {
      $set: {
        "passwordRecovery.resetHash": hashAuthorization(resetAuthorization),
        "passwordRecovery.resetExpiresAt": new Date(Date.now() + RESET_MINUTES * 60_000),
      },
    }, { timestamps: false });
    if (modifiedCount !== 1) return invalidCode();
    return res.json({ success: true, resetAuthorization });
  } catch {
    console.error("Password recovery code verification failed.");
    return res.status(503).json({ success: false, message: "Unable to verify the code. Please try again." });
  }
};

const resetPassword = async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { email, resetAuthorization } = req.body;
  const match = () => ({
    email,
    isActive: true,
    "passwordRecovery.resetHash": hashAuthorization(resetAuthorization),
    "passwordRecovery.resetExpiresAt": { $gt: new Date() },
  });
  const invalidAuthorization = () => res.status(400).json({ success: false, message: invalidAuthorizationMessage });

  try {
    const user = await User.findOne(match()).select("_id +sessionVersion").lean();
    if (!user) return invalidAuthorization();
    const generation = sessionGeneration(user.sessionVersion);
    const password = await bcrypt.hash(req.body.password, 12);
    const { modifiedCount } = await User.updateOne({ ...match(), _id: user._id, sessionVersion: sessionGenerationFilter(generation) }, {
      $set: { password, sessionVersion: nextSessionGeneration(generation) },
      $unset: { passwordRecovery: 1 },
    });
    if (modifiedCount !== 1) return invalidAuthorization();
    return res.json({ success: true, message: "Your password has been reset. You can now sign in." });
  } catch {
    console.error("Password reset failed.");
    return res.status(503).json({ success: false, message: "Unable to reset your password. Please try again." });
  }
};

module.exports = { forgotPassword, verifyPasswordOtp, resetPassword };
