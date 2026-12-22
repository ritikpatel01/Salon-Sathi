const linkName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function bookingForm(settings, draft = {}) {
  return {
    enabled: settings.enabled, slug: settings.slug ?? "", confirmationMode: settings.confirmationMode,
    minimumLeadMinutes: String(settings.minimumLeadMinutes), bookingHorizonDays: String(settings.bookingHorizonDays),
    showPhone: settings.showPhone, cancellationInstructions: settings.cancellationInstructions ?? "",
    reschedulingInstructions: settings.reschedulingInstructions ?? "", ...draft,
  };
}

export function editBookingDraft(draft, settings, key, value) {
  const next = { ...draft };
  if (value === bookingForm(settings)[key]) delete next[key];
  else next[key] = value;
  return next;
}

export function prepareBooking(draft, saved) {
  const form = bookingForm(saved, draft);
  const slug = form.slug.trim().toLowerCase();
  if (saved.slug && slug !== saved.slug) return { error: "The booking link name is permanent. Use the saved link name before retrying." };
  if ((form.enabled || slug) && (slug.length < 3 || slug.length > 64 || !linkName.test(slug))) {
    return { error: "Enter a booking link name with 3 to 64 lowercase letters, numbers or single hyphens between words." };
  }
  const lead = Number(form.minimumLeadMinutes);
  const horizon = Number(form.bookingHorizonDays);
  if (!/^\d+$/.test(form.minimumLeadMinutes) || lead > 1440) return { error: "Enter a lead time from 0 to 1440 minutes." };
  if (form.confirmationMode === "approval" && lead < 30) return { error: "Approval mode requires at least 30 minutes of lead time." };
  if (!/^\d+$/.test(form.bookingHorizonDays) || horizon < 1 || horizon > 30) return { error: "Enter a booking window from 1 to 30 days." };

  const cancellationInstructions = form.cancellationInstructions.trim();
  const reschedulingInstructions = form.reschedulingInstructions.trim();
  if (cancellationInstructions.length > 500 || reschedulingInstructions.length > 500) {
    return { error: "Keep each set of instructions to 500 characters or fewer." };
  }
  const normalized = { ...form, slug, minimumLeadMinutes: lead, bookingHorizonDays: horizon, cancellationInstructions, reschedulingInstructions };
  const previous = { ...bookingForm(saved), minimumLeadMinutes: saved.minimumLeadMinutes, bookingHorizonDays: saved.bookingHorizonDays };
  return { body: Object.fromEntries(Object.entries(normalized).filter(([key, value]) => value !== previous[key])) };
}
