import { useState, useRef } from "react";
import BookingSettings from "./BookingSettings.jsx";
import NotificationSettings from "./NotificationSettings.jsx";
import { SettingsFeedback, SettingsLoadState } from "./SettingsStatus.jsx";
import api, { ensureCsrfToken, isCurrentSession } from "../api/axios.js";
import { useInventoryResource, workflowErrorText } from "./workflowResource.js";
import { weekdays, profileForm, editProfileDraft, prepareProfile, hoursForm, editHoursDraft, prepareHours } from "./settingsForms.js";
import { useAuth } from "../context/useAuth.js";
import { dashboardMessage as t } from "../i18n/dashboardMessages.js";
import LanguagePreferences from "./LanguagePreferences.jsx";
import AccountSecurity from "./AccountSecurity.jsx";

const salonEndpoint = "/salons/my-salon";
const panel = "rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-6";
const field = "mt-1.5 block w-full min-w-0 rounded-lg border border-white/15 bg-[#1a0d25] px-3 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-50";
const button = "rounded-lg border border-white/15 px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-50";
const sectionKeys = { profile: "businessProfile", hours: "businessHours", booking: "bookingSettings", notifications: "notifications", language: "languagePreferences", account: "accountSettings" };
const inputs = [
  ["salonName", "salonName", { autoComplete: "organization", required: true, maxLength: 100 }],
  ["phone", "businessPhone", { type: "tel", autoComplete: "tel", required: true, maxLength: 20 }],
  ["email", "salonEmail", { type: "email", autoComplete: "email", maxLength: 254 }],
  ["logo", "logoUrl", { type: "url" }],
  ["street", "street", { autoComplete: "street-address", required: true }],
  ["city", "city", { autoComplete: "address-level2", required: true }],
  ["state", "province", { autoComplete: "address-level1" }],
  ["country", "country", { autoComplete: "country-name", required: true }],
  ["postalCode", "postal", { autoComplete: "postal-code" }],
];

async function loadSalon(signal) {
  const { data, config } = await api.get(salonEndpoint, { signal });
  return { data: { salon: data.salon, session: config } };
}

function ProfileFields({ values, onChange, message }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {inputs.map(([name, label, attributes]) => (
        <label className="min-w-0 text-sm text-gray-300" key={name}>{message(label)}
          <input className={field} value={values[name]} onChange={(event) => onChange(name, event.target.value)} {...attributes} />
          {name === "email" && <span className="mt-1 block text-xs text-gray-400">{message("salonEmail")}</span>}
        </label>
      ))}
      <label className="text-sm text-gray-300 sm:col-span-2">Description
        <textarea className={field} rows={4} maxLength={1000} value={values.description} onChange={(event) => onChange("description", event.target.value)} />
      </label>
    </div>
  );
}

