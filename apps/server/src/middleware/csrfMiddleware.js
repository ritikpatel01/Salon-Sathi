const { doubleCsrf } = require("csrf-csrf");
const { csrfSigningKey } = require("../config/authSecurity");
const { csrfCookieName, isTabSession, requestedSessionScope, requestAuthToken } = require("../config/sessionCookies");

const csrfCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
  path: "/",
});

function csrfForRequest(req) {
  const scope = req.authSessionScope ?? requestedSessionScope(req);
  return doubleCsrf({
    getSecret: () => csrfSigningKey(),
    getSessionIdentifier: () => req.csrfSessionIdentifier || requestAuthToken(req) || "anonymous",
    cookieName: csrfCookieName(scope),
    cookieOptions: {
      ...csrfCookieOptions(),
      ...(isTabSession(scope) && { maxAge: 24 * 60 * 60 * 1000 }),
    },
    ignoredMethods: ["GET", "HEAD", "OPTIONS"],
    getCsrfTokenFromRequest: (request) => request.headers["x-csrf-token"],
  });
}

const generateCsrfToken = (req, res, options) => csrfForRequest(req).generateCsrfToken(req, res, options);
const doubleCsrfProtection = (req, res, next) => {
  const scope = req.authSessionScope ?? requestedSessionScope(req);
  const cookieToken = req.cookies?.[csrfCookieName(scope)];
  const headerToken = req.headers["x-csrf-token"];
  return csrfForRequest(req).doubleCsrfProtection(req, res, (error) => {
    if (error?.code === "EBADCSRFTOKEN") {
      const reason = !cookieToken ? "cookie missing" : !headerToken ? "header missing" : "cookie/header mismatch";
      console.warn(`CSRF verification rejected: ${reason}.`);
    }
    return next(error);
  });
};
const clearScopedCsrfCookie = (res, scope) => res.clearCookie(csrfCookieName(scope), csrfCookieOptions());

function csrfTokenResponse(req, res) {
  res.set("Cache-Control", "no-store");
  return res.status(200).json({ success: true, csrfToken: generateCsrfToken(req, res) });
}

module.exports = { generateCsrfToken, doubleCsrfProtection, clearScopedCsrfCookie, csrfTokenResponse };
