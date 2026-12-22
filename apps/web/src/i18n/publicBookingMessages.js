const en = {
  language: "Language", title: "Book an appointment", opening: "Choose your service, employee and time, then review your booking.",
  service: "Choose a service", employee: "Choose an employee", any: "Any Available Employee", dateTime: "Choose a date and time",
  date: "Date", contact: "Your contact details", name: "Full name", phone: "Nepalese phone number", email: "Email (optional)",
  review: "Review your booking", continue: "Continue", back: "Back", submit: "Submit booking", submitting: "Submitting…",
  retry: "Retry", retrySubmission: "Retry the same submission", refreshSlots: "Refresh availability", loading: "Loading…",
  missing: "This booking page is unavailable.", error: "We could not load this information. Please try again.",
  emptyService: "There are no services available for online booking.", emptyStaff: "No employees are currently available for this service.",
  emptySlots: "No times are available on this date. Choose another date.", selected: "Selected", duration: "Duration",
  cost: "Price", location: "Location", preference: "Employee preference", minutes: "min", dateLabel: "Appointment time (Kathmandu)",
  pending: "Awaiting salon approval", confirmed: "Confirmed", expired: "Expired", cancelled: "Cancelled",
  approvalPolicy: "The salon must approve your booking request.", automaticPolicy: "An available slot is confirmed when you submit.",
  cancellationInstructions: "Cancellation instructions", reschedulingInstructions: "Rescheduling instructions",
  approvalReceipt: "Your booking request has been submitted. The salon must confirm your appointment within 30 minutes.",
  expiredReceipt: "The hold expired before the salon confirmed. This booking no longer reserves a slot.",
  receipt: "Booking receipt", reference: "Booking reference", deadline: "Confirmation deadline (Kathmandu)",
  stale: "That time is no longer available. Choose another time.", changed: "The service changed. Review the updated price and duration before booking.",
  unresolved: "The booking result is unknown. Retry this same submission before choosing another time.",
  invalid: "Check your contact details and try again.", limit: "Too many requests. Wait a moment and retry the same submission.",
  unable: "We could not submit the booking. Please try again.", schedulingZone: "Times shown in Asia/Kathmandu",
};
const ne = {
  language: "भाषा", title: "अपोइन्टमेन्ट बुक गर्नुहोस्", service: "सेवा छान्नुहोस्", employee: "कर्मचारी छान्नुहोस्",
  any: "कुनै पनि उपलब्ध कर्मचारी", date: "मिति", continue: "अगाडि", back: "पछाडि", confirmed: "पुष्टि भएको",
  contact: "सम्पर्क विवरण", review: "बुकिङ समीक्षा", reference: "बुकिङ सन्दर्भ", receipt: "बुकिङ रसिद",
  cancellationInstructions: "बुकिङ रद्द गर्ने निर्देशन", reschedulingInstructions: "बुकिङको समय बदल्ने निर्देशन",
};
const hi = {
  language: "भाषा", title: "अपॉइंटमेंट बुक करें", service: "सेवा चुनें", employee: "कर्मचारी चुनें",
  any: "कोई भी उपलब्ध कर्मचारी", date: "तारीख", continue: "आगे", back: "वापस", confirmed: "पुष्टि हुई",
  contact: "संपर्क विवरण", review: "बुकिंग की समीक्षा", reference: "बुकिंग संदर्भ", receipt: "बुकिंग रसीद",
  cancellationInstructions: "बुकिंग रद्द करने के निर्देश", reschedulingInstructions: "बुकिंग का समय बदलने के निर्देश",
};

export const bookingLocales = { en: "English", ne: "नेपाली", hi: "हिन्दी" };
const messages = { en, ne, hi };
export const bookingMessage = (locale, key) => messages[locale]?.[key] || en[key];
export const bookingTimezone = "Asia/Kathmandu";
export const bookingPrice = (locale, amount) => new Intl.NumberFormat(locale, { style: "currency", currency: "NPR", currencyDisplay: "code" }).format(amount);
export const bookingDateTime = (locale, date, time) => new Intl.DateTimeFormat(locale, {
  timeZone: bookingTimezone, dateStyle: "medium", ...(time && { timeStyle: "short" }),
}).format(new Date(time ? `${date}T${time}:00+05:45` : `${date}T00:00:00Z`));
