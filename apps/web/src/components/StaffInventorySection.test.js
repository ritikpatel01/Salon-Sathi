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

function browserTests({ createElement, createRoot, flushSync, StaffInventorySection, api, fetchCsrfToken }) {
  const emptyMessage = "No active products are available.";
  const productError = "Unable to load available products.";
  const productPath = "/staff/me/inventory/products";
  const otherSections = [
    ["stock-requests", "requests", "My requests", "Unable to load stock requests."],
    ["stock-reports", "reports", "My reports", "Unable to load stock reports."],
    ["notifications", "notifications", "Notifications", "Unable to load inventory notifications."],
  ];
  const product = {
    _id: "shampoo", name: "Salon Shampoo", category: "Hair", unit: "bottles",
    quantityOnHand: 1, lowStockThreshold: 2, stockStatus: "LOW_STOCK",
    costPrice: "private-cost", sellingPrice: "private-price", valuation: "private-value",
  };
  let savedPreferences = { appointments: true, inventory: true, security: true };
  const preferencePatches = [];
  let failPreferenceSave = false;
  const container = document.getElementById("inventory");
  const visible = (text) => container.textContent.includes(text);
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const waitFor = async (text) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (visible(text)) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Missing expected text: ${text}`);
  };
  const waitUntil = async (condition, detail) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(typeof detail === "function" ? detail() : detail);
  };
  const click = (label) => {
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent === label);
    check(button, `Missing button: ${label}`);
    button.click();
  };
  const mount = (getProducts, failedPath) => {
    api.defaults.adapter = async (config) => {
      let data;
      if (config.url === "/csrf-token") {
        data = { csrfToken: "mock-csrf" };
      } else if (config.url === productPath) {
        data = await getProducts(config.params.page);
      } else if (config.url === "/auth/me/notification-preferences" && config.method === "get") {
        data = { success: true, preferences: savedPreferences };
      } else if (config.url === "/auth/me/notification-preferences" && config.method === "patch") {
        if (failPreferenceSave) throw new Error("Preference save failed");
        const changes = JSON.parse(config.data);
        preferencePatches.push(changes);
        savedPreferences = { ...savedPreferences, ...changes };
        data = { success: true, preferences: savedPreferences };
      } else {
        const section = otherSections.find(([path]) => config.url === `/staff/me/${path}`);
        check(section && section[0] !== failedPath, `GET failed: ${config.url}`);
        data = { success: true, [section[1]]: [] };
      }
      return { data, status: 200, statusText: "OK", headers: {}, config };
    };
    const root = createRoot(container);
    flushSync(() => root.render(createElement(StaffInventorySection)));
    return () => flushSync(() => root.unmount());
  };

  return (async () => {
    const calls = [];
    const appointment = { _id: "booking", title: "Booking confirmed", createdAt: "2030-01-01T00:00:00Z" };
    api.defaults.adapter = async (config) => {
      calls.push(config.url);
      let data;
      switch (config.url) {
        case "/csrf-token":
          data = { csrfToken: "mock-csrf" };
          break;
        case "/auth/me/notification-preferences":
          data = { success: true, preferences: savedPreferences };
          break;
        case "/staff/me/notifications":
          data = { success: true, notifications: [appointment], unreadCount: appointment.readAt ? 0 : 1 };
          break;
        case "/staff/me/notifications/booking/read":
          appointment.readAt = "2030-01-01T00:10:00Z";
          data = { success: true, notification: appointment };
          break;
        default:
          throw new Error(`Unexpected endpoint: ${config.url}`);
      }
      return { data, status: 200, headers: {}, config };
    };
    const notificationsRoot = createRoot(container);
    flushSync(() => notificationsRoot.render(createElement(StaffInventorySection, { notificationsOnly: true })));
    await waitFor(appointment.title);
    click("Mark read");
    await waitUntil(() => !visible("Mark read"), "Appointment alert stayed unread");
    check(!calls.some((path) => path === productPath || path.startsWith("/staff/me/stock-")), "Notifications opened inventory endpoints");
    flushSync(() => notificationsRoot.unmount());

    for (const [path, , tab, message] of otherSections) {
      const unmount = mount(() => ({ success: true, products: [product] }), path);
      await waitFor(product.name);
      check(!visible(emptyMessage), `Incorrect product empty state when ${path} fails`);
      check(!visible("private-"), "A financial field appeared in staff inventory");
      click(tab);
      await waitFor(message);
      if (path === "notifications") {
        await waitFor("Appointment updates");
        const appointments = container.querySelector('input[aria-label="Appointment updates"]');
        const security = container.textContent.includes("Always on");
        check(appointments?.checked === true, "Appointment notifications should default to enabled");
        check(security && !container.querySelector('input[aria-label="Security alerts"]'), "Mandatory security notifications must remain enabled without an editable toggle");
        await waitUntil(() => !appointments.disabled, "Notification preferences did not finish loading");
        appointments.click();
        await waitUntil(() => preferencePatches.some((patch) => patch.appointments === false), () => `Appointment opt-out was not saved: ${JSON.stringify({ patches: preferencePatches, checked: appointments.checked, alerts: [...container.querySelectorAll('[role="alert"]')].map((item) => item.textContent) })}`);
        check(appointments.checked === false, "Saved appointment opt-out was not reflected");
        failPreferenceSave = true;
        appointments.click();
        await waitFor("Preferences could not be saved");
        check(appointments.checked === false, "A failed save must restore the last confirmed preference");
        failPreferenceSave = false;
      }
      click("Available stock");
      await waitFor(product.name);
      unmount();
    }

    let attempts = 0;
    const unmount = mount(() => {
      if (++attempts === 1) throw new Error("Product API unavailable");
      return { success: true, products: [product] };
    });
    await waitFor(productError);
    check(!visible(emptyMessage), "Failed product fetch showed the empty state");
    click("Retry");
    await waitFor(product.name);
    check(attempts === 2 && !visible(productError), "Retry did not recover the product list");
    unmount();

    let resolveProducts;
    const pendingProducts = new Promise((resolve) => { resolveProducts = resolve; });
    const unmountEmpty = mount(() => pendingProducts);
    await waitFor("Loading stock…");
    check(!visible(emptyMessage), "Pending product fetch showed the empty state");
    resolveProducts({ success: true, products: [] });
    await waitFor(emptyMessage);
    unmountEmpty();

    const secondProduct = { ...product, _id: "gloves", name: "Nitrile Gloves", sku: "QA-GLOVES", stockStatus: "IN_STOCK" };
    const requestPath = "/staff/me/stock-requests";
    let submissions = 0;
    let requestBody;
    let finishSubmit;
    const submitted = new Promise((resolve) => { finishSubmit = resolve; });
    const unmountRequest = mount((page) => ({
      success: true,
      products: [page === 1 ? product : secondProduct],
      pagination: { pages: 2 },
    }));
    const basicAdapter = api.defaults.adapter;
    api.defaults.adapter = async (config) => {
      if (config.url === "/csrf-token") return { config, status: 200, data: { csrfToken: "mock-csrf" } };
      if (config.url === requestPath && config.method === "post") {
        submissions++;
        requestBody = JSON.parse(config.data);
        await submitted;
        return { config, status: 201, data: { success: true } };
      }
      if (config.url === requestPath && submissions) {
        return { config, status: 200, data: { success: true, requests: [{
          _id: "request", product: secondProduct, requestedQuantity: 4, approvedQuantity: 3,
          receivedQuantity: 1, status: "PARTIALLY_FULFILLED", reason: "Back bar supplies", decisionNote: "Three approved",
        }] } };
      }
      return basicAdapter(config);
    };
    await fetchCsrfToken();
    await waitFor(secondProduct.name);
    const form = container.querySelector("form");
    const update = (input, value) => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set.call(input, value);
      input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    };
    update(form.querySelector("select"), secondProduct._id);
    update(form.querySelector("input"), "4");
    update(form.querySelector("textarea"), "Back bar supplies");
    form.requestSubmit();
    form.requestSubmit();
    await new Promise((resolve) => setTimeout(resolve, 10));
    check(submissions === 1, "Repeated form submission dispatched multiple POSTs");
    check(requestBody.productId === secondProduct._id && requestBody.quantity === 4
      && requestBody.reason === "Back bar supplies" && requestBody.idempotencyKey, "Selected product or request payload was incorrect");
    finishSubmit();
    await waitFor("Remaining to receive: 2");
    check(visible("Three approved"), "Owner decision note was not shown to staff");
    unmountRequest();

    let failedRefresh = false;
    const historyText = "Previously loaded request";
    const unmountHistory = mount(() => ({ success: true, products: [product] }));
    const historyAdapter = api.defaults.adapter;
    api.defaults.adapter = async (config) => {
      if (config.url !== requestPath) return historyAdapter(config);
      if (failedRefresh) {
        throw Object.assign(new Error("Request failed"), {
          response: { status: 503, data: { message: "Unable to load stock requests." } },
        });
      }
      return { config, status: 200, data: { success: true, requests: [{
        _id: "previous-request", product, reason: historyText, status: "PENDING", requestedQuantity: 1,
      }] } };
    };
    click("My requests");
    await waitFor(historyText);
    failedRefresh = true;
    click("My requests");
    await waitFor("Unable to load stock requests.");
    const alerts = container.querySelectorAll('[role="alert"]');
    check(alerts.length === 1 && alerts[0].textContent === "Unable to load stock requests.", "The same API error was shown more than once");
    check(visible(historyText), "Previously loaded requests disappeared on a failed refresh");
    check(!visible("You have not submitted any stock requests."), "A failed refresh showed an empty state");
    failedRefresh = false;
    click("Retry");
    await waitFor(historyText);
    check(!visible("Unable to load stock requests."), "Retry did not clear the error");
    unmountHistory();
  })();
}

test("staff inventory displays independent loading, failures, retry, and empty state", async (t) => {
  const run = promisify(execFile);
  const chrome = env.CHROME_BIN || "google-chrome";
  try {
    await run(chrome, ["--version"]);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    t.skip("Chrome is required for this DOM test. Set CHROME_BIN to its executable.");
    return;
  }

  const directory = await mkdtemp(join(tmpdir(), "staff-inventory-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("./staffInventoryBrowserTest.js", import.meta.url));
  const [{ output }] = await build({
    configFile: false,
    envDir: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      react(),
      {
        name: "staff-inventory-browser-test",
        resolveId: (id) => id === entry ? entry : null,
        load: (id) => id === entry ? `
          import { createElement } from "react";
          import { createRoot } from "react-dom/client";
          import { flushSync } from "react-dom";
          import StaffInventorySection from "./StaffInventorySection.jsx";
          import api, { fetchCsrfToken } from "../api/axios.js";
          const result = document.getElementById("result");
          (${browserTests.toString()})({ createElement, createRoot, flushSync, StaffInventorySection, api, fetchCsrfToken })
            .then(() => { result.textContent = "passed"; })
            .catch((error) => { result.textContent = error.message; });
        ` : null,
      },
    ],
    build: { write: false, lib: { entry, name: "staffInventoryTest", formats: ["iife"] } },
  });
  const page = join(directory, "index.html");
  const script = output.find((item) => item.type === "chunk" && item.isEntry);
  await writeFile(join(directory, "test.js"), script.code);
  await writeFile(page, '<!doctype html><div id="inventory"></div><output id="result">pending</output><script src="test.js"></script>');

  const { stdout } = await run(chrome, [
    "--headless", "--no-sandbox", "--disable-background-networking",
    `--user-data-dir=${join(directory, "profile")}`, "--virtual-time-budget=6000",
    "--dump-dom", pathToFileURL(page).href,
  ], { timeout: 20000 });
  assert.equal(stdout.match(/<output id="result">(.*?)<\/output>/s)?.[1], "passed");
});
