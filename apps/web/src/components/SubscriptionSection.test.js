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

async function exercise({ createElement, createRoot, flushSync, SubscriptionSection, api }) {
  const container = document.getElementById("fixture");
  const visible = (text) => container.textContent.includes(text);
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const until = async (condition, message) => {
    for (let i = 0; i < 100; i++) {
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(message);
  };
  const waitFor = (text) => until(() => visible(text), `Missing ${text}`);
  const root = createRoot(container);
  let mount = 0;
  const render = () => flushSync(() => root.render(createElement(SubscriptionSection, { key: ++mount })));
  const button = (label) => [...container.querySelectorAll("button")].find((element) => element.textContent === label);
  const checkbox = () => container.querySelector('input[type="checkbox"]');
  const start = () => button("Start 14-day free trial");
  const accept = () => {
    check(checkbox() && !checkbox().checked && start()?.disabled, "Expected fresh explicit acceptance");
    flushSync(() => checkbox().click());
    check(!start().disabled, "Explicit acceptance did not enable submission");
  };
  let enabled = false;
  let enrollment = false;
  let optedIn = false;
  let fail = false;
  let pending = null;
  let history = [];
  const plans = [
    { code: "starter", name: "Starter", monthly: 0, yearly: 0, features: ["One salon"] },
    { code: "pro", name: "Pro", monthly: 999, yearly: 9999, features: ["Up to 15 staff"] },
    { code: "enterprise", name: "Enterprise", monthly: 2499, yearly: 24999, features: ["Unlimited staff"] },
  ];
  let terms = "Offline terms A";
  let offerVersion = "a".repeat(64);
  let mode = "stale";
  const requests = [];
  const subscription = {
    state: "trialing", plan: { name: "Fixture plan" },
    trialStartedAt: "2031-03-01T18:20:30.123Z", trialEndsAt: "2031-03-15T18:20:30.123Z",
  };
  let finishTrial;
  const pendingTrial = new Promise((resolve) => { finishTrial = resolve; });
  api.defaults.adapter = async (config) => {
    let data;
    switch (config.url) {
      case "/subscription":
        if (fail) throw new Error("Offline setup failure");
        data = {
          success: true, billingEnabled: enabled, trialDays: 14, trialEnrollmentEnabled: enrollment,
          trialEligibility: { eligible: enabled && !optedIn },
          trialOffer: { offerVersion, termsVersion: "fixture", termsText: terms,
            plan: { name: "Fixture plan", code: "fixture", version: 2 } },
          plans, history: pending ? [pending] : history,
          subscription: {
            ...(optedIn ? subscription : {}), name: optedIn ? "Pro" : "Starter",
            currentStatus: optedIn ? "trial" : "active", planId: optedIn ? "pro" : "starter",
            billingCycle: "monthly", rate: 0, expiresAt: optedIn ? subscription.trialEndsAt : null, pendingRequest: pending,
          },
        };
        break;
      case "/subscription/request": {
        const body = JSON.parse(config.data);
        check(config.headers.get("x-csrf-token") === "offline-csrf", "Request missed CSRF");
        check(body.planId === "pro" && body.billingCycle === "yearly" && body.paymentMethod === "esewa"
          && body.paymentReference === "ref" && !("amount" in body), "Incorrect plan request");
        pending = { date: new Date(), planName: "Pro", billingCycle: "yearly", amount: 9999, method: "esewa",
          reference: body.paymentReference, status: "pending_verification" };
        data = { success: true };
        break;
      }
      case "/subscription/cancel":
        pending = null;
        data = { success: true };
        break;
      case "/csrf-token":
        data = { csrfToken: "offline-csrf" };
        break;
      case "/subscription/trial":
        requests.push(JSON.parse(config.data));
        check(config.headers.get("x-csrf-token") === "offline-csrf", "Trial POST missed CSRF header");
        if (mode === "stale") {
          terms = "Offline terms B";
          offerVersion = "b".repeat(64);
          throw Object.assign(new Error("Changed"), { response: { status: 409, data: { code: "STALE_OFFER" } } });
        }
        if (mode === "offline") throw new Error("Connection lost before commit");
        await pendingTrial;
        optedIn = true;
        if (mode === "lost") throw new Error("Connection lost after commit");
        data = { success: true, subscription };
        break;
      default:
        throw new Error(`Unexpected offline request ${config.url}`);
    }
    return { config, status: 200, headers: {}, data };
  };

  render();
  await waitFor("Subscription management is paused.");
  check(!start() && !checkbox(), "Disabled billing exposed an opt-in action");
  enabled = true;
  fail = true;
  render();
  await waitFor("Offline setup failure");
  fail = false;
  button("Retry").click();
  await waitFor("Trial enrollment is currently disabled.");
  check(!start() && !checkbox(), "Enrollment gate ignored");
  await waitFor("No billing activity yet.");
  check(visible("Active") && visible("Most Popular") && container.querySelectorAll("article").length === 3, "Plan cards");
  const pro = () => container.querySelectorAll("article")[1].textContent;
  check(pro().includes("999") && pro().includes("/ month"), "Monthly rate");
  check(!visible("Save up to"), "Monthly view displayed yearly savings");
  container.querySelector('[aria-pressed="false"]').click();
  await until(() => pro().includes("9,999") && pro().includes("/ year"), "Yearly rate");
  check(container.querySelector('[aria-pressed="true"]').textContent.includes("YearlySave up to 17%"), "Yearly savings");
  button("Select Pro").click();
  await waitFor("Submit request");
  check(container.querySelector("dialog").open && container.querySelectorAll("dialog option").length === 5, "Payment methods");
  container.querySelector("dialog select").value = "esewa";
  container.querySelector("dialog input").value = "ref";
  button("Submit request").click();
  await waitFor("Pending verification");
  check(container.querySelector("tbody").textContent.includes("ref") && visible("eSewa"), "Pending history");
  button("Withdraw request").click();
  await waitFor("Confirm");
  button("Confirm").click();
  await waitFor("No billing activity yet.");
  enrollment = true;
  terms = "";
  render();
  await waitFor("A free trial is currently unavailable");
  check(!start() && !checkbox(), "Missing terms exposed enrollment");
  terms = "Offline terms A";
  render();
  await waitFor("Offline terms A");
  check(visible("Fixture plan (version 2)"), "Assigned trial plan missing");
  check(checkbox().labels.length === 1 && document.getElementById(checkbox().getAttribute("aria-describedby"))?.textContent === terms,
    "Terms must be accessible from the checkbox");
  check(requests.length === 0, "Opening subscriptions started a trial");
  accept();
  start().click();
  await waitFor("Offline terms B");
  check(container.querySelector('[role="alert"]')?.textContent.includes("offer changed"), "Stale offer not announced");
  mode = "offline";
  accept();
  start().click();
  await waitFor("Enrollment could not be confirmed");
  check(!visible("Trial active") && requests.length === 2, "Unconfirmed submission claimed success or retried itself");
  mode = "complete";
  accept();
  flushSync(() => {
    const submit = start();
    submit.click();
    submit.click();
  });
  await until(() => requests.length === 3 && button("Starting trial…")?.disabled, "Pending submission not protected");
  const retry = requests[2];
  check(Object.keys(retry).sort().join(",") === "acceptedTerms,offerVersion,requestId,termsVersion", "Unexpected request fields");
  check(retry.acceptedTerms === true && retry.termsVersion === "fixture" && retry.offerVersion === offerVersion,
    "Submission did not match reviewed terms");
  check(retry.requestId && requests[0].requestId !== retry.requestId && requests[1].requestId === retry.requestId,
    "Retry identity must be stable only for the same offer");
  finishTrial();
  await waitFor("Trial active");
  await waitFor("Kathmandu");
  check(container.querySelector('time[datetime="2031-03-15T18:20:30.123Z"]'), "Persisted UTC expiry was lost");
  check(!start() && requests.length === 3, "The trial could be submitted twice");
  optedIn = false;
  mode = "lost";
  render();
  await waitFor("Offline terms B");
  accept();
  start().click();
  await waitFor("Trial active");
  check(!start() && requests.length === 4, "Lost acknowledgement did not reconcile through status");
  for (const [status, label] of [["cancellation_scheduled", "Cancellation scheduled"], ["cancelled", "Cancelled"], ["withdrawn", "Request withdrawn"]]) {
    history = [{ date: new Date(), planName: "Pro", amount: 0, billingCycle: "monthly", status }];
    render();
    await until(() => container.querySelector("tbody td:last-child")?.textContent === label, label);
  }
  flushSync(() => root.unmount());
}

test("plan comparison, manual requests, withdrawal and explicit trial consent use server terms", async (t) => {
  const run = promisify(execFile);
  const chrome = env.CHROME_BIN || "google-chrome";
  try { await run(chrome, ["--version"]); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    t.skip("Chrome is required for the offline subscription UI test.");
    return;
  }

  const directory = await mkdtemp(join(tmpdir(), "salonsathi-subscriptions-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("./SubscriptionSection.test.js", import.meta.url));
  const [{ output }] = await build({
    configFile: false, envDir: false, logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [react(), {
      name: "subscription-ui-offline-test",
      resolveId: (id) => id === entry ? entry : null,
      load: (id) => id === entry ? `
        import { createElement } from "react";
        import { createRoot } from "react-dom/client";
        import { flushSync } from "react-dom";
        import SubscriptionSection from "./SubscriptionSection.jsx";
        import api from "../api/axios.js";
        const result = document.getElementById("result");
        (${exercise.toString()})({ createElement, createRoot, flushSync, SubscriptionSection, api })
          .then(() => { result.textContent = "passed"; }, (error) => { result.textContent = error.message; });
      ` : null,
    }],
    build: { write: false, lib: { entry, name: "subscriptionOfflineTest", formats: ["iife"] } },
  });
  const page = join(directory, "index.html");
  await writeFile(join(directory, "test.js"), output.find((item) => item.type === "chunk" && item.isEntry).code);
  await writeFile(page, '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src none; script-src file:; connect-src none"><div id="fixture"></div><output id="result">pending</output><script src="test.js"></script>');
  const { stdout, stderr } = await run(chrome, [
    "--headless", "--no-sandbox", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND",
    "--enable-logging=stderr",
    `--user-data-dir=${join(directory, "profile")}`, "--virtual-time-budget=8000", "--dump-dom", pathToFileURL(page).href,
  ], { timeout: 20_000 });
  assert.equal(stdout.match(/<output id="result">(.*?)<\/output>/s)?.[1], "passed",
    stderr.split("\n").filter((line) => line.includes("CONSOLE")).join("\n") || undefined);
});
