export function resolveApiBaseUrl(configuredUrl, mode, developmentFallback = "http://localhost:5000/api") {
  const production = mode === "production";
  if (configuredUrl === undefined || configuredUrl === null || configuredUrl === "") {
    if (production) throw new Error("VITE_API_BASE_URL must be configured for production builds.");
    return developmentFallback;
  }

  if (typeof configuredUrl !== "string" || !/^https?:\/\/[^/?#\\\s]+/i.test(configuredUrl)
    || /[\p{Cc}\s\\?#]/u.test(configuredUrl)) {
    throw new Error("VITE_API_BASE_URL must be a valid absolute API URL.");
  }

  let parsed;
  try { parsed = new URL(configuredUrl); }
  catch { throw new Error("VITE_API_BASE_URL must be a valid absolute API URL."); }

  const authority = configuredUrl.split("/")[2];
  if (!parsed.hostname || authority.includes("@")) {
    throw new Error("VITE_API_BASE_URL must be a valid absolute API URL without credentials, query, or fragment.");
  }
  if (production && parsed.protocol !== "https:") {
    throw new Error("VITE_API_BASE_URL must use HTTPS in production.");
  }

  return parsed.href.replace(/\/$/, "");
}