function HoursFields({ values, onChange, message }) {
  return (
    <div className="space-y-2">
      {weekdays.map((day) => {
        const { enabled, opening, closing } = values[day];
        return (
          <div key={day} role="group" aria-label={day} className="grid grid-cols-2 items-end gap-3 rounded-xl border border-white/10 px-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <label className="col-span-2 flex min-w-0 items-center gap-3 self-center text-sm text-gray-200 sm:col-span-1">
              <input type="checkbox" checked={enabled} className="size-4 accent-pink-500" onChange={(event) => onChange(day, { enabled: event.target.checked })} />
              <span className="capitalize">{day}</span><span className="text-xs text-gray-400">{enabled ? message("open") : message("closed")}</span>
            </label>
            {enabled && (
              <>
                <label className="min-w-0 text-sm text-gray-300">{message("opens")}
                  <input type="time" className={field} value={opening} onChange={(event) => onChange(day, { opening: event.target.value })} required />
                </label>
                <label className="min-w-0 text-sm text-gray-300">{message("closes")}
                  <input type="time" className={field} value={closing} onChange={(event) => onChange(day, { closing: event.target.value })} required />
                </label>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export { SettingsFeedback, SettingsLoadState };

export function SettingsEditor({ initialSalon, session }) {
  const { user } = useAuth();
  const language = ["en", "ne", "hi"].includes(user?.preferredLanguage) ? user.preferredLanguage : "en";
  const translate = (key, values) => t(language, key, values);
  const sections = Object.fromEntries(Object.entries(sectionKeys).map(([key, translation]) => [key, translate(translation)]));
  const [salon, setSalon] = useState(initialSalon);
  const [section, setSection] = useState("profile");
  const [bookingOpened, setBookingOpened] = useState(false);
  const [hoursRevision, setHoursRevision] = useState(0);
  const [profileDraft, setProfileDraft] = useState({});
  const [hoursDraft, setHoursDraft] = useState({});
  const [request, setRequest] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);
  const isProfile = section === "profile";

  function clearFeedback() { setError(""); setMessage(""); }

  function selectSection(key) {
    if (key === "booking") setBookingOpened(true);
    setSection(key);
    clearFeedback();
  }

  async function save(event) {
    event.preventDefault();
    if (inFlight.current) return;
    clearFeedback();
    const changes = isProfile ? prepareProfile(profileDraft, salon) : prepareHours(hoursDraft, salon);
    if (changes.error) return setError(changes.error);
    if (!Object.keys(changes.body).length) return setMessage("There are no changes to save.");
    inFlight.current = true;
    setRequest("save");
    try {
      if (!isCurrentSession(session)) throw new Error("Your session changed. Reopen Settings before saving.");
      await ensureCsrfToken();
      if (!isCurrentSession(session)) throw new Error("Your session changed. Reopen Settings before saving.");
      const { data, config } = await api.put(salonEndpoint, changes.body);
      if (!isCurrentSession(config)) throw new Error("Your session changed. Reopen Settings to check the saved values.");
      setSalon(data.salon);
      if (isProfile) setProfileDraft({});
      else {
        setHoursDraft({});
        setHoursRevision((current) => current + 1);
      }
      setMessage(isProfile ? "Business profile saved." : "Business hours saved.");
    } catch (requestError) {
      setError(workflowErrorText(requestError));
    } finally {
      inFlight.current = false;
      setRequest(null);
    }
  }

  async function reloadSavedSettings() {
    if (inFlight.current) return;
    clearFeedback();
    inFlight.current = true;
    setRequest("reload");
    try {
      if (!isCurrentSession(session)) throw new Error("Your session changed. Reopen Settings to reload.");
      const { data } = await loadSalon();
      if (!isCurrentSession(data.session)) throw new Error("Your session changed. Reopen Settings to reload.");
      setSalon(data.salon);
      setMessage("Saved settings reloaded. Unsaved edits were kept.");
    } catch (requestError) {
      setError(workflowErrorText(requestError));
    } finally {
      inFlight.current = false;
      setRequest(null);
    }
  }

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[12rem_minmax(0,1fr)]">
      <nav className="flex flex-wrap content-start gap-2 lg:flex-col" aria-label="Settings sections">
        {Object.entries(sections).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={section === key} disabled={Boolean(request)} onClick={() => selectSection(key)}
            className={`${button} text-left ${section === key ? "border-pink-400/50 bg-pink-500/15 text-pink-100" : "text-gray-300"}`}>
            {label}
          </button>
        ))}
      </nav>
      <div className="min-w-0">
        {(isProfile || section === "hours") && (
          <form className={`${panel} min-w-0 space-y-5`} noValidate aria-labelledby="settings-section-title" aria-busy={Boolean(request)} onSubmit={save}>
            <div>
              <h3 id="settings-section-title" className="text-xl font-semibold text-white">{sections[section]}</h3>
              {!isProfile && <p className="mt-1 text-sm text-gray-400">{translate("weeklyHours")}</p>}
            </div>
            <fieldset disabled={Boolean(request)} className="min-w-0">
              {isProfile ? <ProfileFields values={profileForm(salon, profileDraft)} message={translate} onChange={(name, value) => { setProfileDraft((draft) => editProfileDraft(draft, salon, name, value)); clearFeedback(); }} />
                : <HoursFields values={hoursForm(salon, hoursDraft)} message={translate} onChange={(day, changes) => { setHoursDraft((draft) => editHoursDraft(draft, salon, day, changes)); clearFeedback(); }} />}
            </fieldset>
            <SettingsFeedback error={error} message={message} saving={request === "save"} reloading={request === "reload"} />
            <div className="flex flex-wrap gap-3">
              <button type="submit" disabled={Boolean(request)} className="rounded-lg bg-pink-600 px-4 py-2 text-sm font-semibold text-white hover:bg-pink-500 focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-50">{isProfile ? translate("saveProfile") : translate("saveHours")}</button>
              <button type="button" disabled={Boolean(request)} className={button} onClick={reloadSavedSettings}>{translate("reloadSettings")}</button>
            </div>
          </form>
        )}
        {bookingOpened && <div hidden={section !== "booking"}><BookingSettings hoursRevision={hoursRevision} language={language} /></div>}
        <div hidden={section !== "notifications"}><NotificationSettings language={language} /></div>
        <div hidden={section !== "language"}><LanguagePreferences /></div>
        {section === "account" && <AccountSecurity />}
      </div>
    </div>
  );
}

export default function SettingsSection() {
  const resource = useInventoryResource(loadSalon);
  if (resource.status !== "success" || !resource.data?.salon) {
    return <SettingsLoadState status={resource.status} error={resource.error} retry={resource.refresh} />;
  }
  return <SettingsEditor initialSalon={resource.data.salon} session={resource.data.session} />;
}
