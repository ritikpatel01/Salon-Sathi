const { createHmac, timingSafeEqual } = require("node:crypto");
const { PaymentProviderError, positiveMinorAmount, minorToRupees, rupeesToMinor } = require("./paymentValues");

const endpoints = Object.freeze({
  sandbox: {
    checkout: "https://rc-epay.esewa.com.np/api/epay/main/v2/form",
    status: "https://rc.esewa.com.np/api/epay/transaction/status/",
  },
  production: {
    checkout: "https://epay.esewa.com.np/api/epay/main/v2/form",
    status: "https://esewa.com.np/api/epay/transaction/status/",
  },
});

const allowedResponseFields = new Set(["transaction_code", "status", "total_amount", "transaction_uuid", "product_code", "signed_field_names"]);
const requiredResponseFields = ["status", "total_amount", "transaction_uuid", "product_code", "signed_field_names"];
const validTransactionId = (value) => typeof value === "string" && /^[A-Za-z0-9-]{1,64}$/.test(value);
const validHttpsOrigin = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.origin === value.replace(/\/$/, "") ? url.origin : null;
  } catch { return null; }
};

function canonical(fields, names) {
  return names.map((name) => {
    if (!allowedResponseFields.has(name) || typeof fields[name] !== "string") throw new PaymentProviderError("Invalid eSewa signature fields.");
    return `${name}=${fields[name]}`;
  }).join(",");
}

function signature(fields, names, secret) {
  return createHmac("sha256", secret).update(canonical(fields, names)).digest("base64");
}

function validSignature(fields, secret) {
  if (!fields || typeof fields.signature !== "string" || typeof fields.signed_field_names !== "string") return false;
  const names = fields.signed_field_names.split(",");
  if (new Set(names).size !== names.length || requiredResponseFields.some((name) => !names.includes(name))
    || names.some((name) => !allowedResponseFields.has(name))) return false;
  try {
    const expected = Buffer.from(signature(fields, names, secret), "base64");
    const supplied = Buffer.from(fields.signature, "base64");
    return expected.length === supplied.length && timingSafeEqual(expected, supplied)
      && supplied.toString("base64") === fields.signature;
  } catch { return false; }
}

function decodeCallback(data) {
  if (typeof data !== "string" || data.length > 8192 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new PaymentProviderError("Invalid eSewa callback.");
  try {
    const raw = Buffer.from(data, "base64").toString("utf8");
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid callback body.");
    return value;
  } catch { throw new PaymentProviderError("Invalid eSewa callback."); }
}

function createEsewaAdapter({ secretKey, productCode, environment, websiteOrigin, fetchImpl, timeoutMs = 10_000 }) {
  // Only explicitly injected offline transports are supported until activation is approved.
  if (process.env.SALONSATHI_RUNTIME === "inspection" || !fetchImpl || fetchImpl === globalThis.fetch) {
    throw new PaymentProviderError("Live payments are disabled.");
  }
  const config = endpoints[environment];
  const allowedOrigin = validHttpsOrigin(websiteOrigin);
  if (!config || typeof secretKey !== "string" || !secretKey || typeof productCode !== "string" || !productCode.trim()
    || !allowedOrigin || typeof fetchImpl !== "function") throw new PaymentProviderError("eSewa payment configuration is unavailable.");

  async function lookup(transactionId, totalAmount) {
    const url = new URL(config.status);
    url.search = new URLSearchParams({ product_code: productCode, total_amount: totalAmount, transaction_uuid: transactionId }).toString();
    try {
      const response = await fetchImpl(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new PaymentProviderError();
      return await response.json();
    } catch (error) {
      if (error instanceof PaymentProviderError) throw error;
      throw new PaymentProviderError();
    }
  }

  return Object.freeze({
    prepareCheckout({ order, successUrl, failureUrl }) {
      const amountMinor = positiveMinorAmount(order?.amountMinor);
      if (!validTransactionId(order?.id) || typeof successUrl !== "string" || typeof failureUrl !== "string") {
        throw new PaymentProviderError("Invalid server-side eSewa checkout details.");
      }
      for (const value of [successUrl, failureUrl]) {
        try { const url = new URL(value); if (url.protocol !== "https:" || url.username || url.password || url.origin !== allowedOrigin) throw new Error(); }
        catch { throw new PaymentProviderError("eSewa return URLs must be valid HTTPS URLs."); }
      }
      const totalAmount = minorToRupees(amountMinor);
      const fields = {
        amount: totalAmount,
        tax_amount: "0",
        total_amount: totalAmount,
        transaction_uuid: order.id,
        product_code: productCode,
        product_service_charge: "0",
        product_delivery_charge: "0",
        success_url: successUrl,
        failure_url: failureUrl,
        signed_field_names: "total_amount,transaction_uuid,product_code",
      };
      const names = fields.signed_field_names.split(",");
      return { provider: "esewa", actionUrl: config.checkout, fields: { ...fields, signature: signature(fields, names, secretKey) } };
    },

    async verifyCallback({ data }, order) {
      const amountMinor = positiveMinorAmount(order?.amountMinor);
      const fields = decodeCallback(data);
      if (!validSignature(fields, secretKey) || fields.transaction_uuid !== order.id || fields.product_code !== productCode
        || rupeesToMinor(fields.total_amount) !== amountMinor) throw new PaymentProviderError("eSewa callback did not match the order.");
      // Always query with the canonical, server-calculated amount. eSewa's
      // redirect callback may contain a display-formatted amount such as 1,000.0.
      const result = await lookup(order.id, minorToRupees(amountMinor));
      if (result.transaction_uuid !== order.id || result.product_code !== productCode || rupeesToMinor(result.total_amount) !== amountMinor) {
        throw new PaymentProviderError("eSewa verification details did not match the order.");
      }
      const state = result.status === "COMPLETE" ? "completed"
        : ["FULL_REFUND", "PARTIAL_REFUND"].includes(result.status) ? "refunded"
          : ["PENDING", "AMBIGUOUS"].includes(result.status) ? "pending" : "failed";
      return { provider: "esewa", providerReference: result.ref_id || order.id, state, verified: state === "completed" };
    },
  });
}

module.exports = { createEsewaAdapter, esewaEndpoints: endpoints, validEsewaResponseSignature: validSignature };
