import CustomDatePicker from "../components/ui/CustomDatePicker.jsx";
import CustomSelect from "../components/ui/CustomSelect.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import BrandLogo from "../components/BrandLogo.jsx";
import { getBookingEmployees, getBookingSalon, getBookingSlots, submitBooking } from "../api/publicBooking.js";
import { bookingDateTime, bookingLocales, bookingMessage, bookingPrice, bookingTimezone } from "../i18n/publicBookingMessages.js";
import { blankBooking, bookingFailure, bookingSelection, createBookingAttempt, validBookingContact } from "./publicBookingState.js";

const panel = "rounded-3xl border border-white/10 bg-[#171020] p-5 shadow-lg sm:p-8";
const button = "rounded-xl border border-white/15 px-4 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pink-300 disabled:opacity-45";
const primary = `${button} border-transparent bg-pink-400 text-[#190b1a] hover:bg-pink-300`;
const field = "mt-2 block w-full rounded-xl border border-white/20 bg-[#100b17] px-3 py-2.5 text-base text-white focus-visible:outline-2 focus-visible:outline-pink-300";

function useBookingResource(load) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({});
  useEffect(() => {
    if (!load) return undefined;
    const controller = new AbortController();
    load(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ load, revision, data }); },
      (error) => { if (!controller.signal.aborted) setResult({ load, revision, error }); },
    );
    return () => controller.abort();
  }, [load, revision]);
  return {
    ...(result.load === load && result.revision === revision && load ? result : {}),
    retry: () => setRevision((value) => value + 1),
  };
}

function ResourceState({ resource, t }) {
  if (!resource.error) return <p role="status" className="text-stone-300">{t("loading")}</p>;
  return (
    <div className="space-y-3">
      <p role="alert" className="text-pink-200">{t(resource.error.status === 404 ? "missing" : "error")}</p>
      {resource.error.status !== 404 && <button type="button" className={button} onClick={resource.retry}>{t("retry")}</button>}
    </div>
  );
}

function Choices({ name, items, selected, choose, children }) {
  return <div className="grid gap-3 sm:grid-cols-2">
    {items.map((item) => (
      <label key={item.id} className="flex min-w-0 cursor-pointer items-start gap-3 rounded-2xl border border-white/15 p-4 has-checked:border-pink-400 has-checked:bg-pink-400/10">
        <input type="radio" className="mt-1 accent-pink-400" name={name} checked={selected === item.id} onChange={() => choose(item.id)} />
        <span className="min-w-0 break-words">{children(item)}</span>
      </label>
    ))}
  </div>;
}

function Summary({ rows }) {
  return <dl className="grid gap-4 sm:grid-cols-2">
    {rows.filter(([, value]) => value).map(([label, value]) => (
      <div key={label} className="min-w-0 border-t border-white/10 pt-2">
        <dt className="text-sm text-stone-400">{label}</dt>
        <dd className="mt-1 break-words text-stone-100">{value}</dd>
      </div>
    ))}
  </dl>;
}

