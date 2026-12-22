function nepalPhoneKeys(raw) {
  if (typeof raw !== "string" || !/^\+?[\d().\s-]+$/.test(raw.trim())) return null;
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  const explicitInternational = trimmed.startsWith("+") || digits.startsWith("00");
  const international = explicitInternational || /^977\d{8,10}$/.test(digits);
  const national = international ? digits.replace(/^(?:00)?977/, "") : digits;
  if (international && !/^(?:00)?977/.test(digits)) return null;
  const local = national.replace(/^0/, "");
  const mobile = /^9[678]\d{8}$/.test(local);
  const landline = /^(?:1\d{7}|[2-9]\d{8})$/.test(local);
  if (!mobile && !landline) return null;
  return { phone: `+977${local}`, keys: [`977${local}`, local, `0${local}`, `00977${local}`] };
}
module.exports = { nepalPhoneKeys };
