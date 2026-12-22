export function isMissingSalon(error) {
  return error.response?.status === 404 && error.response.data?.code === "SALON_PROFILE_NOT_FOUND";
}

export function readOwnerSetup(data) {
  const salon = data?.salon;
  if (data?.success !== true || typeof salon?._id !== "string" || !salon._id.trim()
    || typeof salon.onboardingCompleted !== "boolean") {
    throw new Error("Invalid salon setup response.");
  }
  return salon;
}