function Booking({ slug }) {
  const [locale, setLocale] = useState("en");
  const [step, setStep] = useState(0);
  const [selection, setSelection] = useState(blankBooking);
  const [contact, setContact] = useState({ name: "", phone: "", email: "" });
  const [receipt, setReceipt] = useState(null);
  const [issue, setIssue] = useState("");
  const [saving, setSaving] = useState(false);
  const attempt = useRef(null);
  const busy = useRef(false);
  const heading = useRef(null);
  const t = (key) => bookingMessage(locale, key);
  const loadSalon = useCallback((signal) => getBookingSalon(slug, signal), [slug]);
  const loadEmployees = useCallback((signal) => getBookingEmployees(slug, selection.serviceId, signal), [slug, selection.serviceId]);
  const loadSlots = useCallback((signal) => getBookingSlots(slug,
    { serviceId: selection.serviceId, employee: selection.employee, date: selection.date }, signal),
  [slug, selection.serviceId, selection.employee, selection.date]);
  const catalogue = useBookingResource(loadSalon);
  const employeeList = useBookingResource(selection.serviceId ? loadEmployees : null);
  const availability = useBookingResource(selection.date && selection.employee ? loadSlots : null);
  const service = catalogue.data?.services.find((item) => item.id === selection.serviceId);
  const employee = employeeList.data?.employees.find((item) => item.id === selection.employee);
  const policy = catalogue.data?.policy;
  const steps = ["service", "employee", "dateTime", "contact", "review"];
  const progress = Math.min(step, steps.length - 1);
  const choose = (fieldName, value) => setSelection((current) => bookingSelection(current, fieldName, value));
  const move = (next) => { setStep(next); setIssue(""); };
  useEffect(() => { heading.current?.focus(); }, [step, receipt]);
  useEffect(() => {
    if (!saving && !["unresolved", "limit"].includes(issue)) return undefined;
    const preventAccidentalDeparture = (event) => event.preventDefault();
    window.addEventListener("beforeunload", preventAccidentalDeparture);
    return () => window.removeEventListener("beforeunload", preventAccidentalDeparture);
  }, [saving, issue]);

  async function complete(event) {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      attempt.current ||= createBookingAttempt(selection, contact);
      const result = await submitBooking(slug, attempt.current);
      setReceipt(result.receipt);
      attempt.current = null;
      setContact({ name: "", phone: "", email: "" });
      setIssue("");
    } catch (error) {
      let reason = bookingFailure(error);
      if (attempt.current) {
        if (reason === "unresolved") attempt.current.uncertain = true;
        if (attempt.current.uncertain && !["stale", "changed", "limit"].includes(reason)) reason = "unresolved";
      }
      setIssue(reason);
      if (reason === "stale" || reason === "changed") {
        attempt.current = null;
        choose("startTime", "");
        availability.retry();
        if (reason === "changed") { catalogue.retry(); setStep(0); }
        else setStep(2);
      } else if (reason !== "unresolved" && reason !== "limit") {
        attempt.current = null;
        if (reason === "invalid") setStep(3);
      }
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const salon = catalogue.data?.salon;
  const location = salon && Object.values(salon.address || {}).filter(Boolean).join(", ");
  const selectedQuote = Boolean(service && service.quoteVersion === selection.quoteVersion);
  const canContinue = [Boolean(service), selection.employee === "any" || Boolean(employee),
    Boolean(availability.data?.slots.includes(selection.startTime) && selectedQuote), validBookingContact(contact), false][step];
  const deadline = receipt?.pendingExpiresAt && new Intl.DateTimeFormat(locale, {
    timeZone: bookingTimezone, dateStyle: "medium", timeStyle: "short",
  }).format(new Date(receipt.pendingExpiresAt));

  return (
    <main lang={locale} className="min-h-screen bg-[#100b17] text-stone-100">
      <div className="mx-auto max-w-6xl px-4 pb-12 sm:px-8">
        <header className="flex items-center justify-between gap-3 border-b border-white/10 py-4">
          <BrandLogo className="h-10 w-32 object-contain object-left" />
          <label className="flex items-center gap-2 text-sm">{t("language")}
            <CustomSelect value={locale} onChange={(event) => setLocale(event.target.value)} className={`${button} bg-[#171020]`}>
              {Object.entries(bookingLocales).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </CustomSelect>
          </label>
        </header>
        {!salon && !receipt ? <section className={`${panel} mt-8`}><ResourceState resource={catalogue} t={t} /></section> : (
          <div className="mt-6 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)]">
            <aside className={`${panel} lg:sticky lg:top-6`}>
              {salon?.logo && <img src={salon.logo} alt="" referrerPolicy="no-referrer" className="mb-5 h-20 w-20 rounded-2xl object-cover" />}
              <h1 className="break-words text-3xl font-semibold tracking-tight sm:text-4xl">{salon?.name || receipt.salonName}</h1>
              {!receipt && <p className="mt-2 text-stone-300">{t("opening")}</p>}
              {location && <p className="mt-5 text-sm text-stone-300">{location}</p>}
              {salon?.phone && <p className="mt-2 text-sm text-stone-300">{salon.phone}</p>}
              <p className="mt-5 text-xs text-pink-200">{t("schedulingZone")}</p>
            </aside>

            {receipt ? <section className={panel}>
              <h2 tabIndex={-1} ref={heading} className="mb-5 text-2xl font-semibold">{t("receipt")}</h2>
              <p className="font-semibold text-pink-200">{t(receipt.status) || receipt.status}</p>
              {receipt.status === "pending" && <p className="mb-4 mt-2 text-stone-300">{t("approvalReceipt")}</p>}
              {receipt.status === "expired" && <p className="mb-4 mt-2 text-stone-300">{t("expiredReceipt")}</p>}
              <div className="mt-4"><Summary rows={[
                [t("reference"), receipt.reference], [t("service"), receipt.serviceName], [t("employee"), receipt.employeeName],
                [t("dateLabel"), bookingDateTime(locale, receipt.date, receipt.startTime)], [t("cost"), bookingPrice(locale, receipt.price)],
                [t("deadline"), receipt.status === "pending" && deadline],
              ]} /></div>
            </section> : <section className={panel}>
              <ol className="mb-6 grid grid-cols-5 gap-1" aria-label={t("title")}>
                {steps.map((label, index) => <li key={label} aria-current={index === step ? "step" : undefined}
                  title={t(label)} className={`h-1.5 rounded-full ${index <= progress ? "bg-pink-400" : "bg-white/10"}`}><span className="sr-only">{t(label)}</span></li>)}
              </ol>
              <h2 tabIndex={-1} ref={heading} className="mb-5 text-2xl font-semibold">{t(steps[step])}</h2>
              {issue && <p role="alert" className="mb-4 rounded-xl border border-pink-400/30 p-3 text-sm text-pink-100">{t(issue)}</p>}
              {step === 0 && (catalogue.data.services.length ? <Choices name="service" items={catalogue.data.services}
                selected={selection.serviceId} choose={(id) => choose("serviceId", id)}>
                {(item) => <><strong className="block">{item.name}</strong><span className="mt-1 block text-sm text-pink-200">{bookingPrice(locale, item.price)} · {item.duration} {t("minutes")}</span>
                  {item.description && <span className="mt-2 block text-sm text-stone-300">{item.description}</span>}</>}
              </Choices> : <p>{t("emptyService")}</p>)}
              {step === 1 && (!employeeList.data ? <ResourceState resource={employeeList} t={t} /> : employeeList.data.employees.length ?
                <Choices name="employee" items={[{ id: "any", name: t("any") }, ...employeeList.data.employees]}
                  selected={selection.employee} choose={(id) => choose("employee", id)}>{(item) => item.name}</Choices> : <p>{t("emptyStaff")}</p>)}
              {step === 2 && <>
                <label className="block max-w-xs">{t("date")}
                  <CustomDatePicker  className={field} min={catalogue.data.firstDate} max={catalogue.data.lastDate} value={selection.date}
                    onChange={(event) => choose("date", event.target.validity.valid ? event.target.value : "")} />
                </label>
                {selection.date && <div className="mt-4 space-y-3">
                  {!availability.data ? <ResourceState resource={availability} t={t} /> : <>
                    {availability.data.quoteVersion !== service?.quoteVersion ? <p role="alert">{t("changed")}</p> :
                      availability.data.slots.length ? <div className="flex flex-wrap gap-2">
                        {availability.data.slots.map((slot) => <button key={slot} type="button" aria-pressed={selection.startTime === slot}
                          className={selection.startTime === slot ? primary : button} onClick={() => setSelection((current) => ({
                            ...current, startTime: slot, quoteVersion: availability.data.quoteVersion,
                          }))}>{slot}</button>)}
                      </div> : <p role="status">{t("emptySlots")}</p>}
                    <button type="button" className={button} onClick={() => { choose("startTime", ""); availability.retry(); catalogue.retry(); }}>{t("refreshSlots")}</button>
                  </>}
                </div>}
              </>}
              {step === 3 && <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (canContinue) move(4); }}>
                {[
                  ["name", "text", "name", 100], ["phone", "tel", "tel", 32], ["email", "email", "email", 254],
                ].map(([name, type, autoComplete, maxLength]) => <label key={name}>{t(name)}
                  <input type={type} name={name} autoComplete={autoComplete} maxLength={maxLength} required={name !== "email"}
                    className={field} value={contact[name]} onChange={(event) => setContact({ ...contact, [name]: event.target.value })} />
                </label>)}
                <div className="flex gap-2 sm:col-span-2"><button type="button" className={button} onClick={() => move(2)}>{t("back")}</button>
                  <button className={primary} disabled={!canContinue}>{t("continue")}</button></div>
              </form>}
              {step === 4 && <form className="space-y-5" onSubmit={complete}>
                <Summary rows={[
                  [t("location"), salon.name], [t("service"), service?.name], [t("cost"), service && bookingPrice(locale, service.price)],
                  [t("duration"), service && `${service.duration} ${t("minutes")}`], [t("preference"), employee?.name || t("any")],
                  [t("dateLabel"), bookingDateTime(locale, selection.date, selection.startTime)],
                  [t("name"), contact.name], [t("phone"), contact.phone], [t("email"), contact.email],
                ]} />
                <p className="text-sm text-stone-300">{t(policy.confirmationMode === "approval" ? "approvalPolicy" : "automaticPolicy")}</p>
                {[
                  ["cancellationInstructions", policy.cancellationInstructions],
                  ["reschedulingInstructions", policy.reschedulingInstructions],
                ].map(([key, instructions]) => instructions && <div key={key} className="text-sm text-stone-300">
                  <h3 className="font-medium text-white">{t(key)}</h3>
                  <p className="whitespace-pre-wrap break-words">{instructions}</p>
                </div>)}
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={button} disabled={saving || issue === "unresolved" || issue === "limit"} onClick={() => move(3)}>{t("back")}</button>
                  <button className={primary} disabled={saving || !selectedQuote}>{t(saving ? "submitting" : issue === "unresolved" || issue === "limit" ? "retrySubmission" : "submit")}</button>
                </div>
              </form>}
              {step < 3 && <div className="mt-6 flex gap-2">
                {step > 0 && <button type="button" className={button} onClick={() => move(step - 1)}>{t("back")}</button>}
                <button type="button" className={primary} disabled={!canContinue} onClick={() => move(step + 1)}>{t("continue")}</button>
              </div>}
            </section>}
          </div>
        )}
      </div>
    </main>
  );
}

export default function PublicBooking() {
  const { slug } = useParams();
  return <Booking key={slug} slug={slug} />;
}
