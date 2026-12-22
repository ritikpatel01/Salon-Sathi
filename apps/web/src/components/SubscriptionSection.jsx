import CustomSelect from "./ui/CustomSelect.jsx";
import { paymentMethods } from "./paymentMethods.js";
import { useEffect, useRef, useState } from "react";
import api, { ensureCsrfToken, isCurrentSession } from "../api/axios.js";
import { SettingsLoadState } from "./SettingsStatus.jsx";
import { useInventoryResource, workflowErrorText } from "./workflowResource.js";

const prices = new Intl.NumberFormat("en-NP", { style: "currency", currency: "NPR", currencyDisplay: "code" });
const kathmanduDate = new Intl.DateTimeFormat("en-NP", { timeZone: "Asia/Kathmandu", dateStyle: "medium", timeStyle: "short" });
const labels = { trial: "Trial active", pending_verification: "Pending verification", trialing: "Trial active", active: "Active", grace_period: "Grace period", expired: "Expired", cancelled: "Cancelled",
  cancellation_scheduled: "Cancellation scheduled", withdrawn: "Request withdrawn" };
const explanations = {
  SETUP_INCOMPLETE: "Complete your salon setup to be considered for a trial.",
  ELIGIBILITY_UNCONFIRMED: "Trial eligibility has not been confirmed for this salon.",
  TRIAL_PLAN_UNAVAILABLE: "An approved trial plan is unavailable.",
  TRIAL_TERMS_UNAVAILABLE: "Approved trial terms are unavailable.",
};

async function loadSubscription(signal) {
  const { data, config } = await api.get("/subscription", { signal, timeout: 15_000 });
  if (!isCurrentSession(config) || data?.success !== true || typeof data.billingEnabled !== "boolean") {
    throw new Error("Unable to verify subscription status.");
  }
  return { data: { ...data, session: config } };
}

// A pending UUID can survive a reload in this tab. Never store the checkbox state or terms.
const pendingKey = "salonsathi:pending-trial";
function requestIdentity(offerVersion) {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(pendingKey));
    if (saved?.offerVersion === offerVersion && typeof saved.requestId === "string"
      && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(saved.requestId)) {
      return { offerVersion, requestId: saved.requestId };
    }
  } catch { /* In-memory retries still work when storage is unavailable. */ }
  const identity = { offerVersion, requestId: crypto.randomUUID() };
  try { window.sessionStorage.setItem(pendingKey, JSON.stringify(identity)); } catch { /* Memory only. */ }
  return identity;
}

