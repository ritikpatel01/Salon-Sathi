import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import { env } from "node:process";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { build } from "vite";
import { PublicBookingError, submitBooking } from "../api/publicBooking.js";
import { bookingDateTime, bookingMessage, bookingPrice, bookingTimezone } from "../i18n/publicBookingMessages.js";
import { blankBooking, bookingFailure, bookingSelection, createBookingAttempt, validBookingContact } from "./publicBookingState.js";

test("changing service, employee, or date invalidates time and quote, and contact input stays independent", () => {
  const selection = { serviceId: "one", employee: "any", date: "2030-01-07", startTime: "10:00", quoteVersion: "quote" };
  assert.deepEqual(bookingSelection(selection, "serviceId", "two"), { ...blankBooking, serviceId: "two" });
  assert.equal(bookingSelection(selection, "employee", "specific").date, "");
  assert.equal(bookingSelection(selection, "date", "2030-01-08").startTime, "");
  assert.equal(validBookingContact({ name: "Guest", phone: "9812345678", email: "" }), true);
  assert.equal(validBookingContact({ name: "Guest", phone: "invalid", email: "" }), false);
  assert.equal(validBookingContact({ name: "", phone: "9812345678", email: "" }), false);
  const attempt = createBookingAttempt(selection, { name: " Guest ", phone: " 9812345678 ", email: "" }, () => "fixture-key");
  assert.equal(attempt.key, "fixture-key");
  assert.deepEqual(attempt.body.contact, { name: "Guest", phone: "9812345678" });
  assert.equal(bookingFailure(new PublicBookingError(409, "SLOT_UNAVAILABLE")), "stale");
  assert.equal(bookingFailure(new PublicBookingError(409, "BOOKING_CHANGED")), "changed");
  assert.equal(bookingFailure(new Error("transport")), "unresolved");
});

test("the anonymous client retries CSRF and uncertain submissions using the same key and exact body", async () => {
  const attempt = { key: "same-attempt", body: { employee: "any" } };
  const writes = [];
  let fail = "csrf";
  const send = async (path, options) => {
    if (path === "/csrf-token") return { csrfToken: "fixture-token" };
    writes.push(options);
    if (fail === "csrf") { fail = "offline"; throw new PublicBookingError(403, "EBADCSRFTOKEN"); }
    if (fail === "offline") { fail = "done"; throw new Error("Ambiguous transport"); }
    return { receipt: { status: "expired" } };
  };
  await assert.rejects(submitBooking("fixture", attempt, send), /Ambiguous/);
  assert.equal((await submitBooking("fixture", attempt, send)).receipt.status, "expired");
  assert.equal(writes.length, 3);
  for (const write of writes) {
    assert.equal(write.headers["Idempotency-Key"], "same-attempt");
    assert.equal(write.body, attempt.body);
  }
});

test("message locales retain the Kathmandu scheduling timezone and NPR currency", () => {
  for (const locale of ["en", "hi", "ne"]) {
    assert.ok(bookingMessage(locale, "title"));
    assert.ok(bookingMessage(locale, "approvalReceipt"));
    assert.ok(bookingDateTime(locale, "2030-01-07", "10:00"));
    assert.match(bookingPrice(locale, 1500), /NPR/);
  }
  assert.equal(bookingTimezone, "Asia/Kathmandu");
});

