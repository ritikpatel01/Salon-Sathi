import test from "node:test";
import assert from "node:assert/strict";
import axios, { AxiosError } from "axios";
import api, { fetchCsrfToken } from "./axios.js";

const csrfError = (config) => new AxiosError(
  "Request failed with status code 403",
  AxiosError.ERR_BAD_REQUEST,
  config,
  null,
  {
    status: 403,
    statusText: "Forbidden",
    headers: {},
    config,
    data: {
      success: false,
      code: "EBADCSRFTOKEN",
      message: "Invalid CSRF token. Please refresh and try again.",
    },
  }
);

const setAdapter = (adapter) => {
  api.defaults.adapter = adapter;
};

const response = (config, data, status = 200) => ({
  status,
  statusText: "OK",
  headers: {},
  config,
  data,
});

test("fetchCsrfToken shares concurrent refresh requests", async () => {
  let refreshCount = 0;
  setAdapter(async (config) => {
    assert.equal(config.url, "/csrf-token");
    refreshCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return response(config, { csrfToken: "single-flight-token" });
  });

  const [first, second] = await Promise.all([
    fetchCsrfToken(),
    fetchCsrfToken(),
  ]);

  assert.equal(first, "single-flight-token");
  assert.equal(second, "single-flight-token");
  assert.equal(refreshCount, 1);
});

test("CSRF rejection refreshes once and retries protected requests", async () => {
  const cases = [
    "/auth/logout",
    "/staff/me/profile",
    "/appointments",
    "/appointments/appointment-id",
    "/appointments/appointment-id/cancel",
  ];
  let currentToken = "old-token";
  const attempts = new Map();
  let refreshCount = 0;

  setAdapter(async (config) => {
    if (config.url === "/auth/login") {
      currentToken = "old-token";
      return response(config, { csrfToken: currentToken });
    }
    if (config.url === "/csrf-token") {
      refreshCount += 1;
      currentToken = "fresh-token";
      return response(config, { csrfToken: currentToken });
    }

    const attempt = (attempts.get(config.url) || 0) + 1;
    attempts.set(config.url, attempt);
    assert.equal(config.withCredentials, true);

    if (attempt === 1) {
      assert.equal(config.headers["x-csrf-token"], currentToken);
      return Promise.reject(csrfError(config));
    }

    assert.equal(config.headers["x-csrf-token"], "fresh-token");
    return response(config, { success: true, csrfToken: currentToken });
  });

  await api.post("/auth/login");
  for (const path of cases) {
    await api.post(path);
    assert.equal(attempts.get(path), 2, `${path} should be retried once`);
  }
  assert.equal(refreshCount, cases.length);
});

test("simultaneous CSRF failures share a refresh", async () => {
  let refreshCount = 0;
  const attempts = new Map();

  setAdapter(async (config) => {
    if (config.url === "/csrf-token") {
      refreshCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return response(config, { csrfToken: "parallel-fresh-token" });
    }

    const attempt = (attempts.get(config.url) || 0) + 1;
    attempts.set(config.url, attempt);
    if (attempt === 1) return Promise.reject(csrfError(config));
    assert.equal(config.headers["x-csrf-token"], "parallel-fresh-token");
    return response(config, { success: true });
  });

  // Prime the in-memory token without racing the two protected requests.
  setAdapter(async (config) => response(config, { csrfToken: "parallel-old-token" }));
  await fetchCsrfToken();
  setAdapter(async (config) => {
    if (config.url === "/csrf-token") {
      refreshCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return response(config, { csrfToken: "parallel-fresh-token" });
    }
    const attempt = (attempts.get(config.url) || 0) + 1;
    attempts.set(config.url, attempt);
    if (attempt === 1) return Promise.reject(csrfError(config));
    assert.equal(config.headers["x-csrf-token"], "parallel-fresh-token");
    return response(config, { success: true });
  });
  refreshCount = 0;
  await Promise.all([api.post("/staff/a"), api.post("/appointments/b")]);
  assert.equal(refreshCount, 1);
  assert.equal(attempts.get("/staff/a"), 2);
  assert.equal(attempts.get("/appointments/b"), 2);
});

