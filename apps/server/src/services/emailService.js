const { authorize, startupPolicy } = require("../bootstrap/startupPolicy");
const net = require("node:net");

function createEmailProvider(policy) {
  authorize(policy, "providers");
  if (policy.mode === "isolated" && !policy.capabilities.smtp) {
    const messages = [];
    return {
      messages,
      from: "fixture@example.invalid",
      transporter: {
        async sendMail(message) {
          if (messages.length >= 50) messages.shift();
          messages.push(message);
          return { accepted: [message.to], rejected: [] };
        },
        async verify() {},
        close() {},
      },
    };
  }
  if (policy.mode === "primary" && (process.env.RESEND_API_KEY || process.env.RESEND_FROM)) {
    return resendTransport();
  }
  authorize(policy, "smtp");
  return smtpTransport();
}

let installedPolicy;
let local;
function configureEmail(policy) {
  authorize(policy, "providers");
  installedPolicy = policy;
  if (policy.mode === "isolated" && !policy.capabilities.smtp) local = createEmailProvider(policy);
  return () => {
    if (local) local.messages.length = 0;
    installedPolicy = local = undefined;
  };
}
const getTransport = () => local || createEmailProvider(installedPolicy || startupPolicy());

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}[character]));

const smtpTransport = () => {
  const { SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM } = process.env;
  const port = Number(SMTP_PORT);
  if (!SMTP_HOST || !Number.isInteger(port) || port <= 0 || !SMTP_FROM) {
    const error = new Error("Email is not configured. Set SMTP_HOST, SMTP_PORT, and SMTP_FROM.");
    error.code = "EMAIL_NOT_CONFIGURED";
    throw error;
  }
  if (Boolean(SMTP_USER) !== Boolean(SMTP_PASS)) {
    const error = new Error("SMTP_USER and SMTP_PASS must either both be set or both be omitted.");
    error.code = "EMAIL_NOT_CONFIGURED";
    throw error;
  }

  return {
    provider: "SMTP",
    transporter: require("nodemailer").createTransport({
      host: SMTP_HOST,
      port,
      secure: SMTP_SECURE === "true",
      family: 4,
      tls: { family: 4, rejectUnauthorized: true },
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 15000,
      ...(SMTP_USER && SMTP_PASS ? { auth: { user: SMTP_USER, pass: SMTP_PASS } } : {}),
    }),
    from: SMTP_FROM,
  };
};

const resendTransport = () => {
  const { RESEND_API_KEY, RESEND_FROM } = process.env;
  if (!RESEND_API_KEY || !RESEND_FROM) {
    const error = new Error("Email API is not configured. Set RESEND_API_KEY and RESEND_FROM.");
    error.code = "EMAIL_NOT_CONFIGURED";
    throw error;
  }
  const request = async (body) => {
    let response;
    try {
      response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      const error = new Error("Email API request failed.");
      error.name = "EmailProviderError";
      error.code = "RESEND_CONNECTION_FAILED";
      throw error;
    }
    if (!response.ok) {
      const error = new Error("Email API rejected the request.");
      error.name = "EmailProviderError";
      error.code = [401, 403].includes(response.status) ? "RESEND_AUTH_FAILED" : "EMAIL_PROVIDER_REJECTED";
      error.responseCode = response.status;
      throw error;
    }
    return response.json();
  };
  return {
    provider: "Resend API",
    from: RESEND_FROM,
    transporter: {
      // Sending-only Resend keys cannot call account read endpoints. Actual delivery
      // below verifies the key; this preflight only checks the required configuration.
      async verify() {},
      async sendMail({ to, subject, text, html }) {
        const result = await request({ from: RESEND_FROM, to, subject, text, html });
        return { accepted: [to], rejected: [], responseCode: 200, messageId: result?.id };
      },
      close() {},
    },
  };
};