async function browserFixture({ createElement, createRoot, flushSync, MemoryRouter, Route, Routes, PublicBooking }) {
  const root = createRoot(document.getElementById("fixture"));
  const bookings = [];
  let writes = 0;
  let stale = true;
  let specificAvailable = false;
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
  let finishCatalogue;
  let releaseBooking;
  const catalogueReady = new Promise((resolve) => { finishCatalogue = resolve; });
  const bookingReady = new Promise((resolve) => { releaseBooking = resolve; });
  const item = { id: "service", name: "Haircut", description: "Classic cut", price: 1500, duration: 30, quoteVersion: "quote" };

  window.fetch = async (url, options) => {
    const endpoint = new URL(url);
    assert(endpoint.origin === "https://api.example.test", "Public booking did not use the configured API origin");
    assert(options.headers["X-SalonSathi-Session"] === "anonymous", "API did not use the anonymous session");
    if (endpoint.pathname.endsWith("/csrf-token")) return json({ csrfToken: "fixture-csrf" });
    if (endpoint.pathname.endsWith("/appointments")) {
      writes++;
      bookings.push({ data: JSON.parse(options.body), key: options.headers["Idempotency-Key"] });
      if (stale) { stale = false; return json({ code: "SLOT_UNAVAILABLE" }, 409); }
      if (writes === 2) { await bookingReady; throw new Error("uncertain fixture response"); }
      if (writes === 4) return json({ receipt: { reference: "SPECIFIC", status: "confirmed", salonName: "Fixture salon",
        serviceName: "Haircut", employeeName: "Kiran", price: 1500, date: "2030-01-07", startTime: "11:30" } });
      return json({ receipt: { reference: "REF", status: "expired", salonName: "Fixture salon", serviceName: "Haircut",
        employeeName: "Kiran", price: 1500, date: "2030-01-07", startTime: "11:00" } });
    }
    if (endpoint.pathname.endsWith("/staff")) return json({ employees: [{ id: "specific", name: "Kiran" }] });
    if (endpoint.pathname.endsWith("/availability")) {
      const employee = endpoint.searchParams.get("employee");
      assert(["any", "specific"].includes(employee), "Missing employee preference");
      return json({ quoteVersion: "quote", slots: employee === "specific" ? specificAvailable ? ["11:30"] : [] : stale ? ["10:00"] : ["11:00"] });
    }
    if (endpoint.pathname.endsWith("/disabled") || endpoint.pathname.endsWith("/unknown")) return json({}, 404);
    await catalogueReady;
    return json({ salon: { name: "Fixture salon", address: { city: "Kathmandu" } },
      services: [item], policy: { confirmationMode: "approval", cancellationInstructions: "Call to cancel.",
        reschedulingInstructions: "Ask for another slot." }, firstDate: "2030-01-07", lastDate: "2030-02-06" });
  };
  const text = () => document.body.textContent;
  const waitFor = async (value) => {
    for (let retry = 0; retry < 200; retry++) {
      if (text().includes(value)) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Missing ${value}`);
  };
  const click = (label) => {
    const target = [...document.querySelectorAll("button")].find((node) => node.textContent === label);
    assert(target && !target.disabled, `Cannot click ${label}`);
    flushSync(() => target.click());
  };
  const input = (selector, value) => {
    const target = document.querySelector(selector);
    assert(target, `Missing input ${selector}`);
    const prototype = target.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    flushSync(() => {
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(target, value);
      target.dispatchEvent(new Event("input", { bubbles: true }));
      target.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  const mount = (slug) => root.render(createElement(MemoryRouter, { key: slug, initialEntries: [`/book/${slug}`] },
    createElement(Routes, null, createElement(Route, { path: "/book/:slug", element: createElement(PublicBooking) }))));
  mount("fixture");
  await waitFor("Loading…");
  finishCatalogue();
  await waitFor("Fixture salon");
  assert(text().includes("Kathmandu") && text().includes("NPR"), "Salon or price is missing");
  assert(document.documentElement.scrollWidth <= innerWidth, "Mobile layout has horizontal overflow");
  input("header select", "ne");
  await waitFor("सेवा छान्नुहोस्");
  assert(text().includes("Asia/Kathmandu"), "Locale changed the timezone");
  input("header select", "en");
  flushSync(() => document.querySelector('input[name="service"]').click());
  click("Continue");
  await waitFor("Kiran");
  flushSync(() => document.querySelectorAll('input[name="employee"]')[1].click());
  click("Continue");
  input('input[type="date"]', "2030-01-07");
  await waitFor("No times are available on this date.");
  click("Back");
  flushSync(() => document.querySelectorAll('input[name="employee"]')[0].click());
  click("Continue");
  input('input[type="date"]', "2030-01-07");
  await waitFor("10:00");
  click("10:00");
  click("Continue");
  input('input[name="name"]', "Fixture Guest");
  input('input[name="phone"]', "9812345678");
  click("Continue");
  await waitFor("Review your booking");
  assert(text().includes("Call to cancel.") && text().includes("Ask for another slot."), "Booking instructions were missing before submission");
  assert(text().includes("Fixture Guest") && text().includes("Any Available Employee"), "Review missed the selection");
  click("Submit booking");
  await waitFor("That time is no longer available.");
  await waitFor("11:00");
  click("11:00");
  click("Continue");
  assert(document.querySelector('input[name="name"]').value === "Fixture Guest", "Stale slot cleared guest data");
  click("Continue");
  click("Submit booking");
  await waitFor("Submitting…");
  assert(document.querySelector("form button:last-child").disabled, "Submission remained clickable");
  releaseBooking();
  await waitFor("Retry the same submission");
  click("Retry the same submission");
  await waitFor("REF");
  assert(bookings.length === 3 && bookings[0].key !== bookings[1].key && bookings[1].key === bookings[2].key,
    "Retries did not preserve the correct submission key");
  assert(text().includes("The hold expired"), "Expired receipt looked confirmed");
  mount("disabled");
  await waitFor("This booking page is unavailable.");
  mount("unknown");
  await waitFor("This booking page is unavailable.");
  specificAvailable = true;
  mount("another-fixture");
  await waitFor("Fixture salon");
  flushSync(() => document.querySelector('input[name="service"]').click());
  click("Continue");
  await waitFor("Kiran");
  flushSync(() => document.querySelectorAll('input[name="employee"]')[1].click());
  click("Continue");
  input('input[type="date"]', "2030-01-07");
  await waitFor("11:30");
  click("11:30");
  click("Continue");
  input('input[name="name"]', "Specific Guest");
  input('input[name="phone"]', "9812345678");
  click("Continue");
  click("Submit booking");
  await waitFor("SPECIFIC");
  assert(bookings.at(-1).data.employee === "specific" && text().includes("Confirmed"), "Specific booking did not confirm");
}

test("public booking browser flow works with anonymous mocked responses", { skip: env.SALONSATHI_OFFLINE_BROWSER !== "1" && "Offline Chrome fixture is opt-in" }, async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "salonsathi-booking-browser-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("./publicBookingBrowserFixture.js", import.meta.url));
  const [{ output }] = await build({
    configFile: false, envDir: false, logLevel: "silent",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env.VITE_API_BASE_URL": '"https://api.example.test/api"',
    },
    plugins: [react(), tailwind(), {
      name: "public-booking-browser-fixture",
      resolveId: (id) => id === entry ? entry : null,
      load: (id) => id === entry ? `
        import { createElement } from "react";
        import { createRoot } from "react-dom/client";
        import { flushSync } from "react-dom";
        import { MemoryRouter, Route, Routes } from "react-router-dom";
        import PublicBooking from "./PublicBooking.jsx";
        import "../index.css";
        const result = document.getElementById("result");
        (${browserFixture.toString()})({ createElement, createRoot, flushSync, MemoryRouter, Route, Routes, PublicBooking })
          .then(() => { result.textContent = "passed"; }, (error) => { result.textContent = error.message; });
      ` : null,
    }],
    build: { write: false, lib: { entry, name: "publicBookingFixture", formats: ["iife"] } },
  });
  const script = output.find((item) => item.type === "chunk" && item.isEntry);
  await writeFile(join(temp, "fixture.js"), script.code);
  const css = output.find((item) => item.type === "asset" && item.fileName.endsWith(".css"));
  await writeFile(join(temp, "fixture.css"), css.source);
  const page = join(temp, "index.html");
  await writeFile(page, '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src none; script-src file:; style-src file:; img-src data:; connect-src none"><link rel="stylesheet" href="fixture.css"><div id="fixture"></div><output id="result">pending</output><script src="fixture.js"></script>');
  const { stdout } = await promisify(execFile)(env.CHROME_BIN || "google-chrome", [
    "--headless", "--disable-background-networking", "--disable-component-update", "--no-first-run",
    "--host-resolver-rules=MAP * ~NOTFOUND", "--window-size=390,844", `--user-data-dir=${join(temp, "profile")}`,
    "--virtual-time-budget=8000", "--dump-dom", pathToFileURL(page).href,
  ], { timeout: 20000 });
  assert.equal(stdout.match(/<output id="result">(.*?)<\/output>/s)?.[1], "passed");
});
