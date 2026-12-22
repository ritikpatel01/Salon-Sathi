const assert = require("node:assert/strict");
const test = require("node:test");
const { createHmac } = require("node:crypto");
const { minorToRupees, rupeesToMinor, PaymentProviderError } = require("../src/services/paymentProviders/paymentValues");
const { createKhaltiAdapter } = require("../src/services/paymentProviders/khalti");
const { createEsewaAdapter } = require("../src/services/paymentProviders/esewa");
const { createPaymentProviderRegistry } = require("../src/services/paymentProviders");

const order = { id: "sub-01-abc", name: "Growth monthly", amountMinor: 99_900 };
const jsonResponse = (data, ok = true) => ({ ok, json: async () => data });

function signedEsewaCallback({ status = "COMPLETE", amount = "999.00", transactionId = order.id, productCode = "TEST-CODE" } = {}) {
  const fields = {
    transaction_code: "TX-1", status, total_amount: amount, transaction_uuid: transactionId, product_code: productCode,
    signed_field_names: "transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names",
  };
  const message = fields.signed_field_names.split(",").map((name) => `${name}=${fields[name]}`).join(",");
  fields.signature = createHmac("sha256", "sandbox-fixture-key").update(message).digest("base64");
  return Buffer.from(JSON.stringify(fields)).toString("base64");
}

test("monetary conversion uses integer paisa and rejects ambiguous provider amounts", () => {
  assert.equal(minorToRupees(99_999), "999.99");
  assert.equal(rupeesToMinor("999.9"), 99_990);
  assert.equal(rupeesToMinor("999.00"), 99_900);
  for (const value of ["1.001", "-1", "01.00", "1e3", "abc", "1,00", "10,00.50", "1,,000", ",100", "100,", "01,000", "1,000.", "1,000.000"]) {
    assert.equal(rupeesToMinor(value), null, value);
  }
  assert.equal(rupeesToMinor("100.0"), 10_000);
  assert.equal(rupeesToMinor("1000.0"), 100_000);
  assert.equal(rupeesToMinor("1,000.0"), 100_000);
  assert.equal(rupeesToMinor("10,000.50"), 1_000_050);
  assert.equal(rupeesToMinor("9,007,199,254,740,991.99"), null);
  assert.throws(() => minorToRupees(Number.MAX_SAFE_INTEGER + 1), PaymentProviderError);
});

