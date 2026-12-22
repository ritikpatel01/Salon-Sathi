class PaymentProviderError extends Error {
  constructor(message = "Payment provider could not verify the transaction.") {
    super(message);
    this.name = "PaymentProviderError";
  }
}

function positiveMinorAmount(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new PaymentProviderError("Invalid server-calculated payment amount.");
  return value;
}

function minorToRupees(value) {
  positiveMinorAmount(value);
  const rupees = Math.floor(value / 100);
  const paisa = value % 100;
  return `${rupees}.${String(paisa).padStart(2, "0")}`;
}

function rupeesToMinor(value) {
  const text = String(value);
  // eSewa formats callback amounts with optional, strict thousands grouping;
  // provider status responses may use the same number without grouping.
  if (!/^(?:(?:0|[1-9]\d*)|(?:[1-9]\d{0,2}(?:,\d{3})+))(?:\.\d{1,2})?$/.test(text)) return null;
  const [rupees, fraction = ""] = text.replaceAll(",", "").split(".");
  const amount = BigInt(rupees) * 100n + BigInt(fraction.padEnd(2, "0"));
  return amount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(amount) : null;
}

module.exports = { PaymentProviderError, positiveMinorAmount, minorToRupees, rupeesToMinor };