const safeCode = (value, fallback) => /^[A-Z0-9_]{1,64}$/.test(String(value || "")) ? String(value) : fallback;
const safeName = (value) => /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(String(value || "")) ? value : undefined;
const safeGuardReason = (value) => /^[a-z0-9-]{1,64}$/.test(String(value || "")) ? value : undefined;
const safeFailureMessage = (code, originalCode, guardReason) => {
  if (guardReason) return `Local network guard rejected SMTP connection (${guardReason}).`;
  if (code === "EDNS" && originalCode === "ETIMEOUT") return "SMTP DNS resolution timed out.";
  if (code === "ECONNECTION") return "SMTP connection could not be established.";
  if (code === "EAUTH") return "SMTP authentication failed.";
  if (code === "RESEND_AUTH_FAILED") return "Resend API authentication failed.";
  if (code === "RESEND_CONNECTION_FAILED") return "Resend API connection could not be established.";
  if (code === "EMAIL_PROVIDER_REJECTED") return "Email provider rejected the request.";
  return "Email provider delivery failed.";
};
const safeCommand = (value) => {
  const command = String(value || "").toUpperCase();
  const allowed = ["CONN", "EHLO", "HELO", "AUTH", "MAIL FROM", "RCPT TO", "DATA", "QUIT", "STARTTLS"];
  return allowed.find((candidate) => command.startsWith(candidate)) || undefined;
};
const smtpDiagnostic = (error) => ({
  name: safeName(error.name),
  originalCode: safeCode(error.originalCode, undefined),
  guardReason: safeGuardReason(error.guardReason),
  safeMessage: safeFailureMessage(safeCode(error.code, "EMAIL_SEND_FAILED"),
    safeCode(error.originalCode, undefined), safeGuardReason(error.guardReason)),
  responseCode: Number.isInteger(error.responseCode) ? error.responseCode : undefined,
  command: safeCommand(error.command),
  syscall: /^[A-Za-z0-9_]{1,32}$/.test(String(error.syscall || "")) ? error.syscall : undefined,
  address: (net.isIP(String(error.address || "")) || /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251})$/.test(String(error.address || "")))
    ? error.address : undefined,
  port: Number.isInteger(error.port) && error.port > 0 && error.port <= 65535 ? error.port : undefined,
});
const addressOf = (recipient) => String(typeof recipient === "string" ? recipient : recipient?.address || "").trim().toLowerCase();

function logIsolatedRecoveryCode(policy, code, expiresInMinutes) {
  if (policy.mode !== "isolated" || process.env.SALONSATHI_RUNTIME !== "isolated"
    || policy.capabilities.smtp || !/^\d{6}$/.test(String(code))) return;
  console.info("SalonSathi isolated password recovery OTP", { code, expiresInMinutes });
}

const sendMessage = async ({ to, subject, text, html }) => {
  let provider = "SMTP";
  try {
    const transport = getTransport();
    provider = transport.provider || provider;
    const { transporter, from } = transport;
    const info = await transporter.sendMail({ from, to, subject, text, html });
    const accepted = Array.isArray(info?.accepted) ? info.accepted : [];
    const rejected = Array.isArray(info?.rejected) ? info.rejected : [];
    const rejectedErrors = Array.isArray(info?.rejectedErrors) ? info.rejectedErrors : [];
    const rejectionDetails = rejectedErrors[0];
    const recipientAccepted = accepted.some((recipient) => addressOf(recipient) === addressOf(to));
    const recipientRejected = rejected.some((recipient) => addressOf(recipient) === addressOf(to));
    const acceptedCount = accepted.length;
    const rejectedCount = rejected.length;

    if (acceptedCount === 0 || !recipientAccepted || recipientRejected) {
      return {
        success: false,
        acceptedCount,
        rejectedCount,
        error: {
          code: recipientRejected ? "EMAIL_RECIPIENT_REJECTED" : "EMAIL_NO_ACCEPTED_RECIPIENTS",
          message: recipientRejected
            ? "The mail server rejected the invitation recipient. Check sender authorization and recipient address."
            : "The mail server accepted no invitation recipients.",
          diagnostic: {
            responseCode: Number.isInteger(info?.responseCode) ? info.responseCode : undefined,
            rejectionResponseCode: Number.isInteger(rejectionDetails?.responseCode) ? rejectionDetails.responseCode : undefined,
            command: safeCommand(rejectionDetails?.command || info?.command),
          },
        },
      };
    }

    return {
      success: true,
      acceptedCount,
      rejectedCount,
      status: provider === "SMTP" ? "accepted_by_smtp" : "accepted_by_provider",
    };
  } catch (error) {
    const code = safeCode(error.code, "EMAIL_SEND_FAILED");
    const diagnostic = smtpDiagnostic(error);
    console.warn(`${provider} message delivery failed.`, {
      stage: "sendMail",
      name: diagnostic.name,
      message: diagnostic.safeMessage,
      code,
      originalCode: diagnostic.originalCode,
      guardReason: diagnostic.guardReason,
      responseCode: diagnostic.responseCode,
      command: diagnostic.command,
      syscall: diagnostic.syscall,
      address: diagnostic.address,
      port: diagnostic.port,
      acceptedCount: Array.isArray(error.accepted) ? error.accepted.length : 0,
      rejectedCount: Array.isArray(error.rejected) ? error.rejected.length : 0,
    });
    return {
      success: false,
      acceptedCount: 0,
      rejectedCount: Array.isArray(error.rejected) ? error.rejected.length : 0,
      error: {
        code,
        message: error.code === "EMAIL_NOT_CONFIGURED"
          ? "Email service is not configured. Check the provider settings."
          : "The configured email provider could not send the message.",
        diagnostic,
      },
    };
  }
};