test("Khalti amount must be greater than NPR 10, with paisa precision", async () => {
  let calls = 0;
  const adapter = createKhaltiAdapter({ secretKey: "sandbox-fixture-key", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async () => {
    calls++;
    return jsonResponse({ pidx: "pidx_12345678", payment_url: "https://test-pay.khalti.com/?pidx=pidx_12345678" });
  } });

  for (const amountMinor of [1_000, 999, 0, -1, 1_000.5, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(adapter.initiate({ order: { ...order, amountMinor }, returnUrl: "https://app.example.test/return", websiteUrl: "https://app.example.test" }), PaymentProviderError);
  }
  assert.equal(calls, 0);

  const result = await adapter.initiate({ order: { ...order, amountMinor: 1_001 }, returnUrl: "https://app.example.test/return", websiteUrl: "https://app.example.test" });
  assert.equal(result.providerReference, "pidx_12345678");
  assert.equal(calls, 1);
});

test("Khalti initiation is server-calculated and returns only the allowlisted sandbox checkout", async () => {
  let called;
  const adapter = createKhaltiAdapter({ secretKey: "sandbox-fixture-key", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async (url, options) => {
    called = { url, options };
    return jsonResponse({ pidx: "pidx_12345678", payment_url: "https://test-pay.khalti.com/?pidx=pidx_12345678", expires_at: "2030-01-01T00:00:00Z" });
  } });
  const result = await adapter.initiate({ order, returnUrl: "https://app.example.test/billing/return", websiteUrl: "https://app.example.test" });
  assert.equal(called.url, "https://dev.khalti.com/api/v2/epayment/initiate/");
  assert.equal(called.options.headers.Authorization, "Key sandbox-fixture-key");
  assert.deepEqual(JSON.parse(called.options.body), {
    return_url: "https://app.example.test/billing/return", website_url: "https://app.example.test",
    amount: 99_900, purchase_order_id: order.id, purchase_order_name: order.name,
  });
  assert.equal(result.providerReference, "pidx_12345678");
  assert.equal(result.paymentUrl, "https://test-pay.khalti.com/?pidx=pidx_12345678");
});

test("Khalti verification ignores callback status and requires stored reference, order, amount and Completed lookup", async () => {
  let calls = 0;
  const adapter = createKhaltiAdapter({ secretKey: "sandbox-fixture-key", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async (url, options) => {
    calls++;
    assert.equal(url, "https://dev.khalti.com/api/v2/epayment/lookup/");
    assert.deepEqual(JSON.parse(options.body), { pidx: "pidx_12345678" });
    return jsonResponse({ pidx: "pidx_12345678", total_amount: order.amountMinor, status: "Completed", transaction_id: "tx-1" });
  } });
  const verified = await adapter.verifyCallback({ pidx: "pidx_12345678", purchase_order_id: order.id, status: "User canceled", amount: "1" }, { ...order, providerReference: "pidx_12345678" });
  assert.deepEqual(verified, { provider: "khalti", providerReference: "pidx_12345678", state: "completed", verified: true });
  assert.equal(calls, 1);
  await assert.rejects(adapter.verifyCallback({ pidx: "pidx_12345678", purchase_order_id: "another-order" }, { ...order, providerReference: "pidx_12345678" }), PaymentProviderError);
  assert.equal(calls, 1);
});

test("Khalti pending and mismatched amount lookups cannot confirm payment", async () => {
  const adapter = createKhaltiAdapter({ secretKey: "sandbox-fixture-key", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async () => jsonResponse({
    pidx: "pidx_12345678", total_amount: order.amountMinor, status: "Pending",
  }) });
  assert.deepEqual(await adapter.verifyCallback({ pidx: "pidx_12345678", purchase_order_id: order.id }, { ...order, providerReference: "pidx_12345678" }), {
    provider: "khalti", providerReference: "pidx_12345678", state: "pending", verified: false,
  });
  const mismatch = createKhaltiAdapter({ secretKey: "sandbox-fixture-key", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async () => jsonResponse({
    pidx: "pidx_12345678", total_amount: order.amountMinor + 1, status: "Completed",
  }) });
  await assert.rejects(mismatch.verifyCallback({ pidx: "pidx_12345678", purchase_order_id: order.id }, { ...order, providerReference: "pidx_12345678" }), PaymentProviderError);
});

test("eSewa checkout signs the exact server-owned minor-unit amount and uses fixed sandbox origin", () => {
  const adapter = createEsewaAdapter({ secretKey: "sandbox-fixture-key", productCode: "TEST-CODE", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async () => assert.fail("Form initiation must not call a provider API") });
  const checkout = adapter.prepareCheckout({ order, successUrl: "https://app.example.test/billing/return", failureUrl: "https://app.example.test/billing/return?failed=1" });
  assert.equal(checkout.actionUrl, "https://rc-epay.esewa.com.np/api/epay/main/v2/form");
  assert.equal(checkout.fields.total_amount, "999.00");
  assert.equal(checkout.fields.signed_field_names, "total_amount,transaction_uuid,product_code");
  assert.match(checkout.fields.signature, /^[A-Za-z0-9+/]{43}=$/);
});

test("eSewa verifies callback signature and server status before accepting payment", async () => {
  let requestUrl;
  const adapter = createEsewaAdapter({ secretKey: "sandbox-fixture-key", productCode: "TEST-CODE", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async (url) => {
    requestUrl = new URL(url);
    return jsonResponse({ product_code: "TEST-CODE", transaction_uuid: order.id, total_amount: 999, status: "COMPLETE", ref_id: "REF-1" });
  } });
  const result = await adapter.verifyCallback({ data: signedEsewaCallback() }, order);
  assert.equal(requestUrl.origin, "https://rc.esewa.com.np");
  assert.deepEqual(Object.fromEntries(requestUrl.searchParams), { product_code: "TEST-CODE", total_amount: "999.00", transaction_uuid: order.id });
  assert.deepEqual(result, { provider: "esewa", providerReference: "REF-1", state: "completed", verified: true });
});

test("eSewa accepts signed grouped callback amounts and looks up using canonical server amount", async () => {
  const groupedOrder = { ...order, amountMinor: 1_000_050 };
  let requestUrl;
  const adapter = createEsewaAdapter({ secretKey: "sandbox-fixture-key", productCode: "TEST-CODE", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async (url) => {
    requestUrl = new URL(url);
    return jsonResponse({ product_code: "TEST-CODE", transaction_uuid: groupedOrder.id, total_amount: "10000.50", status: "COMPLETE", ref_id: "REF-GROUPED" });
  } });

  const result = await adapter.verifyCallback({ data: signedEsewaCallback({ amount: "10,000.50" }) }, groupedOrder);
  assert.equal(requestUrl.searchParams.get("total_amount"), "10000.50");
  assert.deepEqual(result, { provider: "esewa", providerReference: "REF-GROUPED", state: "completed", verified: true });
});

test("eSewa rejects tampered callback, wrong order, and non-complete status", async () => {
  let lookups = 0;
  const adapter = createEsewaAdapter({ secretKey: "sandbox-fixture-key", productCode: "TEST-CODE", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async () => {
    lookups++;
    return jsonResponse({ product_code: "TEST-CODE", transaction_uuid: order.id, total_amount: "999", status: "PENDING", ref_id: null });
  } });
  const bad = signedEsewaCallback().replace(/.$/, "A");
  await assert.rejects(adapter.verifyCallback({ data: bad }, order), PaymentProviderError);
  await assert.rejects(adapter.verifyCallback({ data: signedEsewaCallback({ transactionId: "another-order" }) }, order), PaymentProviderError);
  assert.equal(lookups, 0);
  const pending = await adapter.verifyCallback({ data: signedEsewaCallback({ status: "PENDING" }) }, order);
  assert.deepEqual(pending, { provider: "esewa", providerReference: order.id, state: "pending", verified: false });
  assert.equal(lookups, 1);
});

test("provider registry presents one checkout and verification interface without accepting arbitrary providers", async () => {
  const khalti = createKhaltiAdapter({ secretKey: "sandbox-fixture-key", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async () => jsonResponse({
    pidx: "pidx_12345678", payment_url: "https://test-pay.khalti.com/?pidx=pidx_12345678",
  }) });
  const esewa = createEsewaAdapter({ secretKey: "sandbox-fixture-key", productCode: "TEST-CODE", environment: "sandbox", websiteOrigin: "https://app.example.test", fetchImpl: async () => assert.fail("No status lookup expected") });
  const providers = createPaymentProviderRegistry({ khalti, esewa });
  assert.deepEqual(providers.supportedProviders, ["khalti", "esewa"]);
  assert.deepEqual(await providers.get("khalti").createCheckout({ order, returnUrl: "https://app.example.test/return", websiteUrl: "https://app.example.test" }), {
    provider: "khalti", type: "redirect", reference: "pidx_12345678", url: "https://test-pay.khalti.com/?pidx=pidx_12345678",
  });
  const form = await providers.get("esewa").createCheckout({ order, successUrl: "https://app.example.test/return", failureUrl: "https://app.example.test/failed" });
  assert.equal(form.provider, "esewa");
  assert.equal(form.type, "form");
  assert.equal(form.actionUrl, "https://rc-epay.esewa.com.np/api/epay/main/v2/form");
  assert.throws(() => providers.get("unknown"), PaymentProviderError);
});
