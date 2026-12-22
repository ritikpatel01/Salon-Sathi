import CustomSelect from "./ui/CustomSelect.jsx";
import { useEffect, useRef, useState } from "react";
import api, { ensureCsrfToken, isCurrentSession } from "../api/axios.js";
import { useInventoryResource, workflowErrorText } from "./workflowResource.js";
import { SettingsFeedback, SettingsLoadState } from "./SettingsStatus.jsx";
import { dashboardMessage as t } from "../i18n/dashboardMessages.js";
import { bookingForm, editBookingDraft, prepareBooking } from "./settingsBookingForm.js";

const endpoint = "/salons/my-salon/booking-settings";
const field = "mt-1.5 block w-full min-w-0 rounded-lg border border-white/15 bg-[#1a0d25] px-3 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-50";
const button = "rounded-lg border border-white/15 px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-50";

async function loadBooking(signal) {
  const { data, config } = await api.get(endpoint, { signal, timeout: 10000 });
  return { data: { ...data, session: config } };
}

async function reloadBooking(session, signal) {
  if (!isCurrentSession(session)) throw new Error("Your session changed. Reopen Settings to reload.");
  const { data } = await loadBooking(signal);
  if (!isCurrentSession(data.session)) throw new Error("Your session changed. Reopen Settings to reload.");
  return data;
}

export function BookingReadiness({ saved, values, refreshing = false, refreshError = "" }) {
  const reasons = [
    !saved.deploymentReady && "The deployment must pass its public address, booking storage, hold-expiry worker and active Redis checks. Contact support if this persists.",
    saved.readiness?.profileComplete === false && "Complete your Business Profile.",
    saved.readiness?.openingHoursValid === false && "Set valid Business Hours with at least one open day.",
    !values.slug.trim() && "Choose a booking link name.",
  ].filter(Boolean);

  return (
    <div className="space-y-2 rounded-xl border border-white/10 bg-[#1a0d25] p-4 text-sm text-gray-300">
      <p>Saved status <strong className="ml-1 text-white">{saved.settings.enabled ? "Enabled" : "Disabled"}</strong></p>
      {refreshing && <p role="status">Checking booking readiness after the business hours change…</p>}
      {refreshError && <p role="alert" className="text-amber-200">Could not refresh booking readiness after the business hours change. Your booking edits were kept. {refreshError}</p>}
      {!refreshing && !refreshError && reasons.length > 0 && (
        <div className="text-amber-200" role="status">
          <p>Requirements for enabling public booking</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </div>
      )}
      {!refreshing && !refreshError && saved.bookingUrl && <a className="block break-all text-pink-200 underline" href={saved.bookingUrl} target="_blank" rel="noreferrer">{saved.bookingUrl}</a>}
      <p>The server rechecks readiness and the future calendar when you enable booking.</p>
    </div>
  );
}

