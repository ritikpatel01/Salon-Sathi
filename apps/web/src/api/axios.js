import axios from "axios";

const browser = typeof window !== "undefined";
const sessionKey = "salonsathi:tab-session";
const isTabSession = (value) => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);

function initialScope() {
  if (!browser) return undefined;
  try {
    const savedScope = window.sessionStorage.getItem(sessionKey);
    if (isTabSession(savedScope)) return savedScope;
  } catch {
    // A browser that blocks storage can still use this session until the page reloads.
  }
  return "anonymous";
}

let sessionScope = initialScope();
let sessionGeneration = 0;
let csrfToken = null;
let csrfRefresh = null;
const sessionListeners = new Set();

export const isSessionDenial = (error) => {
  const { status, data } = error.response || {};
  return (status === 401 && data?.code === "AUTH_REQUIRED")
    || (status === 403 && ["ACCOUNT_INACTIVE", "STAFF_ACCESS_DENIED"].includes(data?.code));
};

export const isCurrentSession = (config) => config?._sessionGeneration === sessionGeneration
  && config._sessionScope === sessionScope;

export function onSessionDenied(listener) {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

function storeSessionScope(scope) {
  sessionGeneration += 1;
  sessionScope = scope ?? "anonymous";
  csrfToken = null;
  if (!browser) return;
  try {
    if (scope) window.sessionStorage.setItem(sessionKey, scope);
    else window.sessionStorage.removeItem(sessionKey);
  } catch {
    // The in-memory scope still applies to current requests.
  }
}

const transport = axios.create({
  baseURL: import.meta.env && import.meta.env.SALONSATHI_LOCAL_API
    ? "/api"
    : import.meta.env?.VITE_API_BASE_URL,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

// Capture at invocation, before Axios can queue asynchronous request interceptors.
function bindSession(config) {
  if (config._sessionGeneration !== undefined) return config;
  return { ...config, _sessionScope: sessionScope, _sessionGeneration: sessionGeneration,
    _sessionCsrfToken: config._sessionCsrfToken ?? csrfToken };
}

const api = {
  defaults: transport.defaults,
  interceptors: transport.interceptors,
  request: (config) => transport.request(bindSession(config)),
  get: (url, config) => api.request({ ...config, url, method: "get" }),
  delete: (url, config) => api.request({ ...config, url, method: "delete" }),
  post: (url, data, config) => api.request({ ...config, url, data, method: "post" }),
  put: (url, data, config) => api.request({ ...config, url, data, method: "put" }),
  patch: (url, data, config) => api.request({ ...config, url, data, method: "patch" }),
};

// A CSRF refresh belongs to the session that started it.
export const fetchCsrfToken = () => {
  const scope = sessionScope;
  const generation = sessionGeneration;
  if (csrfRefresh?.generation === generation) return csrfRefresh.promise;
  const promise = api.get("/csrf-token", { timeout: 10_000, _sessionScope: scope, _sessionGeneration: generation })
    .then((response) => {
      if (!isCurrentSession(response.config)) throw new axios.CanceledError("The session changed.");
      return response.data.csrfToken;
    })
    .finally(() => {
      if (csrfRefresh?.promise === promise) csrfRefresh = null;
    });
  csrfRefresh = { generation, promise };
  return promise;
};

export const ensureCsrfToken = () => csrfToken ? Promise.resolve(csrfToken) : fetchCsrfToken();
export const getSessionScope = () => sessionScope;

api.interceptors.request.use((config) => {
  if (!isCurrentSession(config)) throw new axios.CanceledError("The session changed.");

  if (config._sessionScope) config.headers.set("X-SalonSathi-Session", config._sessionScope);
  else config.headers.delete("X-SalonSathi-Session");

  if (!["get", "head", "options"].includes(config.method?.toLowerCase())) {
    if (!config._sessionCsrfToken) throw new Error("CSRF token missing. Fetch a CSRF token first.");
    config.headers.set("x-csrf-token", config._sessionCsrfToken);
  }

  const adapter = config._sessionAdapter ?? axios.getAdapter(config.adapter, config);
  config._sessionAdapter = adapter;
  const { _sessionGeneration, _sessionScope, _sessionCsrfToken } = config;
  config.adapter = (dispatchConfig) => {
    if (!isCurrentSession({ _sessionGeneration, _sessionScope })) {
      return Promise.reject(new axios.CanceledError("The session changed.", dispatchConfig));
    }
    // Enforce the captured headers at the transport boundary, even after other interceptors.
    if (_sessionScope) dispatchConfig.headers.set("X-SalonSathi-Session", _sessionScope);
    else dispatchConfig.headers.delete("X-SalonSathi-Session");
    if (_sessionCsrfToken) dispatchConfig.headers.set("x-csrf-token", _sessionCsrfToken);
    else dispatchConfig.headers.delete("x-csrf-token");
    return adapter(dispatchConfig);
  };
  return config;
}, (error) => { throw error; }, { synchronous: true });

api.interceptors.response.use(
  (response) => {
    // An in-flight CSRF response from the previous sign-in cannot replace the current token.
    if (isCurrentSession(response.config)) {
      const nextScope = response.data?.sessionScope;
      if (isTabSession(nextScope) || nextScope === null) storeSessionScope(nextScope);
      if (response.data?.csrfToken) csrfToken = response.data.csrfToken;
    }
    return response;
  },
  async (error) => {
    const request = error.config;
    if (request && isCurrentSession(request) && sessionScope !== "anonymous"
      && request.url !== "/auth/login" && isSessionDenial(error)) {
      storeSessionScope(null);
      for (const listener of sessionListeners) listener();
    }
    const isCsrfRejection = error.response?.status === 403 &&
      error.response?.data?.code === "EBADCSRFTOKEN";
    if (!isCsrfRejection || !request || request._csrfRetried || !isCurrentSession(request)) {
      return Promise.reject(error);
    }

    request._csrfRetried = true;

    try {
      const refreshedToken = await fetchCsrfToken();
      if (!isCurrentSession(request)) throw new axios.CanceledError("The session changed.");
      request._sessionCsrfToken = refreshedToken;
      return api.request(request);
    } catch (refreshError) {
      return Promise.reject(axios.isCancel(refreshError) ? refreshError : error);
    }
  }
);

export default api;
