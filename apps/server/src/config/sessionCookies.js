// Cookies for localhost are shared across ports. Give the isolated app its own session.
const { isIsolatedRuntime } = require("./runtime");
const tabSessionHeader = "x-salonsathi-session";
const anonymousTab = "anonymous";
const isTabSession = (scope) => typeof scope === "string" && /^[a-f0-9]{32}$/.test(scope);

const scopedCookie = (base, scope) => scope ? `${base}-${scope}` : base;
const authCookieName = (scope) => scopedCookie(isIsolatedRuntime() ? "salonsathi-test-token" : "token", scope);
const authAudience = () => isIsolatedRuntime() ? "salonsathi-test" : undefined;
const csrfCookieName = (scope) => scopedCookie(
  `${process.env.NODE_ENV === "production" ? "__Host-" : ""}${isIsolatedRuntime() ? "salonsathi-test-" : ""}csrf-token`,
  scope
);

const requestedSessionScope = (req) => {
  const scope = req.headers?.[tabSessionHeader];
  if (scope === undefined) return undefined; // existing clients without a tab selector
  return isTabSession(scope) ? scope : anonymousTab;
};

const requestAuthToken = (req) => {
  const scope = requestedSessionScope(req);
  return scope === anonymousTab ? undefined : req.cookies?.[authCookieName(scope)];
};

module.exports = {
  anonymousTab, authAudience, authCookieName, csrfCookieName,
  isTabSession, requestedSessionScope, requestAuthToken,
};
