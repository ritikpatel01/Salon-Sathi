export const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

const profileFields = ["salonName", "description", "phone", "email", "logo"];
const addressFields = ["street", "city", "state", "country", "postalCode"];
const clockTime = /^([01]\d|2[0-3]):[0-5]\d$/;
// Match the server's Zod email format. The server still validates every update.
const contactEmail = /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

export function profileForm(salon, draft = {}) {
  return {
    ...Object.fromEntries(profileFields.map((key) => [key, salon[key] ?? ""])),
    ...Object.fromEntries(addressFields.map((key) => [key, salon.address?.[key] ?? (key === "country" ? "Nepal" : "")])),
    ...draft,
  };
}

function draftField(draft, key, value, unchanged) {
  const next = { ...draft };
  if (unchanged) delete next[key];
  else next[key] = value;
  return next;
}

export function editProfileDraft(draft, salon, key, value) {
  return draftField(draft, key, value, value === profileForm(salon)[key]);
}

export function prepareProfile(draft, salon) {
  const previous = profileForm(salon);
  const form = { ...previous, ...draft };
  const values = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value.trim()]));
  values.email = values.email.toLowerCase();
  const { salonName, description, phone, email, logo, street, city, country } = values;
  if (salonName.length < 2 || salonName.length > 100) return { error: "Enter a salon name between 2 and 100 characters." };
  if (description.length > 1000) return { error: "Keep the description to 1,000 characters or fewer." };
  if (phone.length > 20 || !/^\+?[\d ()-]+$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ""))) {
    return { error: "Enter a business phone number with 7 to 15 digits." };
  }
  if (email && (email.length > 254 || !contactEmail.test(email))) return { error: "Enter a valid salon contact email." };
  if (logo) {
    try {
      const url = new URL(logo);
      if (url.protocol !== "https:" || url.username || url.password) return { error: "Enter an HTTPS logo URL without credentials." };
    } catch {
      return { error: "Enter an HTTPS logo URL without credentials." };
    }
  }
  if ([street, city, country].some((value) => value.length < 2)) return { error: "Enter the street address, city and country." };

  const changes = (keys) => Object.fromEntries(keys.filter((key) => form[key] !== previous[key] && values[key] !== previous[key])
    .map((key) => [key, values[key]]));
  const address = changes(addressFields);
  return { body: { ...changes(profileFields), ...(Object.keys(address).length > 0 && { address }) } };
}

export function hoursForm(salon, draft = {}) {
  return Object.fromEntries(weekdays.map((day) => {
    const stored = salon.workingHours?.[day] ?? "";
    const [opening, closing, extra] = stored.split("-");
    const valid = extra === undefined && clockTime.test(opening) && clockTime.test(closing);
    const edits = draft[day];
    // Keep a dirty time visible if the saved day has since been closed.
    return [day, { enabled: Boolean(stored || edits), opening: valid ? opening : "", closing: valid ? closing : "", ...edits }];
  }));
}

export function editHoursDraft(draft, salon, day, changes) {
  const saved = hoursForm(salon)[day];
  const edits = { ...draft[day] };
  for (const [key, value] of Object.entries(changes)) {
    if (value === saved[key]) delete edits[key];
    else edits[key] = value;
  }
  if (changes.enabled === false && ("opening" in edits || "closing" in edits)) edits.enabled = false;
  return draftField(draft, day, edits, Object.keys(edits).length === 0);
}

export function prepareHours(draft, salon) {
  const form = hoursForm(salon, draft);
  const workingHours = {};
  for (const day of weekdays) {
    const { enabled, opening, closing } = form[day];
    if (enabled && (!clockTime.test(opening) || !clockTime.test(closing) || closing <= opening)) {
      return { error: `Enter an opening and later closing time for ${day[0].toUpperCase()}${day.slice(1)}.` };
    }
    const next = enabled ? `${opening}-${closing}` : "";
    if (next !== (salon.workingHours?.[day] ?? "")) workingHours[day] = next;
  }
  return { body: Object.keys(workingHours).length ? { workingHours } : {} };
}