test("ordinary 403 is not retried and repeated CSRF rejection stops after one retry", async () => {
  let refreshCount = 0;
  let ordinaryAttempts = 0;
  let csrfAttempts = 0;

  setAdapter(async (config) => {
    if (config.url === "/csrf-token") {
      refreshCount += 1;
      return response(config, { csrfToken: `fresh-${refreshCount}` });
    }
    if (config.url === "/ordinary-forbidden") {
      ordinaryAttempts += 1;
      return Promise.reject(new AxiosError("Forbidden", "ERR_BAD_REQUEST", config, null, {
        status: 403,
        statusText: "Forbidden",
        headers: {},
        config,
        data: { message: "Not authorized" },
      }));
    }
    csrfAttempts += 1;
    return Promise.reject(csrfError(config));
  });

  await fetchCsrfToken();
  refreshCount = 0;
  await assert.rejects(api.post("/ordinary-forbidden"));
  assert.equal(ordinaryAttempts, 1);
  assert.equal(refreshCount, 0);

  await assert.rejects(api.post("/always-invalid"));
  assert.equal(csrfAttempts, 2);
  assert.equal(refreshCount, 1);
});

test("successful login token rotation is used by the next mutation", async () => {
  let observedToken;
  setAdapter(async (config) => {
    if (config.url === "/auth/login") {
      return response(config, { csrfToken: "post-login-token", user: { role: "owner" } });
    }
    observedToken = config.headers["x-csrf-token"];
    return response(config, { success: true });
  });

  await api.post("/auth/login");
  await api.post("/staff/profile");
  assert.equal(observedToken, "post-login-token");
});

test("logout with a valid token is sent once", async () => {
  let logoutAttempts = 0;
  let observedToken;
  setAdapter(async (config) => {
    if (config.url === "/auth/logout") {
      logoutAttempts += 1;
      observedToken = config.headers["x-csrf-token"];
      return response(config, { success: true, csrfToken: "anonymous-token" });
    }
    return response(config, { csrfToken: "valid-logout-token" });
  });

  await fetchCsrfToken();
  await api.post("/auth/logout");
  assert.equal(observedToken, "valid-logout-token");
  assert.equal(logoutAttempts, 1);
});

test("the browser restores its own session selector on reload and clears it on logout", async (t) => {
  const originalWindow = globalThis.window;
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  });
  const storage = new Map();
  globalThis.window = {
    location: { hostname: "localhost", port: "5173" },
    sessionStorage: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  const { default: tab, fetchCsrfToken: fetchForTab } = await import("./axios.js?browser-login");
  const sessionScope = "a".repeat(32);
  tab.defaults.adapter = async (config) => {
    assert.equal(config.headers.get("X-SalonSathi-Session"), "anonymous");
    if (config.url === "/csrf-token") return response(config, { csrfToken: "anonymous-login-token" });
    return response(config, { sessionScope, csrfToken: "staff-csrf" });
  };
  await fetchForTab();
  await tab.post("/auth/login");

  const { default: reloaded, fetchCsrfToken: fetchAfterReload } = await import("./axios.js?browser-reload");
  reloaded.defaults.adapter = async (config) => {
    assert.equal(config.headers.get("X-SalonSathi-Session"), sessionScope);
    if (config.url === "/csrf-token") return response(config, { csrfToken: "staff-csrf" });
    assert.equal(config.headers.get("x-csrf-token"), "staff-csrf");
    return response(config, { sessionScope: null, csrfToken: "anonymous-logout-token" });
  };
  await fetchAfterReload();
  await reloaded.post("/auth/logout");
  assert.equal(storage.size, 0);
});

// Keep the shared Axios instance isolated if this test module is reused.
test.after(() => {
  api.defaults.adapter = axios.defaults.adapter;
});