function TrialConsent({ offer, session, attemptRef, recheck }) {
  const [accepted, setAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function startTrial() {
    if (!accepted || inFlight.current || !isCurrentSession(session)) return;
    inFlight.current = true;
    setSubmitting(true);
    setError("");
    let sent = false;
    try {
      await ensureCsrfToken();
      if (!mounted.current || !isCurrentSession(session)) return;
      if (attemptRef.current?.offerVersion !== offer.offerVersion) {
        attemptRef.current = requestIdentity(offer.offerVersion);
      }
      sent = true;
      const { data, config } = await api.post("/subscription/trial", {
        acceptedTerms: true, termsVersion: offer.termsVersion, offerVersion: offer.offerVersion,
        requestId: attemptRef.current.requestId,
      }, { timeout: 15_000 });
      if (!mounted.current || !isCurrentSession(config) || !isCurrentSession(session)) return;
      if (data?.success !== true || data.subscription?.state !== "trialing") throw new Error("Unconfirmed enrollment");
      recheck("");
    } catch (requestError) {
      if (!mounted.current || !isCurrentSession(session)) return;
      const status = requestError.response?.status;
      if (status === 409) {
        recheck(requestError.response.data?.code === "STALE_OFFER"
          ? "The offer changed. Review the current trial terms before continuing."
          : "Enrollment was declined. Check the current subscription status.");
      } else if (sent && (!status || status >= 500 || status === 408)) {
        recheck("Enrollment could not be confirmed. Check your subscription before retrying.");
      } else {
        setError(workflowErrorText(requestError));
      }
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  return (
    <fieldset className="min-w-0 space-y-3 rounded-xl border border-white/15 p-4" aria-busy={submitting}>
      <legend className="px-1 font-semibold">14-day free trial · {offer.plan.name} (version {offer.plan.version})</legend>
      <p id="trial-terms" className="whitespace-pre-wrap break-words">{offer.termsText}</p>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1 focus-visible:outline-2" aria-describedby="trial-terms"
          checked={accepted} disabled={submitting} onChange={(event) => setAccepted(event.target.checked)} />
        <span>I have reviewed and accept the trial terms (version {offer.termsVersion}).</span>
      </label>
      <button type="button" disabled={!accepted || submitting} onClick={() => void startTrial()}
        className="rounded-lg bg-pink-600 px-4 py-2 font-semibold text-white focus-visible:outline-2 disabled:opacity-50">
        {submitting ? "Starting trial…" : "Start 14-day free trial"}
      </button>
      {error && <p role="alert" className="text-rose-200">{error}</p>}
    </fieldset>
  );
}

export default function SubscriptionSection() {
  const { status, data, error, refresh } = useInventoryResource(loadSubscription);
  const attemptRef = useRef(null);
  const [notice, setNotice] = useState("");
  const subscription = data?.subscription;

  useEffect(() => {
    if (status === "success" && subscription && !data.trialEligibility?.eligible && isCurrentSession(data.session)) {
      attemptRef.current = null;
      try { window.sessionStorage.removeItem(pendingKey); } catch { /* Memory only. */ }
    }
    if (status !== "success" || !subscription?.expiresAt) return;
    const remaining = Date.parse(subscription.expiresAt) - Date.now();
    if (!(remaining > 0 && remaining < 2_147_483_647)) return;
    const timer = setTimeout(refresh, remaining);
    return () => clearTimeout(timer);
  }, [data, refresh, status, subscription]);

  if (status !== "success") {
    return <SettingsLoadState status={status} error={error} retry={refresh} loadingText="Loading subscription…" />;
  }
  const { billingEnabled, trialEnrollmentEnabled, trialEligibility, trialOffer: offer, session } = data;
  if (!isCurrentSession(session)) return null;
  const canEnroll = billingEnabled && trialEnrollmentEnabled === true && trialEligibility?.eligible === true
    && data.trialDays === 14 && typeof offer?.termsText === "string" && offer.termsText.trim()
    && typeof offer.termsVersion === "string" && offer.termsVersion.trim()
    && typeof offer.offerVersion === "string" && /^[a-f0-9]{64}$/.test(offer.offerVersion)
    && typeof offer.plan?.code === "string" && offer.plan.code.trim()
    && typeof offer.plan?.name === "string" && offer.plan.name.trim() && Number.isSafeInteger(offer.plan.version) && offer.plan.version > 0;

  return (
    <section aria-labelledby="subscription-heading" className="min-w-0 space-y-6">
      <h2 id="subscription-heading" className="text-xl font-semibold">Subscription &amp; plans</h2>
      {!billingEnabled ? <p>Subscription management is paused. Your salon data is unchanged.</p> :
        <PlanManager data={data} refresh={refresh}>
          {notice && <p role="alert" className="text-rose-200">{notice}</p>}
          {canEnroll ? <TrialConsent key={offer.offerVersion} offer={offer} session={session} attemptRef={attemptRef}
            recheck={message => { setNotice(message); refresh(); }} /> : !subscription?.state && !subscription?.pendingRequest && <p>
            {!trialEnrollmentEnabled ? "Trial enrollment is currently disabled."
              : explanations[trialEligibility?.reason] ?? "A free trial is currently unavailable for this salon."}
          </p>}
        </PlanManager>}
    </section>
  );
}

const card = "min-w-0 rounded-2xl border border-white/10 bg-[#13091d] p-5";
const button = "rounded-xl border border-pink-300/20 px-4 py-2.5 text-sm font-semibold text-pink-100 transition hover:bg-pink-400/10 focus-visible:outline-2 focus-visible:outline-pink-300 disabled:opacity-50";
const primary = button + " bg-gradient-to-r from-pink-600 to-violet-600 hover:brightness-110";
const field = "mt-2 w-full rounded-xl border border-white/15 bg-[#10051a] p-3 text-white focus:border-pink-400";
const price = amount => prices.format(amount).replace(/\.00$/, "");
const cycleLabel = { monthly: "Monthly", yearly: "Yearly" };

function Badge({ status }) {
  const tone = status === "pending_verification" ? "bg-amber-400/10 text-amber-200"
    : ["active", "trial"].includes(status) ? "bg-emerald-400/10 text-emerald-200" : "bg-white/5 text-slate-300";
  return <span className={`inline-block whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${tone}`}>{labels[status] ?? "Unavailable"}</span>;
}

function PlanManager({ data, refresh, children }) {
  const { subscription: current, plans, history, session } = data;
  const [cycle, setCycle] = useState(current.billingCycle);
  const [selection, setSelection] = useState(null);
  const pending = current.pendingRequest;
  const savings = Math.max(...plans.filter(p => p.monthly).map(p => Math.round(100 * (1 - p.yearly / (12 * p.monthly)))));
  const cancellable = current.expiresAt && ["active", "trial", "grace_period"].includes(current.currentStatus) && !current.cancelAtPeriodEnd;
  return <>
    <div className={`${card} space-y-4 bg-[radial-gradient(ellipse_at_top_right,#48194d,transparent_70%)]`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-pink-200">Current plan</p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h3 className="text-3xl font-bold">{current.name}</h3>
            <Badge status={current.currentStatus} />
          </div>
          <p className="mt-2 text-sm text-slate-300">{current.rate != null && price(current.rate)} · {cycleLabel[current.billingCycle]}</p>
        </div>
        <span className="rounded-full border border-violet-300/25 bg-violet-300/10 px-3 py-1 text-xs text-violet-100">Manual / Sandbox Billing</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4 text-sm text-slate-300">
        {current.expiresAt ? <p>{current.currentStatus === "cancelled" ? "Cancelled on" : current.cancelAtPeriodEnd ? "Cancellation scheduled for" : current.currentStatus === "trial" ? "Trial ends" : "Period end"}{" "}
          <time dateTime={current.expiresAt}>{kathmanduDate.format(new Date(current.expiresAt))} Kathmandu</time></p> :
          <p>{current.rate === 0 ? "Free tier · No expiry" : "No expiry recorded"}</p>}
        {cancellable && !pending && <button className={button} onClick={() => setSelection("cancel")}>Cancel at period end</button>}
      </div>
      {pending && <div className="flex flex-wrap items-center gap-3 rounded-xl bg-black/20 p-3 text-sm">
        <Badge status="pending_verification" />
        <span>{pending.planName} · {cycleLabel[pending.billingCycle]} · {price(pending.amount)} · {paymentMethods[pending.method]}</span>
        <button className={button} onClick={() => setSelection("cancel")}>Withdraw request</button>
      </div>}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-lg font-semibold">Compare plans</h3>
      <div className="flex rounded-full border border-white/10 bg-black/20 p-1">
        {Object.entries(cycleLabel).map(([key, label]) => <button key={key} aria-pressed={cycle === key}
          className="rounded-full px-3 py-2 text-sm text-slate-300 aria-pressed:bg-fuchsia-400/15 aria-pressed:text-pink-100"
          onClick={() => setCycle(key)}>{label}{key === "yearly" && cycle === "yearly" && <span className="ml-2 text-xs text-emerald-200">Save up to {savings}%</span>}</button>)}
      </div>
    </div>
    <div className="grid gap-4 lg:grid-cols-3">
      {plans.map(plan => {
        const pro = plan.code === "pro";
        const same = current.planId === plan.code && current.currentStatus === "active";
        const free = plan.code === "starter";
        return <article key={plan.code} className={`${card} flex flex-col gap-4 ${pro ? "border-fuchsia-400/50 bg-linear-to-br from-fuchsia-500/10 to-violet-500/5 shadow-[0_0_30px_#c026d31a]" : ""}`}>
          <div className="flex min-h-8 flex-wrap items-center justify-between gap-1">
            <h4 className="text-xl font-semibold">{plan.name}</h4>
            {pro && <span className="rounded-full bg-pink-400/15 px-2 py-1 text-xs text-pink-200">Most Popular</span>}
          </div>
          <p className="text-2xl font-bold">{price(plan[cycle])} <span className="text-sm font-normal text-slate-400">/ {cycle === "monthly" ? "month" : "year"}</span></p>
          <ul className="mb-2 space-y-2 text-sm text-slate-300">
            {plan.features.map(feature => <li key={feature} className="flex gap-2"><span className="text-pink-300">✓</span>{feature}</li>)}
          </ul>
          <button className={`mt-auto ${pro ? primary : button}`} disabled={free || Boolean(pending)} onClick={() => setSelection(plan)}>
            {free ? same ? "Current plan" : "Free tier" : pending ? "Request pending" : same ? "Renew " + plan.name : "Select " + plan.name}
          </button>
        </article>;
      })}
    </div>
    <div className="text-sm text-slate-300">{children}</div>
    <div className={card}>
      <h3 className="font-semibold">Billing history</h3>
      <p className="mt-1 text-sm text-slate-400">Requests are recorded for manual review. No money is collected here.</p>
      {!history.length ? <p className="mt-4 rounded-xl border border-dashed border-white/10 p-6 text-center text-sm text-slate-300">No billing activity yet.</p> :
        <div className="mt-4 overflow-x-auto [scrollbar-width:thin] [scrollbar-color:#594166_#160c20]">
          <table className="w-full whitespace-nowrap text-left text-sm text-slate-200 [&_td]:p-3 [&_th]:p-3">
            <thead className="bg-white/5 text-xs text-slate-300"><tr>
              {["Date (Kathmandu)", "Plan", "Cycle", "Method", "Amount (NPR)", "Reference", "Status"].map(label => <th key={label}>{label}</th>)}
            </tr></thead>
            <tbody>{history.slice().reverse().map((row, index) => <tr key={index} className="border-b border-white/5">
              <td>{kathmanduDate.format(new Date(row.date))}</td><td>{row.planName}</td><td>{cycleLabel[row.billingCycle]}</td>
              <td>{paymentMethods[row.method] ?? "—"}</td><td>{price(row.amount)}</td>
              <td className="max-w-48 whitespace-normal break-all">{row.reference || "—"}</td><td><Badge status={row.status} /></td>
            </tr>)}</tbody>
          </table>
        </div>}
    </div>
    {selection && <PlanDialog plan={selection} cycle={cycle} session={session} pending={pending}
      close={() => setSelection(null)} refresh={refresh} />}
  </>;
}

function PlanDialog({ plan, cycle, session, pending, close, refresh }) {
  const dialog = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancel = plan === "cancel";
  const title = cancel ? pending ? "Withdraw request" : "Cancel at period end" : "Request " + plan.name;
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (busy || !isCurrentSession(session)) return;
    const fields = new FormData(event.currentTarget);
    const body = cancel ? {} : {
      planId: plan.code, billingCycle: cycle, paymentMethod: fields.get("method"),
      paymentReference: fields.get("reference").trim(),
    };
    setBusy(true);
    setError("");
    try {
      await ensureCsrfToken();
      if (!dialog.current?.open || !isCurrentSession(session)) return;
      const result = await api.post(cancel ? "/subscription/cancel" : "/subscription/request", body, { timeout: 15000 });
      if (!isCurrentSession(result.config) || !isCurrentSession(session)) return;
      if (!result.data?.success) throw Error("Please refresh to check your subscription.");
      refresh();
    } catch (err) {
      if (isCurrentSession(session)) setError(workflowErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="plan-title" onCancel={event => busy ? event.preventDefault() : close()}
    className="m-auto w-[min(92vw,28rem)] rounded-2xl border border-white/15 bg-[#1b0d29] p-6 text-white shadow-2xl backdrop:bg-black/70">
    <form className="space-y-4 text-sm" onSubmit={submit}>
      <h3 id="plan-title" className="text-xl font-semibold">{title}</h3>
      {cancel ? <p>{pending ? "Withdraw this pending request and keep your current plan?" :
        "Your plan will end on the scheduled date. Your salon data will be preserved."}</p> : <>
        <p className="rounded-xl bg-fuchsia-400/10 p-4 font-semibold text-pink-100">{price(plan[cycle])} · {cycleLabel[cycle]}</p>
        <label className="block">Payment method
          <CustomSelect name="method" className={field} required defaultValue="">
            <option disabled value="">Choose a method</option>
            {Object.entries(paymentMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </CustomSelect>
        </label>
        <p className="leading-6 text-slate-300">Manual verification only. Select your intended method and include an existing receipt ID if available. No payment is taken. Never enter a PIN or password.</p>
        <label className="block">Transaction reference or note (optional)
          <input name="reference" maxLength={160} className={field} />
        </label>
      </>}
      {error && <p role="alert" className="text-rose-200">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" disabled={busy} onClick={close} className={button}>Back</button>
        <button type="submit" disabled={busy} className={primary}>{busy ? "Saving…" : cancel ? "Confirm" : "Submit request"}</button>
      </div>
    </form>
  </dialog>;
}
