import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import react from "@vitejs/plugin-react";
import { build } from "vite";

function browserTests({ createElement, createRoot, flushSync, AuthContext, MemoryRouter, Route, Routes, OwnerOnboarding, OwnerDashboardEntry, ProtectedRoute, Dashboard, api }) {
  const container = document.getElementById("root");
  const result = document.getElementById("result");
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const waitFor = async (text) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (container.textContent.includes(text)) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Missing expected text: ${text}`);
  };
  const setField = (labelText, value) => {
    const label = [...container.querySelectorAll("label")].find((item) => item.textContent.includes(labelText));
    check(label, `Missing field label: ${labelText}`);
    const input = label.querySelector("input");
    check(input, `Missing input: ${labelText}`);
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const click = (label) => {
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent.trim().endsWith(label));
    check(button && !button.disabled, `Missing enabled button: ${label}`);
    flushSync(() => button.click());
  };

  let salonCreated = false;
  let onboardingCompleted = false;
  let exposeSetup = true;
  let failSetup = false;
  let failCatalogue = false;
  let services = [];
  let signedInOwner;
  const calls = [];
  const salon = { _id: "salon", salonName: "Fixture Salon", phone: "+977 9800000000", email: "", description: "", workingHours: {}, address: { street: "Main Road", city: "Birgunj", country: "Nepal" } };
  const salonError = (config, status, code) => Object.assign(new Error("Offline fixture"), { config, response: { config, status, data: { code } } });
  api.defaults.adapter = async (config) => {
    calls.push(`${config.method}:${config.url}`);
    if (config.url === "/csrf-token") return { config, status: 200, data: { csrfToken: "offline-csrf" }, headers: {} };
    if (config.url === "/auth/login") return { config, status: 200, data: { sessionScope: "a".repeat(32), csrfToken: "new-session-csrf" }, headers: {} };
    if (config.url === "/salons/my-salon" && config.method === "get") {
      if (failSetup) throw salonError(config, 503);
      if (signedInOwner === "other-owner") {
        return { config, status: 200, data: { success: true, salon: { _id: "other-salon", onboardingCompleted: false } }, headers: {} };
      }
      if (!salonCreated) throw salonError(config, 404, "SALON_PROFILE_NOT_FOUND");
      return { config, status: 200, data: { success: true, salon: { ...salon, ...(exposeSetup && { onboardingCompleted }) } }, headers: {} };
    }
    if (config.url === "/services" && config.method === "get") {
      if (failCatalogue) throw salonError(config, 503);
      return { config, status: 200, data: { services }, headers: {} };
    }
    if (config.url === "/salons" && config.method === "post") { salonCreated = true; return { config, status: 201, data: { salon }, headers: {} }; }
    if (config.url === "/services" && config.method === "post") {
      onboardingCompleted = true;
      services = [{ ...JSON.parse(config.data), _id: "service", isArchived: false }];
      return { config, status: 201, data: { service: services[0] }, headers: {} };
    }
    if (config.url === "/services/service/restore" && config.method === "patch") {
      services = [{ ...services[0], isArchived: false, isAvailable: false }];
      return { config, status: 200, data: { service: services[0] }, headers: {} };
    }
    if (config.url === "/services/service" && config.method === "put") {
      services = [{ ...services[0], ...JSON.parse(config.data) }];
      return { config, status: 200, data: { service: services[0] }, headers: {} };
    }
    throw new Error(`Unexpected request: ${config.method} ${config.url}`);
  };

  const root = createRoot(container);
  const owner = { id: "owner", role: "salonOwner", name: "Fixture Owner", preferredLanguage: "en" };
  let mountKey = 0;
  const visitDashboard = (user = owner, remount = true) => {
    signedInOwner = user?.id;
    if (remount) mountKey += 1;
    flushSync(() => root.render(createElement(AuthContext.Provider, { value: { user } },
      createElement(MemoryRouter, { key: mountKey, initialEntries: ["/owner/dashboard"] },
        createElement(Routes, null,
          createElement(Route, { element: createElement(ProtectedRoute, { allowedRoles: ["salonOwner"] }) },
            createElement(Route, { path: "/owner/onboarding", element: createElement(OwnerOnboarding) }),
            createElement(Route, { path: "/owner/dashboard", element: createElement(OwnerDashboardEntry, null, createElement(Dashboard)) }),
          ),
          createElement(Route, { path: "/login", element: createElement("p", null, "Sign in required") }),
        ),
      ),
    )));
  };

  return (async () => {
    try {
      visitDashboard();
      await waitFor("Business profile and hours");
      setField("Salon name", "Fixture Salon");
      setField("Business phone", "+977 9800000000");
      setField("Street address", "Main Road");
      setField("City", "Birgunj");
      container.querySelector("form").requestSubmit();
      await waitFor("Add your first service");
      visitDashboard();
      await waitFor("Add your first service");
      setField("Service name", "Haircut");
      setField("Category", "Hair");
      setField("Price (NPR)", "500");
      setField("Duration (minutes)", "30");
      container.querySelector("form").requestSubmit();
      await waitFor("Welcome, Fixture Owner");
      check(salonCreated && onboardingCompleted && services.length === 1, "Onboarding steps did not persist the profile and service");
      check(!calls.includes("get:/services"), "The dashboard entry check read the catalogue");
      const service = services[0];
      for (const [catalogue, label] of [
        [[{ ...service, isAvailable: false, isArchived: true }], "Archived"],
        [[{ ...service, isAvailable: false }], "Unavailable"],
        [[], "No services yet"],
      ]) {
        services = catalogue;
        visitDashboard();
        await waitFor("Welcome, Fixture Owner");
        click("Services");
        if (catalogue.length) await waitFor("Haircut");
        await waitFor(label);
        if (label === "Archived") {
          click("Restore");
          await waitFor("Service restored.");
        }
        if (label === "Unavailable") {
          click("Edit");
          flushSync(() => container.querySelector('input[name="isAvailable"]').click());
          click("Save changes");
          await waitFor("Service updated");
          check(services[0].isAvailable, "Re-enabling did not save the updated availability");
        }
      }

      visitDashboard(null);
      await waitFor("Sign in required");
      await api.post("/auth/login", {});
      failCatalogue = true;
      visitDashboard();
      await waitFor("Welcome, Fixture Owner");
      click("Services");
      await waitFor("The server could not load services.");

      failSetup = true;
      visitDashboard();
      await waitFor("We could not load your salon setup.");
      check(!container.textContent.includes("Welcome, Fixture Owner"), "An API failure granted dashboard access");
      failSetup = false;
      exposeSetup = false;
      click("Retry");
      await waitFor("We could not load your salon setup.");
      check(!container.textContent.includes("Welcome, Fixture Owner"), "Missing setup state granted dashboard access");
      exposeSetup = true;
      click("Retry");
      await waitFor("Welcome, Fixture Owner");

      visitDashboard({ ...owner, id: "other-owner", name: "Other Owner" }, false);
      await waitFor("Add your first service");
      check(!container.textContent.includes("Welcome,"), "The previous owner's dashboard was reused");
      check(calls.includes("patch:/auth/me/language") === false, "Onboarding unexpectedly changed language preference");
      result.textContent = "passed";
    } catch (error) {
      result.textContent = error.message;
      throw error;
    } finally { flushSync(() => root.unmount()); }
  })();
}

test("owner setup and dashboard access survive catalogue changes, route remount, and a new login", async (t) => {
  const run = promisify(execFile);
  const chrome = env.CHROME_BIN || "google-chrome";
  try { await run(chrome, ["--version"]); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    t.skip("Chrome is required for this browser workflow test.");
    return;
  }

  const directory = await mkdtemp(join(tmpdir(), "salon-onboarding-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("./OwnerOnboarding.test.js", import.meta.url));
  const [{ output }] = await build({
    configFile: false,
    envDir: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [react(), {
      name: "owner-onboarding-browser-test",
      resolveId: (id) => id === entry ? entry : null,
      load: (id) => id === entry ? `
        import { createElement } from "react";
        import { createRoot } from "react-dom/client";
        import { flushSync } from "react-dom";
        import AuthContext from "../context/AuthContext.js";
        import { MemoryRouter, Route, Routes } from "react-router-dom";
        import OwnerOnboarding from "./OwnerOnboarding.jsx";
        import OwnerDashboardEntry from "../components/OwnerDashboardEntry.jsx";
        import ProtectedRoute from "../components/ProtectedRoute.jsx";
        import Dashboard from "./Dashboard.jsx";
        import api from "../api/axios.js";
        const result = document.getElementById("result");
        (${browserTests.toString()})({ createElement, createRoot, flushSync, AuthContext, MemoryRouter, Route, Routes, OwnerOnboarding, OwnerDashboardEntry, ProtectedRoute, Dashboard, api })
          .catch((error) => { result.textContent = error.message; });
      ` : null,
    }],
    build: { write: false, lib: { entry, name: "ownerOnboardingTest", formats: ["iife"] } },
  });
  const page = join(directory, "index.html");
  const script = output.find((item) => item.type === "chunk" && item.isEntry);
  await writeFile(join(directory, "test.js"), script.code);
  await writeFile(page, '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src none; script-src file:; img-src data:; connect-src none"><div id="root"></div><output id="result">pending</output><script src="test.js"></script>');
  const { stdout } = await run(chrome, [
    "--headless", "--no-sandbox", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND", `--user-data-dir=${join(directory, "profile")}`,
    "--virtual-time-budget=6000", "--dump-dom", pathToFileURL(page).href,
  ], { timeout: 20_000 });
  assert.equal(stdout.match(/<output id="result">(.*?)<\/output>/s)?.[1], "passed");
});
