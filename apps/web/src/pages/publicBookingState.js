export const blankBooking = { serviceId: "", employee: "", date: "", startTime: "", quoteVersion: "" };
export function bookingSelection(current, field, value) {
  if (field === "serviceId") return { ...blankBooking, serviceId: value };
  if (field === "employee") return { ...current, employee: value, date: "", startTime: "", quoteVersion: "" };
  if (field === "date") return { ...current, date: value, startTime: "", quoteVersion: "" };
  return { ...current, [field]: value };
}

export function validBookingContact(contact) {
  const phone = contact.phone.trim().replace(/[().\s-]/g, "");
  const supportedPhone = /^(?:(?:\+|00)?977|0)?(?:9[678]\d{8}|1\d{7}|[2-9]\d{8})$/.test(phone);
  return Boolean(contact.name.trim() && supportedPhone
    && (!contact.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim())));
}

export function createBookingAttempt(selection, contact, generateKey = () => crypto.randomUUID()) {
  return {
    key: generateKey(),
    body: {
      ...selection,
      contact: { name: contact.name.trim(), phone: contact.phone.trim(), ...(contact.email.trim() && { email: contact.email.trim() }) },
    },
  };
}

export function bookingFailure(error) {
  if (error.code === "SLOT_UNAVAILABLE") return "stale";
  if (error.code === "BOOKING_CHANGED") return "changed";
  if (error.status === 429) return "limit";
  if (!error.status || error.status >= 500 || error.status === 404) return "unresolved";
  return error.status === 400 ? "invalid" : "unable";
}
