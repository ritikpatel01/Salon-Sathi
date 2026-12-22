import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { build } from "vite";

const config = { configFile: false, envDir: false, logLevel: "silent" };
const entry = fileURLToPath(new URL("./DailyEarnings.jsx", import.meta.url));
test("empty earnings have zero values, a clear message and no ledger rows", async () => {
  const { output } = await build({ ...config, plugins: [react()],
    build: { ssr: entry, write: false, rollupOptions: { output: { format: "cjs" } } } });
  const fixture = { exports: {} };
  new Function("require", "module", "exports", output.find(item => item.isEntry).code)(
    createRequire(import.meta.url), fixture, fixture.exports);
  const html = renderToStaticMarkup(createElement(fixture.exports.EarningsContent, { report: {
    todayEarned: 0, summary: { totalEarned: 0, totalCustomersServed: 0, totalCompletedAppointments: 0 },
    dailyBreakdown: [], records: [],
  } }));
  assert.equal(html.match(/NPR 0/g)?.length, 4);
  assert.match(html, /Customers Served<\/dt><dd[^>]*>0<\/dd>/);
  assert.match(html, /No completed appointments in this date range/);
  assert.doesNotMatch(html, /<table|NaN|undefined/);
});

async function checkReport({ h, createRoot, DailyEarnings, Dashboard, MemoryRouter, AuthContext, api }) {
  checkWidth();
  function checkWidth() {
    if (innerWidth !== Number(location.hash.slice(1))) throw Error("Unexpected viewport " + innerWidth);
  }
  const root = createRoot(document.getElementById("root"));
  const first = "2030-01-01", second = "2030-01-02";
  const calls = [];
  const visit = (id, date, amount) => ({ id, date, amount, time: "11:00", customerName: "Visitor " + id,
    serviceName: "Fixture service", staffName: "Fixture staff", status: "completed" });
  let payment = {};
  const appointment = { _id: "abc", price: 500, status: "completed", appointmentDate: first, startTime: "11:00" };
  api.patch = async (url, body) => {
    check(url === "/appointments/abc/payment" && body.amountPaid === 500 && body.paymentMethod === "esewa" &&
      body.paymentStatus === "paid", "Payment request");
    payment = body;
    return { data: { appointment: { ...appointment, ...payment } } };
  };
  api.get = async (url, options) => {
    if (url === "/appointments/salon") return { data: { appointments: [{ ...appointment, ...payment }] } };
    if (url !== "/reports/daily-earnings") return { data: {} };
    const paid = payment.amountPaid ?? 0;
    calls.push([url, options.params]);
    return { data: {
      todayVerifiedPaidTotal: 0, summary: { verifiedPaidTotal: paid, unpaidCount: paid ? 2 : 3, bookedTotal: 750, totalEarned: 750, totalCustomersServed: 3, totalCompletedAppointments: 3 },
      dailyBreakdown: [
        { date: first, customersCount: 2, completedAppointmentsCount: 2, verifiedPaidTotal: paid, totalEarned: 625 },
        { date: second, customersCount: 1, completedAppointmentsCount: 1, totalEarned: 125 },
      ],
      records: [{ ...visit(1, first, 500), ...payment }, visit(2, first, 125), visit(3, second, 125)],
    } };
  };
  const check = (ok, reason) => { if (!ok) throw Error(reason); };
  const waitFor = async predicate => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw Error("Report did not update " + predicate + document.body.textContent.slice(-160));
  };
  const all = selector => [...document.querySelectorAll(selector)];
  const ledger = () => all('[aria-label="Completed visits ledger"] tbody tr');
  root.render(h(MemoryRouter, null, h(AuthContext.Provider, { value: { user: { role: "salonOwner" } } }, h(Dashboard))));
  await waitFor(() => all("aside nav button").length > 0);
  const nav = document.querySelector("aside nav");
  const item = label => all("aside nav button").find(button => button.textContent.includes(label));
  nav.scrollTop = nav.scrollHeight;
  const settings = item("Settings").getBoundingClientRect();
  const pro = nav.nextElementSibling.firstElementChild.getBoundingClientRect();
  check(nav.nextElementSibling.textContent.includes("SalonSathi Pro") && settings.bottom < pro.top &&
    settings.top >= nav.getBoundingClientRect().top && pro.bottom <= innerHeight, "Sidebar overlap " + innerWidth);
  item("Appointments").click();
  const button = label => all("button").find(b => b.textContent === label);
  await waitFor(() => button("Record payment"));
  button("Record payment").click();
  await waitFor(() => button("Save payment"));
  document.querySelector('[name="method"]').value = "esewa";
  button("Save payment").click();
  await waitFor(() => document.body.textContent.includes("Paid · eSewa"));
  calls.length = 0;
  root.render(h(DailyEarnings, { from: first, to: second }));
  await waitFor(() => ledger().length === 3);
  check(document.body.textContent.includes("2 unpaid visits") && ledger()[0].textContent.includes("Payment verified"), "Payment counts");
  check(all("dd").map(n => n.textContent).join("|") === "NPR 0|NPR 500|3|NPR 250", "Summary");
  const filter = (label, value) => {
    const control = document.querySelector('select[aria-label="' + label + '"]');
    control.value = value;
    control.dispatchEvent(new Event("change", { bubbles: true }));
  };
  filter("Payment status", "unpaid");
  await waitFor(() => ledger().length === 2);
  filter("Payment status", "");
  filter("Method", "esewa");
  await waitFor(() => ledger().length === 1 && ledger()[0].textContent.includes("eSewa"));
  let exportBlob;
  URL.createObjectURL = blob => { exportBlob = blob; return "blob:fixture"; };
  HTMLAnchorElement.prototype.click = () => {};
  button("Export CSV").click();
  const exported = await exportBlob.text();
  check(exported.includes('"Payment Status","Payment Method","Amount Paid (NPR)"') &&
    exported.includes('"Paid","eSewa","500"') && exported.split("\r\n").length === 2, "Payment CSV");
  filter("Method", "");
  await waitFor(() => ledger().length === 3);
  const days = all('[aria-label="Daily breakdown"] tbody tr');
  check(days.map(row => [...row.cells].slice(1).map(cell => cell.textContent).join("/")).join("|") ===
    "1/1/NPR 125/NPR 0|2/2/NPR 625/NPR 500", "Daily totals");
  days[1].querySelector("button").click();
  await waitFor(() => ledger().length === 2);
  check(ledger().every(row => !row.textContent.includes("Visitor 3")), "Wrong day");
  days[0].click();
  await waitFor(() => ledger().length === 1);
  check(ledger()[0].textContent.includes("Visitor 3"), "Row selection");
  document.querySelector('[aria-label="Reset ledger date"] button').click();
  await waitFor(() => ledger().length === 3);
  days[0].click();
  await waitFor(() => ledger().length === 1);
  root.render(h(DailyEarnings, { from: first, to: "2030-01-03" }));
  await waitFor(() => calls.length === 2 && ledger().length === 3);
  check(calls[1][0] === "/reports/daily-earnings" && calls[1][1].from === first &&
    calls[1][1].to === "2030-01-03", "Changed dates were not sent");
  // Use a second range to exercise a realistic multi-page ledger and zero-value visits.
  const date = n => "2030-02-" + String(n).padStart(2, "0");
  const records = Array.from({ length: 105 }, (_, i) => ({
    ...visit(i, date(i % 11 + 1), i % 11 ? 50 : 0),
    customerName: i === 0 ? "karan patel" : "client " + i,
    staffName: i % 2 ? "second stylist" : "laxman patel",
    serviceName: i === 0 ? '=Example, "quoted"' : i % 2 ? "Trim" : "Hair care",
  }));
  const dailyBreakdown = Array.from({ length: 14 }, (_, i) => {
    const visits = records.filter(row => row.date === date(i + 1));
    return { date: date(i + 1), completedAppointmentsCount: visits.length, customersCount: visits.length,
      totalEarned: visits.reduce((sum, row) => sum + row.amount, 0) };
  });
  api.get = async () => ({ data: { records, dailyBreakdown, todayEarned: 0,
    summary: { totalCustomersServed: 105, totalCompletedAppointments: 105, totalEarned: 4750 } } });
  root.render(h(DailyEarnings, { from: date(1), to: date(14) }));
  const has = text => document.body.textContent.includes(text);
  const click = (selector, label) => all(selector + " button").find(b => b.textContent.trim() === label).click();
  const visibility = '[aria-label="Day visibility"]';
  const pages = '[aria-label="Completed record pages"]';
  const dayPages = '[aria-label="Daily breakdown pages"]';
  const daily = () => all('[aria-label="Daily breakdown"] tbody tr');
  await waitFor(() => has("Showing 1–10 of 105"));
  check(ledger().length === 10 && daily().length === 10, "Page cap");
  check(has("Karan Patel") && has("Laxman Patel"), "Title case");
  check(has("Showing 1–10 of 11") && !has("14 Feb 2030"), "Inactive days initially hidden");
  click(dayPages, "Next");
  await waitFor(() => daily().length === 1);
  check(daily()[0].textContent.includes("1 Feb 2030"), "Completed zero-price day was hidden");
  click(visibility, "Show all days");
  await waitFor(() => has("Showing 1–10 of 14"));
  daily()[0].click();
  await waitFor(() => has("No completed visits on this day"));
  click(visibility, "Hide empty days");
  await waitFor(() => has("Showing 1–10 of 105"));
  click(pages, "Next");
  await waitFor(() => has("Showing 11–20 of 105"));
  check(!has("Karan Patel"), "Page did not advance");
  click(pages, "Prev");
  await waitFor(() => has("Karan Patel"));
  const search = text => {
    const input = document.querySelector('input[type="search"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const select = name => {
    const staff = document.querySelector("select");
    staff.value = name;
    staff.dispatchEvent(new Event("change", { bubbles: true }));
  };
  search(" KARAN ");
  await waitFor(() => ledger().length === 1 && has("Karan Patel"));
  search("tRiM");
  await waitFor(() => has("Showing 1–10 of 52"));
  select("Laxman Patel");
  await waitFor(() => has("No visits match these filters"));
  check(all("button").find(b => b.textContent.trim() === "Export CSV").disabled, "Empty export");
  search("patel");
  await waitFor(() => has("Showing 1–10 of 53"));
  click(pages, "Next");
  await waitFor(() => has("Showing 11–20 of 53"));
  let download;
  URL.createObjectURL = blob => { download = blob; return "blob:fixture"; };
  HTMLAnchorElement.prototype.click = () => {};
  click("section", "Export CSV");
  const csv = await download.text();
  check(csv.split("\r\n").length === 54 && csv.includes("Karan Patel") && csv.includes("Client 104") &&
    !csv.includes("Second Stylist"), "CSV should contain all filtered pages");
  check(csv.includes(`"'=Example, ""quoted"""`), "Unsafe spreadsheet value or quote escaping");
  daily()[0].click();
  await waitFor(() => ledger().length > 0 && ledger().length < 10);
  check(ledger().every(row => row.textContent.includes("11 Feb 2030") && row.textContent.includes("Laxman Patel")),
    "Day and staff filters did not combine");
  click('[aria-label="Reset ledger date"]', "Show all days");
  await waitFor(() => has("Showing 1–10 of 53"));
  check(document.documentElement.scrollWidth <= innerWidth, "Page overflow at " + innerWidth);
  check(getComputedStyle(document.querySelector('[aria-label="Completed visits ledger"]')).scrollbarWidth === "thin",
    "Dark table scrollbar style missing");
}