const sendStaffInvitation = async ({ email, name, invitationUrl, salonName }) => {
  const safeName = escapeHtml(name);
  const safeSalonName = escapeHtml(salonName);
  const safeUrl = escapeHtml(invitationUrl);

  return sendMessage({
    to: email,
    subject: `Invitation to join ${salonName} on SalonSathi`,
    text: `Hello ${name},\n\nYou have been invited to join ${salonName} on SalonSathi. Set your password using this link: ${invitationUrl}\n\nThis invitation expires in 72 hours and can only be used once.`,
    html: `<p>Hello ${safeName},</p><p>You have been invited to join <strong>${safeSalonName}</strong> on SalonSathi.</p><p><a href="${safeUrl}">Accept invitation and set your password</a></p><p>This invitation expires in 72 hours and can only be used once.</p>`,
  });
};

const sendWelcomeEmail = async ({ email, name }) => {
  const policy = installedPolicy || startupPolicy();
  if (policy.mode === "isolated" && !policy.capabilities.smtp) {
    console.warn("Welcome email delivery skipped.", { category: "LOCAL_SMTP_DISABLED" });
    return { success: false, acceptedCount: 0, rejectedCount: 0, error: { code: "LOCAL_SMTP_DISABLED" } };
  }

  const displayName = String(name || "there");
  const safeName = escapeHtml(displayName);
  const text = `Welcome to the SalonSathi family, ${displayName}!\n\nYour account is ready. SalonSathi brings your salon bookings, team, and day-to-day work into one clear workspace.\n\nThanks for joining us,\nThe SalonSathi team`;
  const html = `<div style="background:#0b0614;color:#f5eefb;padding:32px;font-family:Arial,sans-serif"><div style="max-width:560px;margin:0 auto;border:1px solid rgba(232,121,249,.25);border-radius:18px;background:#160d20;padding:28px"><p style="margin:0 0 12px;color:#e879f9;font-size:13px;font-weight:700;letter-spacing:.08em">SALONSATHI</p><h1 style="margin:0 0 18px;font-size:24px">Welcome to the SalonSathi family!</h1><p style="margin:0 0 14px;color:#e5dce9">Hi ${safeName},</p><p style="margin:0;color:#c7bacd;line-height:1.7">Your account is ready. SalonSathi brings your salon bookings, team, and day-to-day work into one clear workspace.</p><p style="margin:24px 0 0;color:#c7bacd;line-height:1.7">Thanks for joining us,<br /><strong style="color:#f5eefb">The SalonSathi team</strong></p></div></div>`;
  console.info("Welcome email delivery started.", { provider: "smtp" });
  const result = await sendMessage({ to: email, subject: "Welcome to the SalonSathi family!", text, html });
  if (result.success) {
    console.info("Welcome email accepted by SMTP.", { provider: "smtp" });
  } else {
    const code = safeCode(result.error?.code, "EMAIL_DELIVERY_FAILED");
    const responseCode = result.error?.diagnostic?.responseCode;
    console.warn("Welcome email delivery failed.", {
      provider: "smtp",
      category: code,
      ...(Number.isInteger(responseCode) && { smtpResponseCode: responseCode }),
    });
  }
  return result;
};

const sendAppointmentStatusUpdate = async ({ email, name, salonName, appointmentDate, startTime, status }) => {
  const statusCopy = {
    suggested: { subject: "New time suggested", body: "The salon suggested a new time. Open My bookings to accept or pick another time." },
    confirmed: { subject: "Appointment confirmed", body: "Your appointment is confirmed." },
    cancelled: { subject: "Appointment cancelled", body: "Your appointment has been cancelled." },
    completed: { subject: "Appointment completed", body: "Your appointment has been marked complete." },
  }[status];
  if (!statusCopy || !email) return { success: false, acceptedCount: 0, rejectedCount: 0, error: { code: "INVALID_APPOINTMENT_EMAIL" } };
  const displayName = String(name || "Customer");
  const displaySalon = String(salonName || "SalonSathi salon");
  const date = appointmentDate instanceof Date ? appointmentDate : new Date(appointmentDate);
  const dateLabel = Number.isNaN(date.getTime()) ? "your scheduled date" : new Intl.DateTimeFormat("en", { dateStyle: "long" }).format(date);
  const appointmentTime = String(startTime || "");
  const detail = [dateLabel, appointmentTime].filter(Boolean).join(" at ");
  const text = `Hello ${displayName},\n\n${statusCopy.body}\nSalon: ${displaySalon}\nAppointment: ${detail}\n\nSalonSathi`;
  const html = `<p>Hello ${escapeHtml(displayName)},</p><p>${escapeHtml(statusCopy.body)}</p><p><strong>${escapeHtml(displaySalon)}</strong><br />${escapeHtml(detail)}</p><p>SalonSathi</p>`;
  return sendMessage({
    to: email,
    subject: `${statusCopy.subject} — ${displaySalon}`,
    text,
    html,
  });
};