test("only a current scoped session denial clears the browser selector and notifies its auth context", async (t) => {
  const originalWindow = globalThis.window;
  const sessionKey = "salonsathi:tab-session";
  const initialScope = "a".repeat(32);
  const newScope = "b".repeat(32);
  const storage = new Map([[sessionKey, initialScope]]);
  globalThis.window = {
    location: { hostname: "localhost", port: "5173" },
    sessionStorage: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  };
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  });

  const { default: tab, onSessionDenied, fetchCsrfToken: fetchForTab } = await import("./axios.js?session-denial");
  let denials = 0;
  const unsubscribe = onSessionDenied(() => { denials += 1; });
  t.after(unsubscribe);
  let rejectOldRequest;
  const error = (config, status, code) => new AxiosError(
    "Fixture error", AxiosError.ERR_BAD_REQUEST, config, null, response(config, { code }, status)
  );
  tab.defaults.adapter = async (config) => {
    if (config.url === "/stale") return new Promise((resolve, reject) => {
      rejectOldRequest = () => reject(error(config, 401, "AUTH_REQUIRED"));
    });
    if (config.url === "/csrf-token") return response(config, { csrfToken: "fixture" });
    if (config.url === "/auth/login") return response(config, { sessionScope: newScope, csrfToken: "new-fixture" });
    if (config.url === "/role") throw error(config, 403, "ROLE_FORBIDDEN");
    if (config.url === "/unavailable") throw error(config, 503, "AUTH_UNAVAILABLE");
    throw error(config, 403, "ACCOUNT_INACTIVE");
  };

  const staleRequest = tab.get("/stale").catch((reason) => reason);
  await fetchForTab();
  await tab.post("/auth/login");
  rejectOldRequest();
  await staleRequest;
  await assert.rejects(tab.get("/role"));
  await assert.rejects(tab.get("/unavailable"));
  assert.equal(denials, 0);
  assert.equal(storage.get(sessionKey), newScope);
  await assert.rejects(tab.get("/staff/me/profile"));
  assert.equal(denials, 1);
  assert.equal(storage.has(sessionKey), false);
});

for (const legacyOrdering of [true, false]) {
  test(`a CSRF retry canceled by sign-in does not reach the adapter (binding ${legacyOrdering ? "after" : "before"} the delay)`, async () => {
    const { default: tab, fetchCsrfToken: loadCsrf } = await import(`./axios.js?retry-boundary-${legacyOrdering}`);
    const firstScope = "a".repeat(32);
    const secondScope = "b".repeat(32);
    let signedIn = false;
    let refreshed = false;
    const dispatched = [];
    const pendingRetry = Promise.withResolvers();
    const resumeRetry = Promise.withResolvers();

    tab.defaults.transitional = { ...tab.defaults.transitional, legacyInterceptorReqResOrdering: legacyOrdering };
    tab.interceptors.request.use(async (config) => {
      if (config._csrfRetried) {
        pendingRetry.resolve();
        await resumeRetry.promise;
      }
      return config;
    });
    tab.defaults.adapter = async (config) => {
      if (config.url === "/csrf-token") return response(config, { csrfToken: refreshed ? "first-refreshed" : "initial" });
      if (config.url === "/auth/login") {
        const sessionScope = signedIn ? secondScope : firstScope;
        signedIn = true;
        return response(config, { sessionScope, csrfToken: sessionScope === firstScope ? "first-token" : "second-token" });
      }
      dispatched.push([config.headers.get("X-SalonSathi-Session"), config.headers.get("x-csrf-token")]);
      if (config.url === "/work") {
        refreshed = true;
        throw csrfError(config);
      }
      return response(config, {});
    };

    await loadCsrf();
    await tab.post("/auth/login");
    const oldWork = tab.post("/work");
    const rejection = assert.rejects(oldWork, (error) => axios.isCancel(error));
    await pendingRetry.promise;
    await tab.post("/auth/login");
    resumeRetry.resolve();
    await rejection;
    await tab.post("/new-work");
    assert.deepEqual(dispatched, [[firstScope, "first-token"], [secondScope, "second-token"]]);
  });
}

test("a same-session CSRF retry sends only the refreshed token for its pinned scope", async () => {
  const { default: tab, fetchCsrfToken: loadCsrf } = await import("./axios.js?bound-retry-success");
  const scope = "c".repeat(32);
  const sent = [];
  tab.defaults.adapter = async (config) => {
    if (config.url === "/csrf-token") return response(config, { csrfToken: sent.length ? "refreshed" : "anonymous" });
    if (config.url === "/auth/login") return response(config, { sessionScope: scope, csrfToken: "original" });
    sent.push([config.headers.get("X-SalonSathi-Session"), config.headers.get("x-csrf-token")]);
    if (sent.length === 1) throw csrfError(config);
    return response(config, { success: true });
  };
  await loadCsrf();
  await tab.post("/auth/login");
  assert.equal((await tab.post("/work")).data.success, true);
  assert.deepEqual(sent, [[scope, "original"], [scope, "refreshed"]]);
});
