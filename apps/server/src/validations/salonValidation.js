const { z } = require("zod");
const { timeToMinutes } = require("../services/appointmentScheduling");

const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const openingHours = z.string().trim().refine((value) => {
  if (value === "") return true;
  const parts = value.split("-").map(timeToMinutes);
  return parts.length === 2 && parts[0] < parts[1];
}, "Use HH:mm-HH:mm with closing later than opening, or leave blank for a closed day.");
const changedHours = z.strictObject(Object.fromEntries(DAYS.map((day) => [day, openingHours.optional()])));

const address = z.strictObject({
  street: z.string().trim().min(2, "Street address is required"),
  city: z.string().trim().min(2, "City is required"),
  state: z.string().trim(),
  country: z.string().trim().min(2, "Country is required"),
  postalCode: z.string().trim(),
});

const profile = z.strictObject({
  salonName: z.string().trim().min(2, "Salon name must be at least 2 characters").max(100),
  description: z.string().trim().max(1000),
  phone: z.string().trim().max(20).refine((value) => /^\+?[\d ()-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, "")), "Enter a valid phone number"),
  email: z.string().trim().toLowerCase().max(254).refine((value) => !value || z.email().safeParse(value).success, "Enter a valid email address"),
  logo: z.string().trim().refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Enter an HTTPS logo URL without credentials, or leave it blank."),
});

const createSalonSchema = profile.extend({
  description: profile.shape.description.default(""),
  email: profile.shape.email.default(""),
  logo: profile.shape.logo.default(""),
  address: address.extend({
    state: address.shape.state.default(""),
    country: address.shape.country.default("Nepal"),
    postalCode: address.shape.postalCode.default(""),
  }),
  workingHours: changedHours.default({}),
});

const hasFields = (value) => Object.keys(value).length > 0;
const updateSalonSchema = profile.partial().extend({
  address: address.partial().refine(hasFields, "Provide at least one address field.").optional(),
  workingHours: changedHours.refine(hasFields, "Provide at least one day.").optional(),
}).refine(hasFields, "Provide at least one field to update.");

module.exports = { createSalonSchema, updateSalonSchema, DAYS, openingHours };
