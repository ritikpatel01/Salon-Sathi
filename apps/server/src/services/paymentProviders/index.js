const { PaymentProviderError } = require("./paymentValues");

function createPaymentProviderRegistry({ khalti, esewa }) {
  if (process.env.SALONSATHI_RUNTIME === "inspection") throw new PaymentProviderError("Payments disabled.");
  const providers = Object.freeze({ khalti, esewa });
  return Object.freeze({
    supportedProviders: Object.freeze(["khalti", "esewa"]),
    get(providerName) {
      const adapter = providers[providerName];
      if (!adapter) throw new PaymentProviderError("The selected payment provider is unavailable.");
      if (providerName === "khalti") {
        return Object.freeze({
          createCheckout: (input) => adapter.initiate(input).then((result) => ({
            provider: providerName, type: "redirect", reference: result.providerReference, url: result.paymentUrl,
          })),
          verifyCallback: adapter.verifyCallback,
        });
      }
      return Object.freeze({
        createCheckout: (input) => Promise.resolve(adapter.prepareCheckout(input)).then((result) => ({
          provider: providerName, type: "form", actionUrl: result.actionUrl, fields: result.fields,
        })),
        verifyCallback: adapter.verifyCallback,
      });
    },
  });
}

module.exports = { createPaymentProviderRegistry };
