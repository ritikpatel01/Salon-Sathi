import api from "./axios.js";

export class PublicBookingError extends Error {
  constructor(status, code) {
    super(code || "BOOKING_UNAVAILABLE");
    this.status = status;
    this.code = code;
  }
}

async function request(path, { signal, method = "GET", body, headers = {} } = {}) {
  const response = await fetch(`${api.defaults.baseURL.replace(/\/$/, "")}${path}`, {
    credentials: "include", cache: "no-store", redirect: "error", signal, method,
    headers: { "X-SalonSathi-Session": "anonymous", ...headers },
    ...(body && { body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) throw new PublicBookingError(response.status, result.code);
  return result;
}

const root = (slug) => `/public/booking/${encodeURIComponent(slug)}`;
export const getBookingSalon = (slug, signal) => request(root(slug), { signal });
export const getBookingEmployees = (slug, serviceId, signal) =>
  request(`${root(slug)}/staff?${new URLSearchParams({ serviceId })}`, { signal });
export const getBookingSlots = (slug, selection, signal) =>
  request(`${root(slug)}/availability?${new URLSearchParams(selection)}`, { signal });

export async function submitBooking(slug, attempt, send = request) {
  for (let index = 0; index < 2; index++) {
    const { csrfToken } = await send("/csrf-token", { signal: AbortSignal.timeout(10_000) });
    try {
      return await send(`${root(slug)}/appointments`, {
        method: "POST", body: attempt.body, signal: AbortSignal.timeout(35_000),
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken, "Idempotency-Key": attempt.key },
      });
    } catch (error) {
      if (index || error.code !== "EBADCSRFTOKEN") throw error;
    }
  }
}