test("daily earnings show exact sums and filter, reset and reload the ledger", async t => {
  const run = promisify(execFile);
  const chrome = env.CHROME_BIN || "google-chrome";
  try { await run(chrome, ["--version"]); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    t.skip("Chrome required for day selection");
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), "earnings-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const browser = entry + ".browser.js";
  const [{ output }] = await build({ ...config, define: { "process.env.NODE_ENV": '"production"' },
    root: fileURLToPath(new URL("../../..", import.meta.url)),
    plugins: [react(), tailwind(), {
      name: "earnings-browser-test",
      resolveId: id => id === browser ? browser : null,
      load: id => id === browser ? `
        import "../../index.css";
        import {createElement as h} from "react";
        import {createRoot} from "react-dom/client";
        import Dashboard from "../../pages/Dashboard.jsx";
        import AuthContext from "../../context/AuthContext.js";
        import {MemoryRouter} from "react-router-dom";
        import DailyEarnings from "./DailyEarnings.jsx";
        import api from "../../api/axios.js";
        const done = message => window.parent.postMessage(message, "*");
        (${checkReport.toString()})({h, createRoot, DailyEarnings, Dashboard, MemoryRouter, AuthContext, api})
          .then(() => done("passed"), e => done(e.message));
      ` : null,
    }],
    build: { write: false, lib: { entry: browser, name: "testEarnings", formats: ["iife"] } },
  });
  const page = join(dir, "index.html");
  await writeFile(join(dir, "test.js"), output.find(item => item.isEntry).code);
  await writeFile(join(dir, "test.css"), output.find(item => item.fileName.endsWith(".css")).source);
  await writeFile(join(dir, "report.html"), '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="test.css"><div id="root"></div><script src="test.js"></script>');
  // Chrome can clamp narrow top-level windows. An iframe fixes the actual layout viewport.
  for (const [width, height] of [[375, 850], [768, 900], [1366, 768], [1280, 650]]) {
    await writeFile(page, `<!doctype html><meta charset="utf-8"><output>pending</output>
      <script>addEventListener("message", e => document.querySelector("output").textContent = e.data)</script>
      <iframe width="${width}" height="${height}" src="report.html#${width}"></iframe>`);
    const { stdout } = await run(chrome, ["--headless", "--no-sandbox", "--disable-background-networking",
      "--host-resolver-rules=MAP * ~NOTFOUND", "--user-data-dir=" + join(dir, "profile-" + width),
      "--virtual-time-budget=10000", "--dump-dom", pathToFileURL(page).href], { timeout: 20000 });
    assert.equal(stdout.match(/<output>(.*?)<\/output>/s)?.[1], "passed");
  }
});
