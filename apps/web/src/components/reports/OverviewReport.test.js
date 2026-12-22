import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import react from "@vitejs/plugin-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";

const loadComponents = async (filename = "./OverviewReport.jsx") => {
  const entry = fileURLToPath(new URL(filename, import.meta.url));
  const { output } = await build({
    configFile: false, envDir: false, envPrefix: "SALONSATHI_TEST_UNUSED_", logLevel: "silent", plugins: [react()],
    build: { ssr: entry, write: false, rollupOptions: { output: { format: "cjs" } } },
  });
  const chunk = output.find((item) => item.type === "chunk" && item.isEntry);
  const fixture = { exports: {} };
  new Function("require", "module", "exports", chunk.code)(createRequire(import.meta.url), fixture, fixture.exports);
  return fixture.exports;
};

test("overview renders response values, date range, status breakdown and a daily trend", async () => {
  const { OverviewContent } = await loadComponents();
  const html = renderToStaticMarkup(createElement(OverviewContent, { report: {
    range: { from: "2030-01-01", to: "2030-01-07", timezone: "Asia/Kathmandu" },
    data: {
      salonName: "Fixture salon",
      appointments: {
        count: 9, completedAppointmentValueNpr: 115,
        statusCounts: { pending: 1, confirmed: 2, completed: 4, cancelled: 0, noShow: 1, expired: 1 },
        daily: [{ date: "2030-01-07", count: 9 }],
      },
      customers: { identifiedVisitors: 2, unreconciledGuestCompletedAppointments: 1 },
      inventory: { totalProducts: 2, lowStockCount: 1, outOfStockCount: 0,
        quantitiesByUnit: [{ unit: "bottle", quantity: 11 }, { unit: "box", quantity: 7 }],
        estimatedCostValueCents: 341, estimatedSellingValueCents: 512 },
    },
  } }));
  for (const fragment of ["Fixture salon", "2030-01-01", "2030-01-07", "Asia/Kathmandu", "Appointment status", "Expired hold",
    "9 appointments", "Completed appointment value", "115", "Identified visitors", "Unreconciled guest appointments", "bottle", "box", "NPR 3.41"]) {
    assert.ok(html.includes(fragment), fragment);
  }
  assert.doesNotMatch(html, /revenue|payment received|demo data/i);
});

test("inventory warns about omissions without guessing product or category details", async () => {
  const { OmittedMovementNotice } = await loadComponents("./InventoryReport.jsx");
  const render = (count, categoryFiltered) => renderToStaticMarkup(createElement(OmittedMovementNotice, { count, categoryFiltered }));
  assert.equal(render(0, true), "");
  assert.match(render(1, false), /1 movement was excluded from the history and totals/);
  assert.match(render(2, true), /2 movements were excluded/);
  assert.match(render(2, true), /category is unknown/);
});

test("overview renders independent appointment and inventory empty states", async () => {
  const { OverviewContent } = await loadComponents();
  const html = renderToStaticMarkup(createElement(OverviewContent, { report: {
    range: { from: "2030-01-01", to: "2030-01-01", timezone: "Asia/Kathmandu" },
    data: { appointments: { count: 0, completedAppointmentValueNpr: 0 },
      customers: { identifiedVisitors: 0, unreconciledGuestCompletedAppointments: 0 }, inventory: { totalProducts: 0 } },
  } }));
  assert.match(html, /No appointments were scheduled/);
  assert.match(html, /No active products match/);
  assert.doesNotMatch(html, /Appointment trend/);
});