const sendAppointmentRescheduled = async ({ email, customerName, salonName, serviceName, staffName, oldDate, oldStartTime, newDate, newStartTime, note }) => {
  if (!email) return { success: false, acceptedCount: 0, rejectedCount: 0, error: { code: "INVALID_APPOINTMENT_EMAIL" } };
  const displayName = String(customerName || "Customer");
  const displaySalon = String(salonName || "SalonSathi salon");
  const displayService = String(serviceName || "Salon service");
  const displayStaff = String(staffName || "Your staff member");
  const dateLabel = (value) => {
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? "Scheduled date unavailable"
      : new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "Asia/Kathmandu" }).format(date);
  };
  const oldSlot = `${dateLabel(oldDate)} at ${String(oldStartTime || "")}`;
  const newSlot = `${dateLabel(newDate)} at ${String(newStartTime || "")}`;
  const noteText = String(note || "").trim();
  const text = `Hello ${displayName},\n\nYour appointment at ${displaySalon} has been rescheduled.\nService: ${displayService}\nStaff: ${displayStaff}\nPrevious time: ${oldSlot}\nNew time: ${newSlot}${noteText ? `\nNote: ${noteText}` : ""}\n\nSalonSathi`;
  const html = `<p>Hello ${escapeHtml(displayName)},</p><p>Your appointment at <strong>${escapeHtml(displaySalon)}</strong> has been rescheduled.</p><p>Service: ${escapeHtml(displayService)}<br />Staff: ${escapeHtml(displayStaff)}<br />Previous time: ${escapeHtml(oldSlot)}<br />New time: ${escapeHtml(newSlot)}</p>${noteText ? `<p>Note: ${escapeHtml(noteText)}</p>` : ""}<p>SalonSathi</p>`;
  return sendMessage({ to: email, subject: `Appointment Rescheduled — ${displaySalon}`, text, html });
};

const verifyRecoveryTransport = async () => {
  let transporter;
  try {
    ({ transporter } = getTransport());
    await transporter.verify();
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: { code: safeCode(error.code, "EMAIL_TRANSPORT_FAILED"), diagnostic: smtpDiagnostic(error) },
    };
  } finally {
    transporter?.close();
  }
};

const sendPasswordRecoveryCode = ({ email, code, expiresInMinutes }) => {
  const policy = installedPolicy || startupPolicy();
  logIsolatedRecoveryCode(policy, code, expiresInMinutes);
  return sendMessage({
    to: email,
    subject: "Your SalonSathi password recovery code",
    text: `Your SalonSathi verification code is ${code}.\n\nIt expires in ${expiresInMinutes} minutes and can only be used once. If you did not request this code, you can ignore this email.`,
    html: `<p>Your SalonSathi verification code is <strong>${escapeHtml(code)}</strong>.</p><p>It expires in ${expiresInMinutes} minutes and can only be used once. If you did not request this code, you can ignore this email.</p>`,
  });
};

const sendTestEmail = async () => {
  const recipient = process.env.EMAIL_TEST_RECIPIENT;
  if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return {
      success: false,
      acceptedCount: 0,
      rejectedCount: 0,
      error: {
        code: "EMAIL_TEST_RECIPIENT_NOT_CONFIGURED",
        message: "Set EMAIL_TEST_RECIPIENT to one valid test mailbox before running the manual test.",
        diagnostic: {},
      },
    };
  }
  return sendMessage({
    to: recipient,
    subject: "SalonSathi SMTP delivery test",
    text: "This is a manually requested SalonSathi SMTP delivery test.",
    html: "<p>This is a manually requested SalonSathi SMTP delivery test.</p>",
  });
};

module.exports = { configureEmail, createEmailProvider, sendStaffInvitation, sendWelcomeEmail, sendAppointmentStatusUpdate, sendAppointmentRescheduled, verifyRecoveryTransport, sendPasswordRecoveryCode, sendTestEmail };
