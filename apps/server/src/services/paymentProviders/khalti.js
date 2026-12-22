const { PaymentProviderError, positiveMinorAmount } = require("./paymentValues");

const endpoints = Object.freeze({
  sandbox: { api: "https://dev.khalti.com/api/v2", checkoutHost: "test-pay.khalti.com" },
  production: { api: "https://khalti.com/api/v2", checkoutHost: "pay.khalti.com" },
});

const validOrderId = (value) => typeof value === "string" && /^[A-Za-z0-9-]{1,64}$/.test(value);
const validHttpsUrl = (value) => {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; }
  catch { return false; }
};

function normalizedHttpsOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.origin !== value.replace(/\/$/, "")) return null;
    return url.origin;
  } catch { return null; }
}

function createKhaltiAdapter({ secretKey, environment, websiteOrigin, fetchImpl, timeoutMs = 10_000 }) {
  // Only explicitly injected offline transports are supported until activation is approved.
  if (process.env.SALONSATHI_RUNTIME === "inspection" || !fetchImpl || fetchImpl === globalThis.fetch) {
    throw new PaymentProviderError("Live payments are disabled.");
  }
  const config = endpoints[environment];
  const allowedOrigin = normalizedHttpsOrigin(websiteOrigin);
  if (!config || typeof secretKey !== "string" || !secretKey.trim() || !allowedOrigin || typeof fetchImpl !== "function") {
    throw new PaymentProviderError("Khalti payment configuration is unavailable.");
  }

  async function post(path, payload) {
    try {
      const response = await fetchImpl(`${config.api}${path}`, {
        method: "POST",
        redirect: "error",
        headers: { Authorization: `Key ${secretKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new PaymentProviderError();
      return await response.json();
    } catch (error) {
      if (error instanceof PaymentProviderError) throw error;
      throw new PaymentProviderError();
    }
  }

  return Object.freeze({
    async initiate({ order, returnUrl, websiteUrl, customerInfo }) {
      const amount = positiveMinorAmount(order?.amountMinor);
      let returnOrigin;
      try { returnOrigin = new URL(returnUrl).origin; } catch { /* validated below */ }
      if (amount <= 1000 || !validOrderId(order?.id) || typeof order?.name !== "string" || !order.name.trim()
        || !validHttpsUrl(returnUrl) || !validHttpsUrl(websiteUrl) || returnOrigin !== allowedOrigin || websiteUrl !== allowedOrigin) {
        throw new PaymentProviderError("Invalid server-side Khalti checkout details.");
      }
      const result = await post("/epayment/initiate/", {
        return_url: returnUrl,
        website_url: websiteUrl,
        amount,
        purchase_order_id: order.id,
        purchase_order_name: order.name,
        ...(customerInfo && { customer_info: customerInfo }),
      });
      let paymentUrl;
      try { paymentUrl = new URL(result.payment_url); } catch { throw new PaymentProviderError(); }
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(result.pidx || "") || paymentUrl.protocol !== "https:"
        || paymentUrl.hostname !== config.checkoutHost || paymentUrl.username || paymentUrl.password) {
        throw new PaymentProviderError();
      }
      return { provider: "khalti", pidx: result.pidx, providerReference: result.pidx, paymentUrl: paymentUrl.href, expiresAt: result.expires_at || null };
    },

    async verifyCallback(callback, order) {
      const amount = positiveMinorAmount(order?.amountMinor);
      if (!validOrderId(order?.id) || typeof order?.providerReference !== "string"
        || callback?.pidx !== order.providerReference || callback?.purchase_order_id !== order.id
        || !/^[A-Za-z0-9_-]{8,64}$/.test(callback.pidx)) {
        throw new PaymentProviderError("Invalid Khalti payment reference.");
      }
      const result = await post("/epayment/lookup/", { pidx: callback.pidx });
      if (result.pidx !== callback.pidx || !Number.isSafeInteger(result.total_amount) || result.total_amount !== amount) {
        throw new PaymentProviderError("Khalti payment details did not match the order.");
      }
      const providerStatus = typeof result.status === "string" ? result.status.toLowerCase() : "";
      const state = providerStatus === "completed" ? "completed"
        : ["refunded", "partially refunded"].includes(providerStatus) ? "refunded"
          : ["expired", "user canceled", "canceled", "failed"].includes(providerStatus) ? "failed" : "pending";
      return { provider: "khalti", providerReference: callback.pidx, state, verified: state === "completed" };
    },
  });
}

module.exports = { createKhaltiAdapter, khaltiEndpoints: endpoints };