export function BookingEditor({ initial, hoursRevision = 0, initialHoursRevision = hoursRevision, language = "en" }) {
  const translate = (key) => t(language, key);
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState({});
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [request, setRequest] = useState(null);
  const [readinessCheck, setReadinessCheck] = useState({ revision: initialHoursRevision, error: "" });
  const inFlight = useRef(false);
  const values = bookingForm(saved.settings, draft);
  const refreshingReadiness = readinessCheck.revision !== hoursRevision;
  const busy = Boolean(request) || refreshingReadiness;

  useEffect(() => {
    if (!refreshingReadiness || request) return;
    const controller = new AbortController();
    reloadBooking(saved.session, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      setSaved(data);
      setReadinessCheck({ revision: hoursRevision, error: "" });
    }).catch((requestError) => {
      if (controller.signal.aborted) return;
      setReadinessCheck({ revision: hoursRevision, error: workflowErrorText(requestError) });
    });
    return () => controller.abort();
  }, [hoursRevision, refreshingReadiness, request, saved.session]);

  function change(name, value) {
    setDraft((current) => editBookingDraft(current, saved.settings, name, value));
    setError("");
    setMessage("");
  }

  async function run(kind, action) {
    if (inFlight.current || refreshingReadiness) return;
    inFlight.current = true;
    setRequest(kind);
    setError("");
    setMessage("");
    try {
      if (!isCurrentSession(saved.session)) throw new Error("Your session changed. Reopen Settings before continuing.");
      await action();
    } catch (requestError) {
      setError(workflowErrorText(requestError));
    } finally {
      inFlight.current = false;
      setRequest(null);
    }
  }

  function save(event) {
    event.preventDefault();
    if (inFlight.current) return;
    const update = prepareBooking(draft, saved.settings);
    if (update.error) { setMessage(""); return setError(update.error); }
    if (!Object.keys(update.body).length) { setError(""); return setMessage("There are no changes to save."); }
    return run("save", async () => {
      await ensureCsrfToken();
      if (!isCurrentSession(saved.session)) throw new Error("Your session changed. Reopen Settings before saving.");
      const { data, config } = await api.patch(endpoint, update.body);
      if (!isCurrentSession(config)) throw new Error("Your session changed. Reopen Settings to check the saved values.");
      setSaved({ ...data, session: config });
      setReadinessCheck({ revision: hoursRevision, error: "" });
      setDraft({});
      setMessage("Booking settings saved.");
    });
  }

  function reload() {
    return run("reload", async () => {
      const data = await reloadBooking(saved.session);
      setSaved(data);
      setReadinessCheck({ revision: hoursRevision, error: "" });
      setMessage("Saved booking settings reloaded. Unsaved edits were kept.");
    });
  }

  const fixedSlug = Boolean(saved.settings.slug);
  const slugChanged = fixedSlug && values.slug !== saved.settings.slug;
  return (
    <form noValidate onSubmit={save} aria-labelledby="booking-settings-title" aria-busy={busy} className="min-w-0 space-y-5 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-6">
      <div>
        <h3 id="booking-settings-title" className="text-xl font-semibold text-white">{translate("bookingSettings")}</h3>
        <p className="mt-1 text-sm text-gray-400">{translate("publicBookingOff")}</p>
      </div>
      <BookingReadiness saved={saved} values={values} refreshing={refreshingReadiness} refreshError={refreshingReadiness ? "" : readinessCheck.error} />
      <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
        <label className="flex items-center gap-3 text-sm text-gray-200 sm:col-span-2">
          <input type="checkbox" checked={values.enabled} className="size-4 accent-pink-500" onChange={(event) => change("enabled", event.target.checked)} />
          {translate("enablePublicBooking")}
        </label>
        <div className="min-w-0">
          <label className="block text-sm text-gray-300">{translate("bookingLinkName")}
            <input className={field} maxLength={64} readOnly={fixedSlug} value={values.slug} onChange={(event) => change("slug", event.target.value)} />
          </label>
          <p className="mt-1 text-xs text-gray-400">{translate("linkPermanent")}</p>
          {slugChanged && <button type="button" className="mt-1 text-sm text-pink-200 underline" onClick={() => change("slug", saved.settings.slug)}>{translate("useSavedLink")}</button>}
        </div>
        <label className="min-w-0 text-sm text-gray-300">{translate("confirmation")}
          <CustomSelect className={field} value={values.confirmationMode} onChange={(event) => change("confirmationMode", event.target.value)}>
            <option value="approval">{translate("ownerApproves")}</option><option value="automatic">{translate("confirmAutomatically")}</option>
          </CustomSelect>
        </label>
        <label className="min-w-0 text-sm text-gray-300">{translate("minimumLead")}
          <input className={field} type="number" min={values.confirmationMode === "approval" ? 30 : 0} max={1440} value={values.minimumLeadMinutes} onChange={(event) => change("minimumLeadMinutes", event.target.value)} />
        </label>
        <label className="min-w-0 text-sm text-gray-300">{translate("bookingHorizon")}
          <input className={field} type="number" min={1} max={30} value={values.bookingHorizonDays} onChange={(event) => change("bookingHorizonDays", event.target.value)} />
        </label>
        <label className="flex items-center gap-3 text-sm text-gray-200 sm:col-span-2">
          <input type="checkbox" checked={values.showPhone} className="size-4 accent-pink-500" onChange={(event) => change("showPhone", event.target.checked)} />
          {translate("showPhone")}
        </label>
        {[
          ["cancellationInstructions", "Cancellation instructions"],
          ["reschedulingInstructions", "Rescheduling instructions"],
        ].map(([key, label]) => <label key={key} className="min-w-0 text-sm text-gray-300">{label}
          <textarea className={field} rows={3} maxLength={500} value={values[key]} onChange={(event) => change(key, event.target.value)} />
        </label>)}
        <p className="text-xs text-gray-400 sm:col-span-2">Customers see these optional instructions before booking.</p>
      </fieldset>
      <SettingsFeedback error={error} message={message} saving={request === "save"} reloading={request === "reload"} />
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy} className="rounded-lg bg-pink-600 px-4 py-2 text-sm font-semibold text-white hover:bg-pink-500 focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-50">{translate("saveBooking")}</button>
        <button type="button" disabled={busy} className={button} onClick={reload}>{readinessCheck.error ? translate("retryReadiness") : translate("reloadBooking")}</button>
      </div>
    </form>
  );
}

export default function BookingSettings({ hoursRevision = 0, language = "en" }) {
  const [initialHoursRevision] = useState(hoursRevision);
  const resource = useInventoryResource(loadBooking);
  if (resource.status !== "success" || !resource.data?.settings) {
    return <SettingsLoadState status={resource.status} error={resource.error} retry={resource.refresh} loadingText={t(language, "loadingBooking")} />;
  }
  return <BookingEditor initial={resource.data} hoursRevision={hoursRevision} initialHoursRevision={initialHoursRevision} language={language} />;
}
