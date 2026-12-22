import { VisitTime } from "../components/VisitTime.jsx";
import CustomDatePicker from "../components/ui/CustomDatePicker.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/useAuth.js";
import api from "../api/axios";
import SessionSignOut from "../components/SessionSignOut.jsx";
import StaffInventorySection from "../components/StaffInventorySection.jsx";
import BrandLogo from "../components/BrandLogo.jsx";

const weekDays = [
  ["monday", "Monday"], ["tuesday", "Tuesday"], ["wednesday", "Wednesday"],
  ["thursday", "Thursday"], ["friday", "Friday"], ["saturday", "Saturday"], ["sunday", "Sunday"],
];
const sectionTabs = ["Workspace", "Notifications"];
const staffAppointmentStatusStyle = {
  pending: "border-amber-300/20 bg-amber-300/10 text-amber-200",
  confirmed: "border-emerald-300/20 bg-emerald-300/10 text-emerald-200",
  completed: "border-sky-300/20 bg-sky-300/10 text-sky-200",
  cancelled: "border-rose-300/20 bg-rose-300/10 text-rose-200",
};
const nepalDateValue = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kathmandu", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(date));

function titleCaseName(value) {
  return String(value || "").trim().toLocaleLowerCase().replace(/(^|[\s'-])([\p{L}])/gu, (_, separator, letter) => `${separator}${letter.toLocaleUpperCase()}`);
}

function nameInitials(value) {
  return String(value || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join("");
}

function StaffDashboard() {
  const { user } = useAuth();
  // Remount the complete tree, including feed and preferences, on account changes.
  const accountId = user?.id ?? user?._id;
  if (!accountId || user.role !== "staff") return null;
  return <StaffWorkspace key={accountId} user={user} />;
}

function StaffWorkspace({ user }) {
  const pending = useRef(null);
  const notifications = useRef(null);
  const [profile, setProfile] = useState(null);
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notificationUnreadCount, setNotificationUnreadCount] = useState(0);
  const [appointmentBusyId, setAppointmentBusyId] = useState("");
  const [appointmentFeedback, setAppointmentFeedback] = useState("");
  const [rescheduleId, setRescheduleId] = useState("");
  const [rescheduleDraft, setRescheduleDraft] = useState({ date: "", startTime: "", note: "" });
  const [rescheduleError, setRescheduleError] = useState("");
  const [activeSection, setActiveSection] = useState("Workspace");
  const showNotifications = activeSection === "Notifications";
  const displayName = titleCaseName(profile?.name || user.name);
  const services = Array.isArray(profile?.assignedServices)
    ? profile.assignedServices.filter(service => service?._id && service.name) : [];
  const activeTabIndex = sectionTabs.indexOf(activeSection);

  const loadStaffDashboard = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    setLoading(true);
    setError("");
    try {
      const [profileResponse, appointmentsResponse] = await Promise.all([
        api.get("/staff/me/profile", { signal }),
        api.get("/staff/me/appointments", { signal }),
      ]);
      if (signal.aborted) return;
      const staff = profileResponse.data?.staff;
      const visits = appointmentsResponse.data?.appointments;
      if (!staff?._id || !Array.isArray(visits)) {
        setProfile(null);
        setAppointments([]);
        setError("Unable to load your staff dashboard.");
        return;
      }
      setProfile(staff);
      setAppointments(visits.filter(visit => (visit?.staff?._id ?? visit?.staff) === staff._id));
    } catch (requestError) {
      if (signal.aborted) return;
      const status = requestError.response?.status;
      if (status === 401 || status === 403) {
        setProfile(null);
        setAppointments([]);
        setNotificationUnreadCount(0);
        setActiveSection("Workspace");
      }
      let message = requestError.response?.data?.message || "Unable to load your staff dashboard.";
      if (status === 401) message = "Your session has expired. Please sign in again.";
      else if (status === 403) message = requestError.response?.data?.message || "This staff account is inactive or not linked.";
      else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
      setError(message);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void Promise.resolve().then(() => { if (mounted) void loadStaffDashboard(); });
    return () => {
      mounted = false;
      pending.current?.abort();
    };
  }, [loadStaffDashboard]);

  const updateAppointmentStatus = async (appointment, status) => {
    setAppointmentBusyId(appointment._id);
    setError("");
    setAppointmentFeedback("");
    try {
      const response = await api.patch(`/staff/me/appointments/${appointment._id}/status`, { status });
      setAppointmentFeedback(response.data?.message || "Appointment status updated.");
      await loadStaffDashboard();
    } catch (requestError) {
      setError(requestError.response?.data?.message || (!requestError.response
        ? "Could not reach the server. Check your connection and retry."
        : "Unable to update this appointment."));
    } finally {
      setAppointmentBusyId("");
    }
  };

  const openReschedule = (appointment) => {
    setRescheduleId(appointment._id);
    setRescheduleDraft({ date: nepalDateValue(appointment.appointmentDate), startTime: appointment.startTime || "", note: "" });
    setRescheduleError("");
    setAppointmentFeedback("");
  };

  const saveReschedule = async (event, appointment) => {
    event.preventDefault();
    setAppointmentBusyId(appointment._id);
    setRescheduleError("");
    setAppointmentFeedback("");
    try {
      const response = await api.patch(`/appointments/${appointment._id}/reschedule`, rescheduleDraft);
      setRescheduleId("");
      setAppointmentFeedback(response.data?.message || (response.data?.emailSent
        ? "Appointment rescheduled. Customer email sent."
        : "Appointment rescheduled. Please inform the customer directly."));
      await loadStaffDashboard();
    } catch (requestError) {
      setRescheduleError(requestError.response?.data?.message || (!requestError.response
        ? "Could not reach the server. Check your connection and retry."
        : "Unable to reschedule this appointment."));
    } finally {
      setAppointmentBusyId("");
    }
  };

  return (
    <main className="min-h-screen bg-[#09000f] px-4 py-5 text-white sm:px-8 sm:py-8">
      <div className="mx-auto max-w-6xl">
      <header className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] items-center gap-x-3 gap-y-3 border-b border-white/[0.06] pb-6 sm:flex sm:flex-wrap sm:justify-between sm:gap-5">
        <a href="/staff/dashboard" aria-label="SalonSathi staff workspace" className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300/70">
          <BrandLogo className="h-9 w-auto max-w-[112px] object-contain sm:h-12 sm:max-w-[165px]" />
        </a>
        <div className="flex min-w-0 items-center gap-2 sm:gap-4">
          <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-fuchsia-300/15 bg-gradient-to-br from-violet-400/20 to-fuchsia-400/10 text-sm font-semibold tracking-wide text-fuchsia-100 shadow-[0_8px_24px_rgba(168,85,247,0.1)] sm:h-12 sm:w-12">{nameInitials(displayName)}</span>
          <div className="min-w-0">
            <p className="hidden text-[11px] font-semibold uppercase tracking-[0.2em] text-pink-300 sm:block">Staff workspace</p>
            <h1 className="mt-0 truncate text-lg font-semibold tracking-tight sm:mt-1 sm:text-[28px]">Welcome{displayName && `, ${displayName}`}</h1>
            <p className="mt-1.5 hidden text-sm text-slate-400 sm:block">{showNotifications ? "Your bookings and workspace updates, all in one place." : "Your appointments, services, and working schedule."}</p>
          </div>
          <span className="hidden shrink-0 rounded-full border border-emerald-300/10 bg-emerald-300/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 sm:inline-flex">Staff{profile?.status && ` · ${titleCaseName(profile.status)}`}</span>
        </div>
        <div className="col-span-2 flex w-full items-center justify-end gap-2.5 sm:col-span-1 sm:w-auto">
          <SessionSignOut />
          <button type="button" onClick={() => { void loadStaffDashboard(); notifications.current?.refresh(); }} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.025] px-3.5 py-2.5 text-sm font-medium text-slate-200 transition-all duration-200 hover:border-fuchsia-300/25 hover:bg-fuchsia-400/[0.06] hover:text-white disabled:cursor-wait disabled:opacity-60">
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}><path d="M16.2 8a6.4 6.4 0 0 0-11-2L3.5 7.7M3.5 4.5v3.2h3.2M3.8 12a6.4 6.4 0 0 0 11 2l1.7-1.7m0 3.2v-3.2h-3.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {error && <p role="alert" className="mt-6 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-300">{error}</p>}
      <nav aria-label="Staff sections" className="relative mt-6 grid w-full max-w-sm grid-flow-col rounded-full border border-white/[0.06] bg-[#130b1a] p-1" style={{ gridTemplateColumns: `repeat(${sectionTabs.length}, minmax(0, 1fr))` }}>
        <span aria-hidden="true" className="absolute bottom-1 top-1 rounded-full border border-fuchsia-300/15 bg-gradient-to-r from-violet-500/20 to-fuchsia-500/15 shadow-[0_4px_16px_rgba(139,92,246,0.1)] transition-all duration-300 ease-out" style={{ left: `${activeTabIndex * (100 / sectionTabs.length)}%`, width: `${100 / sectionTabs.length}%` }} />
        {sectionTabs.map((section) => <button key={section} type="button" disabled={!profile} onClick={() => setActiveSection(section)} aria-current={activeSection === section ? "page" : undefined} className={`relative z-10 min-w-0 rounded-full px-4 py-2.5 text-sm font-medium transition-colors duration-200 ${activeSection === section ? "text-violet-100" : "text-slate-400 hover:text-slate-100"}`}>
          <span className="inline-flex items-center gap-2">{section}{section === "Notifications" && notificationUnreadCount > 0 && <span className="min-w-5 rounded-full border border-fuchsia-300/15 bg-fuchsia-300/10 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-fuchsia-200">{notificationUnreadCount}</span>}</span>
        </button>)}
      </nav>
      {showNotifications && profile ? (
        <div className="mt-6">
          <StaffInventorySection ref={notifications} notificationsOnly onUnreadCountChange={setNotificationUnreadCount}>
            {profile.permissions?.inventoryManagement === true && <StaffInventorySection stockOnly />}
          </StaffInventorySection>
        </div>
      ) : loading && !profile ? <p role="status" className="mt-10 text-center text-gray-400">Loading your workspace...</p> : profile && (
        <>
          <section className="mt-8 grid gap-5 lg:grid-cols-3">
            <article className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#1a0d25] to-[#100718] p-6">
              <h2 className="text-lg font-semibold">My Profile</h2>
              <p className="mt-4 text-gray-200">{displayName}</p>
              <p className="mt-1 text-sm text-gray-400">{profile.position?.trim() || "Position not provided"}</p>
              <p className="mt-3 text-sm text-gray-400">{profile.email || user.email || "Email not provided"}</p>
              <p className="mt-1 text-sm text-gray-400">{profile.phone?.trim() || "Phone not provided"}</p>
            </article>
            <article className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#1a0d25] to-[#100718] p-6 lg:col-span-2">
              <h2 className="text-lg font-semibold">My Services</h2>
              {services.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2">{services.map((service) => (
                <div key={service._id} className="rounded-xl border border-white/10 bg-black/20 p-4">
                  <p className="font-medium">{service.name}</p><p className="mt-1 text-sm text-pink-300">{service.category}</p>
                  <p className="mt-2 text-xs text-gray-400">{service.duration} min · NPR {service.price?.toLocaleString("en-IN")}</p>
                </div>
              ))}</div> : <p className="mt-4 text-sm text-gray-400">No services assigned yet.</p>}
            </article>
          </section>
          <section className="mt-5 rounded-2xl border border-white/10 bg-[#13091d] p-6">
            <h2 className="text-lg font-semibold">My Working Schedule</h2>
            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
              {weekDays.map(([key, label]) => {
                const day = profile.schedule?.[key];
                const working = day?.isWorking ?? day?.enabled;
                const breaks = day?.breaks?.filter(period => period?.startTime && period.endTime);
                return <div key={key} className="rounded-xl border border-white/10 bg-black/20 p-4">
                  <p className="text-sm font-medium">{label}</p>
                  <p className="mt-2 text-sm text-gray-400">{!working ? "Day off" : day.startTime && day.endTime ? `${day.startTime} – ${day.endTime}` : "Hours unavailable"}</p>
                  {working && breaks?.length > 0 && <p className="mt-2 text-xs text-gray-500">Breaks: {breaks.map((period) => `${period.startTime}–${period.endTime}`).join(", ")}</p>}
                </div>;
              })}
            </div>
          </section>
          <section className="mt-5 rounded-2xl border border-white/10 bg-[#13091d] p-6">
            <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">My Appointments</h2><p className="mt-1 text-sm text-gray-400">Appointments assigned to your staff profile.</p></div><span className="rounded-full bg-pink-500/10 px-3 py-1 text-xs text-pink-200">{appointments.length}</span></div>
            {appointmentFeedback && <p role="status" className="mt-4 rounded-xl border border-emerald-300/15 bg-emerald-300/[0.05] p-3 text-sm text-emerald-200">{appointmentFeedback}</p>}
            {appointments.length ? <div className="mt-5 space-y-3">{appointments.map((appointment) => (
              <article key={appointment._id} className="rounded-xl border border-white/10 bg-black/20 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-medium">{appointment.service?.name || "Service"}</h3><p className="mt-1 text-sm text-gray-400">Customer: {(appointment.customerContact || appointment.customer)?.name || "Customer"}</p></div><span className={`rounded-full border px-3 py-1 text-xs capitalize ${staffAppointmentStatusStyle[appointment.status] || "border-white/10 bg-white/5 text-slate-300"}`}>{appointment.status}</span></div>
                <p className="mt-3 text-sm text-gray-300">{appointment.appointmentDate ? new Date(appointment.appointmentDate).toLocaleDateString() : "Date unavailable"}{appointment.startTime ? ` · ${appointment.startTime}` : ""} · {appointment.duration} min</p>
                {appointment.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-gray-400">Notes: {appointment.notes}</p>}
                <details className="mt-3 text-sm text-gray-300"><summary className="cursor-pointer font-medium">Status history</summary>{appointment.statusHistory?.length ? <ol className="mt-2 space-y-2 border-l border-white/15 pl-3">{appointment.statusHistory.map((event, index) => <li key={`${event.at}-${event.to}-${index}`}><p>{event.change === "rescheduled" ? "Appointment rescheduled" : event.from ? `${event.from} → ${event.to}` : `Booked as ${event.to}`}</p>{event.change === "rescheduled" && <><p className="text-xs text-gray-400">{nepalDateValue(event.oldDate)} · {event.oldStartTime} → {nepalDateValue(event.newDate)} · {event.newStartTime}</p>{event.note && <p className="whitespace-pre-wrap text-xs text-gray-400">Note: {event.note}</p>}</>}<p className="text-xs text-gray-400">{event.actor === "staff" ? "Staff" : event.actor === "owner" ? "Salon owner" : event.actor === "system" ? "System" : "Online booking"}{event.at ? ` · ${new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kathmandu", dateStyle: "medium", timeStyle: "short" }).format(new Date(event.at))} Kathmandu` : ""}</p></li>)}</ol> : <p className="mt-2 text-xs text-gray-500">No status changes recorded.</p>}</details>
                <div className="mt-4 flex flex-wrap gap-2 border-t border-white/5 pt-4">
                  <VisitTime appointment={appointment} role="staff" onSaved={async message => { setAppointmentFeedback(message); await loadStaffDashboard(); }} />
                  {appointment.status === "pending" && !appointment.suggestion && <button type="button" disabled={appointmentBusyId === appointment._id} onClick={() => void updateAppointmentStatus(appointment, "confirmed")} className="rounded-lg border border-emerald-300/20 px-3 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-300/[0.06] disabled:opacity-50">{appointmentBusyId === appointment._id ? "Updating…" : "Confirm"}</button>}
                  {appointment.status === "confirmed" && <button type="button" disabled={appointmentBusyId === appointment._id} onClick={() => void updateAppointmentStatus(appointment, "completed")} className="rounded-lg border border-sky-300/20 px-3 py-2 text-xs font-medium text-sky-200 transition hover:bg-sky-300/[0.06] disabled:opacity-50">{appointmentBusyId === appointment._id ? "Updating…" : "Mark completed"}</button>}
                  {["pending", "confirmed"].includes(appointment.status) && <button type="button" disabled={appointmentBusyId === appointment._id} onClick={() => void updateAppointmentStatus(appointment, "cancelled")} className="rounded-lg border border-rose-300/20 px-3 py-2 text-xs font-medium text-rose-200 transition hover:bg-rose-300/[0.06] disabled:opacity-50">{appointmentBusyId === appointment._id ? "Updating…" : "Cancel"}</button>}
                  {["pending", "confirmed"].includes(appointment.status) && <button type="button" disabled={appointmentBusyId === appointment._id} onClick={() => rescheduleId === appointment._id ? setRescheduleId("") : openReschedule(appointment)} className="rounded-lg border border-fuchsia-300/20 px-3 py-2 text-xs font-medium text-fuchsia-200 transition hover:bg-fuchsia-300/[0.06] disabled:opacity-50">Reschedule</button>}
                </div>
                {rescheduleId === appointment._id && <form onSubmit={(event) => void saveReschedule(event, appointment)} className="mt-4 grid gap-3 rounded-xl border border-white/10 bg-[#150b1e] p-4 sm:grid-cols-2" aria-label="Reschedule appointment">
                  <label className="text-xs font-medium text-gray-300">Date<CustomDatePicker required min={nepalDateValue(new Date())} value={rescheduleDraft.date} onChange={(event) => setRescheduleDraft((current) => ({ ...current, date: event.target.value }))} className="mt-2 w-full rounded-lg border border-white/15 bg-[#100718] px-3 py-2.5 text-sm text-white" /></label>
                  <label className="text-xs font-medium text-gray-300">Start time<input type="time" required value={rescheduleDraft.startTime} onChange={(event) => setRescheduleDraft((current) => ({ ...current, startTime: event.target.value }))} className="mt-2 block min-h-11 w-full rounded-lg border border-white/15 bg-[#100718] px-3 py-2.5 text-sm text-white" /></label>
                  <label className="text-xs font-medium text-gray-300 sm:col-span-2">Reason / note for customer<input type="text" maxLength={200} value={rescheduleDraft.note} onChange={(event) => setRescheduleDraft((current) => ({ ...current, note: event.target.value }))} className="mt-2 block min-h-11 w-full rounded-lg border border-white/15 bg-[#100718] px-3 py-2.5 text-sm text-white" /></label>
                  {rescheduleError && <p role="alert" className="text-sm text-rose-200 sm:col-span-2">{rescheduleError}</p>}
                  <div className="flex flex-wrap gap-2 sm:col-span-2"><button type="submit" disabled={appointmentBusyId === appointment._id} className="rounded-lg bg-fuchsia-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{appointmentBusyId === appointment._id ? "Saving…" : "Save new time"}</button><button type="button" disabled={appointmentBusyId === appointment._id} onClick={() => setRescheduleId("")} className="rounded-lg border border-white/15 px-4 py-2 text-xs text-gray-200 disabled:opacity-50">Cancel</button></div>
                </form>}
              </article>
            ))}</div> : <p className="mt-5 rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-gray-400">No appointments assigned yet.</p>}
          </section>
        </>
      )}
      </div>
    </main>
  );
}

export default StaffDashboard;
