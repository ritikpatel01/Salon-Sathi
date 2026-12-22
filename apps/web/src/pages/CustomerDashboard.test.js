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
import tailwind from "@tailwindcss/vite";
import { build } from "vite";

test("the customer role has one protected dashboard and one registration route", async () => {
  const app = await readFile(new URL("../App.jsx", import.meta.url), "utf8");
  assert.equal(app.match(/<CustomerDashboard\s*\/>/g)?.length, 1);
  assert.match(app, /allowedRoles=\{\["customer"\]\} \/>\}>\s*<Route\s+path="\/customer\/dashboard"\s+element=\{<CustomerDashboard \/>\}/);
  assert.match(app, /path="\/register" element=\{<Register \/>\}/);
  assert.equal(app.match(/path="\/customer\//g)?.length, 1);
});

async function verify({ h, createRoot, MemoryRouter, Route, Routes, useNavigate, useLocation,
  AuthProvider, useAuth, ProtectedRoute, Login, Register, CustomerDashboard, api }) {
  const root = document.getElementById("root");
  const find = selector => root.querySelector(selector);
  const all = selector => [...root.querySelectorAll(selector)];
  const check = (ok, reason) => { if (!ok) throw Error(reason); };
  const wait = async (predicate, reason) => {
    for (let i = 0; i < 150; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw Error(reason + " / " + root.textContent.slice(0, 180));
  };
  const visible = text => root.textContent.includes(text);
  const click = label => all("button").find(b => b.textContent.startsWith(label)).click();
  const a = { id: "a", name: "first member", email: "a@example.test", role: "customer" };
  const b = { id: "b", name: "second member", email: "b@example.test", role: "customer" };
  const salon = { _id: "s", salonName: "test salon" };
  const catalogue = ["Cut", "Colour", "Trim", "Wash"].map((name, index) => ({
    _id: String(index + 1), salon, name, price: 500, duration: 30, category: index % 2 ? "Care" : "Hair",
  }));
  const booking = { _id: "visit", customer: a.id, service: { name: "Private visit" },
    appointmentDate: "2099-01-01", startTime: "11:00", status: "confirmed", salon };
  let current = null, empty = false, hold = false, release, navigate, switchUser, path;
  const calls = [];
  api.defaults.adapter = async config => {
    const { url, params = {} } = config;
    calls.push(url);
    let data;
    if (url === "/auth/login") {
      current = JSON.parse(config.data).email === a.email ? a : b;
      data = { user: current, csrfToken: "session", sessionScope: current.id.repeat(32) };
    } else if (url === "/auth/register") {
      data = { user: b };
    } else if (url === "/auth/logout") {
      current = null;
      data = { sessionScope: null };
    } else if (url === "/auth/me") data = { user: current };
    else if (url === "/csrf-token") data = { csrfToken: "test" };
    else if (url === "/services/catalogue") {
      data = { categories: empty ? [] : ["Care", "Hair", "Care"], services: empty ? [] :
        catalogue.filter(item => (!params.category || params.category === item.category) &&
          (!params.q || item.name.includes(params.q))) };
    } else if (url.endsWith("/staff-counts")) {
      data = { activeCount: 0, inactiveCount: 0, activeStaff: [], inactiveStaff: [] };
    } else if (url === "/appointments/my-appointments") {
      data = { appointments: current === a ? [booking] : [] };
    } else if (url === "/appointments/my-notifications") {
      data = current === a ? { unreadCount: 1, notifications: [{ _id: "n", title: "Private update" }] }
        : { unreadCount: 0, notifications: [] };
      if (hold) await new Promise(resolve => { release = resolve; });
    } else throw Error("Unexpected request " + url);
    return { data: { success: true, ...data }, status: 200, headers: {}, config };
  };
  function Harness() {
    navigate = useNavigate();
    switchUser = useAuth().setUser;
    path = useLocation().pathname;
    return h(Routes, null,
      h(Route, { path: "/login", element: h(Login) }),
      h(Route, { path: "/register", element: h(Register) }),
      h(Route, { element: h(ProtectedRoute, { allowedRoles: ["customer"] }) },
        h(Route, { path: "/customer/dashboard", element: h(CustomerDashboard) })));
  }
  createRoot(root).render(h(MemoryRouter, { initialEntries: ["/login"] }, h(AuthProvider, null, h(Harness))));
  function submit(account) {
    const form = find("form");
    for (const input of form.querySelectorAll("input")) {
      if (input.type === "checkbox") input.click();
      else input.value = account[input.name] || "Fixture-only-123!";
    }
    form.requestSubmit();
  }
  const hero = '[aria-label="Welcome and next appointment"]';
  const grid = '[aria-labelledby="explore-services-title"] article';
  const filters = '[aria-label="Service categories"]';
  const stats = () => all(hero + " > div button").map(tile => tile.lastElementChild.textContent).join(",");
  const sections = () => check(path === "/customer/dashboard" && find(hero) && find("#salon-team-title")
    && find("#explore-services-title") && all("header nav button").length === 4 && all("footer nav button").length === 4,
  "Dashboard structure or route changed");
  await wait(() => find("#login-email"), "Login");
  submit(a);
  await wait(() => visible("Private visit") && visible("Test Salon") && stats() === "1,4,1", "Existing customer");
  sections();
  check(visible("Welcome back, First Member") && visible("FM"), "Existing name");
  click("Notifications");
  await wait(() => visible("Private update"), "Notification");
  click("Sign out");
  await wait(() => find("#login-email"), "Sign out");
  check(!visible("Private update") && !visible("First Member"), "Logout leaked old data");
  empty = true;
  navigate("/register");
  await wait(() => find("#register-email"), "Register");
  submit(b);
  await wait(() => visible("Welcome back, Second Member") && stats() === "0,0,0", "New customer");
  sections();
  check(calls.indexOf("/auth/register") > 0 && calls.lastIndexOf("/auth/login") > calls.indexOf("/auth/register"),
    "Signup did not authenticate");
  check(visible("No salon teams available yet.") && visible("No services found") && visible("A little time for you?"),
    "Empty catalogue");
  check(!/undefined|null|Private visit|First Member/.test(root.textContent), "Stale or missing values");
  empty = false;
  click("Refresh services");
  await wait(() => all(grid + " button").length === 4 && visible("0 Available"), "Shared catalogue");
  const cards = all(grid);
  check(cards.length === 4 && new Set(cards.map(card => card.offsetTop)).size === 1 &&
    new Set(cards.map(card => card.offsetLeft)).size === 4, "Desktop columns");
  check(new Set(all(grid + " button").map(button => button.getBoundingClientRect().bottom)).size === 1, "CTA alignment");
  check(all(filters + " button").length === 3, "Duplicate categories");
  click("Care");
  await wait(() => find("select").value === "Care" && all(grid).length === 2, "Pill to dropdown");
  find("select").value = "Hair";
  find("select").dispatchEvent(new Event("change", { bubbles: true }));
  await wait(() => find(filters + ' [aria-pressed="true"]').textContent === "Hair" && visible("Trim"), "Dropdown to pill");
  click("All");
  await wait(() => all(grid).length === 4, "All categories");
  const search = find('input[type="search"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, "missing");
  search.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(() => visible("Reset filters"), "Empty search");
  sections();
  check(visible("Test Salon"), "Search removed team directory");
  click("Reset filters");
  await wait(() => !search.value && all(grid).length === 4, "Filter reset");
  current = a;
  switchUser(a);
  await wait(() => visible("Private visit") && stats() === "1,4,1", "Restore first account");
  hold = true;
  click("Notifications");
  await wait(() => release && visible("Private update"), "Pending account A request");
  current = b;
  switchUser(b);
  await wait(() => visible("Second Member"), "Switch without logout");
  check(!/Private update|First Member|Private visit/.test(root.textContent), "Stale first render");
  hold = false;
  release();
  await wait(() => stats() === "0,4,0", "New account stats");
  click("Notifications");
  await wait(() => visible("all caught up"), "New account notifications");
  check(!visible("Private update"), "Late response leaked");
  click("My Bookings");
  await wait(() => visible("Your next chapter starts here"), "New account bookings");
  check(!visible("Private visit"), "Leaked appointment");
}

test("customer login, logout, signup, account isolation and responsive catalogue", async t => {
  const run = promisify(execFile);
  const chrome = env.CHROME_BIN || "google-chrome";
  try { await run(chrome, ["--version"]); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    t.skip("Browser check requires Chrome");
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), "customer-home-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("./customerBrowserTest.js", import.meta.url));
  const [{ output }] = await build({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: false, envDir: false, logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [react(), tailwind(), {
      name: "customer-dashboard-test",
      resolveId: id => id === entry ? entry : null,
      load: id => id === entry ? `
        import "../index.css";
        import { createElement as h } from "react";
        import { createRoot } from "react-dom/client";
        import { MemoryRouter, Route, Routes, useNavigate, useLocation } from "react-router-dom";
        import { AuthProvider } from "../context/AuthContext.jsx";
        import { useAuth } from "../context/useAuth.js";
        import ProtectedRoute from "../components/ProtectedRoute.jsx";
        import Login from "./Login.jsx";
        import Register from "./Register.jsx";
        import CustomerDashboard from "./CustomerDashboard.jsx";
        import api from "../api/axios.js";
        const result = document.querySelector("output");
        (${verify.toString()})({ h, createRoot, MemoryRouter, Route, Routes, useNavigate, useLocation,
          AuthProvider, useAuth, ProtectedRoute, Login, Register, CustomerDashboard, api })
          .then(() => result.textContent = "passed", error => result.textContent = error.message);
      ` : null,
    }],
    build: { write: false, lib: { entry, name: "customerTest", formats: ["iife"] } },
  });
  const page = join(dir, "index.html");
  await writeFile(join(dir, "test.js"), output.find(item => item.isEntry).code);
  await writeFile(join(dir, "test.css"), output.find(item => item.fileName.endsWith(".css")).source);
  await writeFile(page, '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="test.css"><div id="root"></div><output>pending</output><script src="test.js"></script>');
  const { stdout } = await run(chrome, [
    "--headless", "--no-sandbox", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND",
    "--window-size=1440,1000", "--virtual-time-budget=12000", "--user-data-dir=" + join(dir, "profile"),
    "--dump-dom", pathToFileURL(page).href,
  ], { timeout: 25000 });
  assert.equal(stdout.match(/<output>(.*?)<\/output>/s)?.[1], "passed");
});
