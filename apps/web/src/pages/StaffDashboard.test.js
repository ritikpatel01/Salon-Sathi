import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import react from "@vitejs/plugin-react";
import { build } from "vite";

test("one protected staff dashboard route serves every staff login", async () => {
  const app = await readFile(new URL("../App.jsx", import.meta.url), "utf8");
  assert.equal(app.match(/<StaffDashboard\s*\/>/g)?.length, 1);
  assert.match(app, /allowedRoles=\{\["staff"\]\} \/>\}>\s*<Route\s+path="\/staff\/dashboard"\s+element=\{<StaffDashboard \/>\}/);
  assert.deepEqual([...app.matchAll(/path="(\/staff\/[^"]+)"/g)].map(m => m[1]).sort(),
    ["/staff/dashboard", "/staff/invite/:token"]);
});

async function browserTests({ h, createRoot, flushSync, MemoryRouter, Route, Routes, AuthContext,
  ProtectedRoute, Login, StaffInvite, StaffDashboard, api }) {
  const container = document.getElementById("root");
  const root = createRoot(container);
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const visible = text => container.textContent.includes(text);
  const waitFor = async text => {
    for (let n = 0; n < 100; n++) {
      if (visible(text)) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw Error("Missing " + text + " in " + container.textContent.slice(0, 180));
  };
  const click = text => [...container.querySelectorAll("button")].find(b => b.textContent.startsWith(text)).click();
  const tabs = () => [...container.querySelectorAll("nav button")].map(b => b.textContent).join("|");
  const headings = () => [...container.querySelectorAll("h2")].map(h => h.textContent).join("|");
  const expected = "My Profile|My Services|My Working Schedule|My Appointments";
  const invited = { id: "new", name: "new member", role: "staff", email: "new@example.test" };
  const existing = { id: "existing", name: "existing member", role: "staff", email: "existing@example.test" };
  const calls = [];
  let account = invited;
  const service = { _id: "cut", name: "Test cut", category: "Hair", price: 850, duration: 35 };
  const visit = { _id: "booking", staff: "profile-existing", service, customer: { name: "Test client" },
    status: "confirmed", appointmentDate: "2030-01-01", startTime: "10:30", duration: 35 };
  api.defaults.adapter = async config => {
    calls.push(config.url);
    const populated = account === existing;
    const staff = { ...account, _id: "profile-" + account.id, status: "active",
      permissions: { inventoryManagement: populated }, assignedServices: populated ? [service] : [],
      schedule: populated ? { tuesday: { isWorking: true, startTime: "10:30", endTime: "17:45" } } : {} };
    const responses = {
      "/csrf-token": { csrfToken: "fixture" },
      "/staff/invitations/accept": {},
      "/auth/login": { user: account },
      "/staff/me/profile": { staff },
      "/staff/me/appointments": { appointments: populated ? [visit, { ...visit, _id: "other",
        staff: "other", customer: { name: "Wrong client" } }] : [] },
      "/staff/me/notifications": { notifications: populated ? [{ _id: "notice", title: "Private update",
        category: "appointments", createdAt: "2030-01-01" }] : [], unreadCount: populated ? 1 : 0 },
      "/auth/me/notification-preferences": { preferences: { appointments: populated, inventory: false } },
    };
    check(config.url in responses, "Unexpected API request " + config.url);
    return { status: 200, config, headers: {}, data: { success: true, ...responses[config.url] } };
  };
  const render = user => flushSync(() => root.render(
    h(AuthContext.Provider, { value: { user, setUser: render } },
      h(MemoryRouter, { initialEntries: ["/staff/invite/test-token"] },
        h(Routes, null,
          h(Route, { path: "/staff/invite/:token", element: h(StaffInvite) }),
          h(Route, { path: "/login", element: h(Login) }),
          h(Route, { element: h(ProtectedRoute, { allowedRoles: ["staff"] }) },
            h(Route, { path: "/staff/dashboard", element: h(StaffDashboard) })))))));
  function submit() {
    for (const field of container.querySelectorAll("input")) {
      const value = field.type === "email" ? invited.email : "Fixture-only-123!";
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    container.querySelector("form").requestSubmit();
  }

  render(null);
  submit();
  await waitFor("Email");
  submit();
  await waitFor("No appointments assigned yet.");
  check(calls.includes("/staff/invitations/accept") && calls.includes("/auth/login"), "Login flow skipped");
  check(tabs() === "Workspace|Notifications" && headings() === expected, "New staff layout");
  check(visible("Welcome, New Member") && visible("NM") && visible("Staff · Active"), "Header");
  check(visible("Phone not provided") && visible("No services assigned yet."), "Profile defaults");
  check(container.textContent.split("Day off").length === 8, "Seven days off");
  check([...container.querySelectorAll("section span")].some(s => s.textContent === "0"), "Appointment count");
  check(!/undefined|null/.test(container.textContent), "Missing value displayed");
  click("Notifications");
  await waitFor("You’re all caught up");
  check(visible("0 updates") && visible("Notification preferences") && visible("Always on"), "Empty feed");
  check([...container.querySelectorAll('[role="tab"]')].map(b => b.textContent).join("|") ===
    "All|Unread|Bookings|Inventory|Security", "Notification filters");
  click("Inventory");
  await waitFor("No inventory updates");
  check(!visible("Open inventory tools"), "Stock access without permission");

  account = existing;
  render(account);
  await waitFor("Test client");
  check(tabs() === "Workspace|Notifications" && headings() === expected, "Permission changed layout");
  check(visible("10:30 – 17:45") && visible("35 min · NPR 850"), "Schedule and services");
  check(visible("Mark completed") && visible("Cancel") && visible("Status history"), "Booking actions");
  check(!visible("Wrong client") && !visible("Notes:"), "Foreign booking or missing notes");
  click("Notifications");
  await waitFor("Private update");
  click("Inventory");
  await waitFor("Open inventory tools");
  check(!calls.some(path => path.includes("/stock-") || path.includes("/inventory/")), "Stock loaded prematurely");

  account = invited;
  render(account);
  check(!visible("Private update") && !visible("Existing Member"), "Stale account state");
  await waitFor("No appointments assigned yet.");
  click("Notifications");
  await waitFor("You’re all caught up");
  check(!visible("Private update") && !visible("Test client") && !visible("Test cut"), "Account data leaked");
  root.unmount();
}

test("staff invitation, empty workspace, inventory permissions and account isolation", async (t) => {
  const run = promisify(execFile);
  const chrome = env.CHROME_BIN || "google-chrome";
  try {
    await run(chrome, ["--version"]);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    t.skip("Chrome is required for this DOM test. Set CHROME_BIN to its executable.");
    return;
  }

  const directory = await mkdtemp(join(tmpdir(), "staff-dashboard-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("./staffDashboardBrowserTest.js", import.meta.url));
  const [{ output }] = await build({
    configFile: false,
    envDir: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      react(),
      {
        name: "staff-dashboard-browser-test",
        resolveId: (id) => id === entry ? entry : null,
        load: (id) => id === entry ? `
          import { createElement } from "react";
          import { createRoot } from "react-dom/client";
          import { flushSync } from "react-dom";
          import { MemoryRouter, Route, Routes } from "react-router-dom";
          import AuthContext from "../context/AuthContext.js";
          import ProtectedRoute from "../components/ProtectedRoute.jsx";
          import Login from "./Login.jsx";
          import StaffInvite from "./StaffInvite.jsx";
          import StaffDashboard from "./StaffDashboard.jsx";
          import api from "../api/axios.js";
          const result = document.getElementById("result");
          (${browserTests.toString()})({ h: createElement, createRoot, flushSync, MemoryRouter, Route, Routes, AuthContext, ProtectedRoute, Login, StaffInvite, StaffDashboard, api })
            .then(() => { result.textContent = "passed"; })
            .catch((error) => { result.textContent = error.message; });
        ` : null,
      },
    ],
    build: { write: false, lib: { entry, name: "staffDashboardTest", formats: ["iife"] } },
  });
  const page = join(directory, "index.html");
  const script = output.find((item) => item.type === "chunk" && item.isEntry);
  await writeFile(join(directory, "test.js"), script.code);
  await writeFile(page, '<!doctype html><div id="root"></div><output id="result">pending</output><script src="test.js"></script>');

  const { stdout } = await run(chrome, [
    "--headless", "--no-sandbox", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND",
    `--user-data-dir=${join(directory, "profile")}`, "--virtual-time-budget=6000",
    "--dump-dom", pathToFileURL(page).href,
  ], { timeout: 20000 });
  assert.equal(stdout.match(/<output id="result">(.*?)<\/output>/s)?.[1], "passed");
});
