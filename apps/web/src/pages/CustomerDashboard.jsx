import CustomDatePicker from "../components/ui/CustomDatePicker.jsx";
import CustomSelect from "../components/ui/CustomSelect.jsx";
import SalonTeamCard from "./SalonTeamCard.jsx";
import { QuickTimes, VisitTime } from "../components/VisitTime.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SessionSignOut from "../components/SessionSignOut.jsx";
import BrandLogo from "../components/BrandLogo.jsx";
import { useAuth } from "../context/useAuth.js";
import api from "../api/axios";
import useRealtimeEvents from "../hooks/useRealtimeEvents.js";
import { appointmentStatus, formatAppointmentTime } from "./customerAppointmentStatus.js";
import {
  customerInitials, filterCustomerAppointments, formatStaffCount, salonTeamRows, catalogueSalons, teamBookingChoice, bookingToday, bookingTimeError, staffConflict, relativeNotificationTime, titleCaseCustomerName, upcomingAppointments,
} from "./customerDashboardPresentation.js";

function useSalonTeams(salons, extraService) {
  const [teams, setTeams] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const targets = extraService ? [...salons, ...catalogueSalons([extraService])] : salons;
    for (const { id, serviceIds } of targets) {
      const save = team => {
        if (!signal.aborted) setTeams(current => ({ ...current, [id]: team }));
      };
      api.get(`/appointments/services/${serviceIds[0]}/staff-counts`, { signal })
        .then(({ data }) => save(data ?? null))
        .catch(() => save(null));
    }
    return () => controller.abort();
  }, [salons, extraService]);
  return teams;
}

function SalonTeam({ team, salonName, staffOptions, selectedId, onSelect, disabled }) {
  const rows = salonTeamRows(team, staffOptions);
  return (
    <div className={salonName ? "space-y-3" : "mt-5 space-y-3"} role="group" aria-label="Staff at this salon" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        {salonName && <h3 className="font-semibold text-white">{salonName}</h3>}
        <span className="inline-flex items-center gap-2 rounded-full border border-emerald-300/15 bg-emerald-300/[0.05] px-3 py-2 text-xs font-medium text-emerald-100">
          <span aria-hidden="true" className="text-emerald-300">●</span>
          {salonName ? "Active:" : "Active staff"} <strong>{formatStaffCount(team?.activeCount)}</strong>
        </span>
        <span className="inline-flex items-center gap-2 rounded-full border border-amber-300/15 bg-amber-300/[0.08] px-3 py-2 text-xs font-medium text-amber-200">
          <span aria-hidden="true" className="text-amber-300">●</span>
          {salonName ? "Not active:" : "Inactive staff"} <strong>{formatStaffCount(team?.inactiveCount)}</strong>
        </span>
      </div>
      {rows ? rows.map(({ label, empty, members }) => (
        <div key={label} className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <span className="font-medium">{label}:</span>
          {members.length === 0 && <span>{empty}</span>}
          {members.map(({ id, name, selectable }) => selectable ? (
            <button key={id} type="button" disabled={disabled} aria-pressed={selectedId === id}
              aria-label={`Choose ${name} as preferred staff`} onClick={() => onSelect(id)}
              className={selectedId === id
                ? "rounded-full bg-gradient-to-r from-pink-600 to-purple-600 px-3 py-2 font-semibold text-white"
                : "rounded-full border border-fuchsia-300/20 px-3 py-2 font-semibold text-fuchsia-100 hover:bg-fuchsia-300/[0.06]"}>
              {name}
            </button>
          ) : (
            <span key={id} className="rounded-full border border-white/10 bg-[#130b1a] px-3 py-2 text-slate-400">{name}</span>
          ))}
        </div>
      )) : <p className="text-xs text-slate-400">{team === undefined ? "Loading team..." : "—"}</p>}
    </div>
  );
}

const dashboardSections = [
  { id: "browse", title: "Browse Salons" },
  { id: "book", title: "Book Appointment" },
  { id: "bookings", title: "My Bookings" },
  { id: "notifications", title: "Notifications" },
];
const bookingFilters = [["all", "All"], ["upcoming", "Upcoming"], ["past", "Past"]];
const categoryIconStyle = {
  appointments: "border-violet-300/15 bg-violet-300/[0.08] text-violet-200",
  inventory: "border-amber-300/15 bg-amber-300/[0.08] text-amber-200",
  security: "border-fuchsia-300/15 bg-fuchsia-300/[0.08] text-pink-300",
};

function Icon({ name, className = "h-5 w-5" }) {
  const shared = { "aria-hidden": true, width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", className };
  if (name === "search") return <svg {...shared}><circle cx="10.8" cy="10.8" r="6.5" stroke="currentColor" strokeWidth="1.7" /><path d="m16 16 4.2 4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>;
  if (name === "calendar") return <svg {...shared}><rect x="3.5" y="5" width="17" height="16" rx="2.5" stroke="currentColor" strokeWidth="1.6" /><path d="M7.5 3v4M16.5 3v4M4 9.5h16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /><path d="M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" /></svg>;
  if (name === "box") return <svg {...shared}><path d="m4 7 8-4 8 4v10l-8 4-8-4V7Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="m4.5 7.3 7.5 4 7.5-4M12 11.5V20" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /></svg>;
  if (name === "shield") return <svg {...shared}><path d="M12 3 19 6v5c0 4.7-2.8 8-7 10-4.2-2-7-5.3-7-10V6l7-3Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  if (name === "bell") return <svg {...shared}><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Zm-8 12h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
  return <svg {...shared}><path d="M5 12h13m-5-5 5 5-5 5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function LoadingSkeleton({ className = "" }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-xl bg-white/[0.055] ${className}`} />;
}

function ServiceSkeleton() {
  return <article className="overflow-hidden rounded-2xl border border-white/10 bg-[#13091d]">
    <LoadingSkeleton className="aspect-[4/3] rounded-none" />
    <div className="space-y-3 p-5"><LoadingSkeleton className="h-4 w-20" /><LoadingSkeleton className="h-6 w-2/3" /><LoadingSkeleton className="h-4 w-full" /><LoadingSkeleton className="h-4 w-4/5" /><div className="flex justify-between pt-3"><LoadingSkeleton className="h-6 w-24" /><LoadingSkeleton className="h-10 w-28" /></div></div>
  </article>;
}

function CategoryIcon({ category }) {
  const name = category === "security" ? "shield" : category === "inventory" ? "box" : "calendar";
  return <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${categoryIconStyle[category] || categoryIconStyle.appointments}`}><Icon name={name} /></span>;
}

function formatRescheduleDate(value) {
  if (!value) return "Date unavailable";
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { dateStyle: "medium" }) : "Date unavailable";
}

function ServiceCard({ service, onBook }) {
  const [failedUrl, setFailedUrl] = useState(null);
  const imageUrl = service.imageUrl;
  const salon = service.salon;
  const categoryLabel = service.category
    ? String(service.category).trim().toLocaleLowerCase().replace(/(^|[\s&/-])([\p{L}])/gu,
      (_, separator, letter) => `${separator}${letter.toLocaleUpperCase()}`)
    : "";

  return <article className="group flex h-full min-w-0 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#180d22] [overflow-wrap:anywhere] shadow-[0_16px_45px_rgba(0,0,0,0.12)] transition-all duration-200 hover:-translate-y-0.5 hover:border-fuchsia-500/40 hover:shadow-[0_20px_48px_rgba(0,0,0,0.25)]">
    <div className="relative aspect-[4/3] overflow-hidden rounded-t-xl bg-[#130b1a]">
      {imageUrl && failedUrl !== imageUrl ? <img src={imageUrl} alt={service.name} loading="lazy" onError={() => setFailedUrl(imageUrl)} className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.025]" />
        : <div role="img" aria-label={`${service.name} image unavailable`} className="relative flex h-full w-full items-end overflow-hidden bg-[radial-gradient(ellipse_at_20%_15%,rgba(217,70,239,0.28),transparent_42%),radial-gradient(ellipse_at_90%_85%,rgba(139,92,246,0.3),transparent_48%),linear-gradient(135deg,#2b153a,#140b20_65%,#21102e)] p-5 sm:p-6">
          <span aria-hidden="true" className="absolute -right-8 -top-12 size-48 rounded-full border border-fuchsia-100/10 bg-fuchsia-200/[0.035] shadow-[0_0_60px_rgba(217,70,239,0.14)]" />
          <span aria-hidden="true" className="absolute right-8 top-8 size-24 rounded-full border border-violet-100/10" />
          <span aria-hidden="true" className="absolute right-16 top-16 size-8 rounded-full bg-pink-200/10 blur-sm" />
          <span className="relative flex items-center gap-3 text-white/90"><span className="grid size-11 place-items-center rounded-2xl border border-fuchsia-100/20 bg-white/[0.07] text-2xl text-pink-200">✦</span><span className="min-w-0"><span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-fuchsia-100/70">SalonSathi</span><span className="mt-1 block max-w-[16rem] truncate text-sm font-medium">{salon?.salonName ? titleCaseCustomerName(salon.salonName) : "A moment for you"}</span></span></span>
        </div>}
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-linear-to-t from-[#180d22] via-[#180d22]/45 to-transparent" />
      {categoryLabel && <span className="absolute left-4 top-4 max-w-[85%] truncate rounded-full border border-white/10 bg-[#130b1a] px-3 py-1.5 text-[11px] font-semibold tracking-wide text-white shadow-sm backdrop-blur">{categoryLabel}</span>}
    </div>
    <div className="flex flex-1 flex-col px-5 pt-2 pb-5">
      <h3 className="min-h-14 line-clamp-2 text-lg font-semibold leading-7 text-[#fffafc]">{service.name}</h3>
      <p className="mt-1 min-h-5 text-sm font-medium text-pink-200">{salon?.salonName && titleCaseCustomerName(salon.salonName)}{salon?.address?.city ? <span className="font-normal text-slate-400"> · {salon.address.city}</span> : null}</p>
      <p className="mt-3 mb-5 line-clamp-2 h-10 whitespace-pre-wrap text-sm leading-5 text-slate-300">{service.description}</p>
      <div className="mt-auto grid grid-cols-[1fr_auto] items-center gap-3 border-t border-white/10 pt-4">
        <div><p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-400">Price</p><p className="mt-0.5 text-base font-semibold text-white">NPR {typeof service.price === "number" ? service.price.toLocaleString("en-IN") : "—"}</p></div>
        <span className="rounded-full border border-white/10 bg-[#130b1a] px-2.5 py-1.5 text-xs font-medium text-slate-300">{typeof service.duration === "number" ? `${service.duration} min` : "Duration varies"}</span>
        <button type="button" onClick={() => onBook(service)} className="col-span-2 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_8px_24px_rgba(217,70,133,0.15)] transition-all duration-200 hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#160e1b]">Book now <Icon name="arrow" className="h-4 w-4" /></button>
      </div>
    </div>
  </article>;
}

function DashboardStat({ label, loading, value, onClick }) {
  return (
    <button type="button" onClick={onClick}
      className="group flex min-w-0 items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-[#100718]/55 px-3.5 py-3 text-left transition hover:border-pink-300/30 hover:bg-pink-300/[0.06] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pink-300 sm:flex-col sm:items-stretch">
      <span className="text-[10px] leading-4 font-semibold tracking-[0.1em] text-slate-300 uppercase">{label}</span>
      <span className="flex items-center justify-between gap-2">
        {loading ? <span className="h-6 w-10 animate-pulse rounded-lg bg-white/10" /> :
          <span className="text-xl font-semibold tabular-nums">{value}</span>}
        <Icon name="arrow" className="size-4 text-pink-200/70 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" />
      </span>
    </button>
  );
}

function CustomerDashboard() {
  const { user } = useAuth();
  const accountId = user?.id ?? user?._id;
  if (!accountId || user.role !== "customer") return null;
  // Discard the entire previous account tree before rendering the next identity.
  return <CustomerHome key={accountId} user={user} />;
}

function CustomerHome({ user }) {
  const exploreRef = useRef(null);
  const [activeSection, setActiveSection] = useState("browse");
  const [expandedSalonId, setExpandedSalonId] = useState(null);
  const [services, setServices] = useState([]);
  const [teamCatalogue, setTeamCatalogue] = useState(null);
  const [servicesByMember, setServicesByMember] = useState(() => new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [categories, setCategories] = useState([]);
  const [bookingServices, setBookingServices] = useState([]);
  const [bookingServicesLoading, setBookingServicesLoading] = useState(false);
  const [bookingServicesError, setBookingServicesError] = useState("");
  const [bookingForm, setBookingForm] = useState({ staffId: "", service: "", appointmentDate: "", startTime: "", notes: "" });
  const [staffByService, setStaffByService] = useState({});
  const [staffRetry, setStaffRetry] = useState(0);
  const [replyMessage, setReplyMessage] = useState("");
  const [staffOptions, setStaffOptions] = useState([]);
  const [staffHint, setStaffHint] = useState("");
  const [conflict, setConflict] = useState(null);
  const timeInput = useRef(null);

  useEffect(() => {
    if (!bookingForm.service || bookingServicesLoading) return;
    const listed = staffByService[bookingForm.service];
    const showNames = names => {
      if (!Array.isArray(names)) throw new Error("Invalid staff list");
      setStaffOptions(names);
      setStaffHint(names.length ? "" : "The salon will choose someone for you.");
    };
    const controller = new AbortController();
    const { signal } = controller;
    if (Array.isArray(listed)) {
      queueMicrotask(() => { if (!signal.aborted) showNames(listed); });
      return () => controller.abort();
    }
    queueMicrotask(() => { if (!signal.aborted) setStaffHint("Loading staff…"); });
    api.get(`/appointments/services/${bookingForm.service}/staff`, { signal }).then(({ data }) => {
      if (signal.aborted) return;
      showNames(data.staff);
    }).catch(() => {
      if (!signal.aborted) setStaffHint("Names are unavailable. You can still send your request.");
    });
    return () => controller.abort();
  }, [bookingForm.service, bookingServicesLoading, staffByService, staffRetry]);

  function updateBooking(changes) {
    if (changes.service !== undefined && changes.service !== bookingForm.service) {
      setStaffOptions([]);
      setStaffHint("");
      changes = { staffId: "", ...changes };
    }
    setBookingForm(current => ({ ...current, ...changes }));
    setConflict(null);
    setBookingError("");
    setBookingFeedback("");
  }

  const [bookingSaving, setBookingSaving] = useState(false);
  const [bookingFeedback, setBookingFeedback] = useState("");
  const [bookingError, setBookingError] = useState("");
  const [appointments, setAppointments] = useState([]);
  const [appointmentsLoading, setAppointmentsLoading] = useState(true);
  const [appointmentsError, setAppointmentsError] = useState("");
  const [bookingFilter, setBookingFilter] = useState("all");
  const [notifications, setNotifications] = useState([]);
  const [notificationsUnreadCount, setNotificationsUnreadCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(true);
  const [notificationsError, setNotificationsError] = useState("");
  const catalogueFilters = useRef({ search: "", category: "" });
  const latestRequestId = useRef(0);
  const activeRequest = useRef(null);
  const previousFilters = useRef({ search: "", category: "" });
  const customerName = user.name?.trim() ? titleCaseCustomerName(user.name) : "";

  const loadBookingServices = useCallback(async (preference) => {
    setBookingServicesLoading(true);
    setBookingServicesError("");
    try {
      const response = await api.get("/services/catalogue", { params: { includeStaff: true } });
      setStaffByService(response.data?.staffByService || {});
      const available = Array.isArray(response.data?.services) ? response.data.services : [];
      setBookingServices(available);
      if (preference) {
        const choice = teamBookingChoice(preference.salon, preference.staffId, available, response.data?.staffByService);
        setBookingForm(current => ({ ...current, ...choice }));
        if (!choice.staffId) setBookingError(choice.service
          ? "We couldn’t match this person to a service. You can choose another team member."
          : "This salon has no services available right now.");
      }
    } catch (requestError) {
      let message = "Unable to load services for booking. Please try again.";
      if (requestError.response?.status === 401) message = "Your session has expired. Please log in again.";
      else if (requestError.response?.status >= 500) message = "The server could not load services for booking.";
      else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
      setBookingServicesError(message);
    } finally { setBookingServicesLoading(false); }
  }, []);

  const loadAppointments = useCallback(async (quiet = false, signal) => {
    if (!quiet) setAppointmentsLoading(true);
    setAppointmentsError("");
    try {
      const response = await api.get("/appointments/my-appointments", { signal });
      if (signal?.aborted) return;
      setAppointments(Array.isArray(response.data?.appointments) ? response.data.appointments : []);
    } catch (requestError) {
      if (signal?.aborted) return;
      let message = "Unable to load your bookings. Please try again.";
      if (requestError.response?.status === 401) message = "Your session has expired. Please log in again.";
      else if (requestError.response?.status === 403) message = "Your customer account cannot view bookings.";
      else if (requestError.response?.status >= 500) message = "The server could not load your bookings.";
      else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
      setAppointmentsError(message);
    } finally { if (!signal?.aborted) setAppointmentsLoading(false); }
  }, []);

  const loadNotifications = useCallback(async (signal) => {
    setNotificationsLoading(true);
    setNotificationsError("");
    try {
      const response = await api.get("/appointments/my-notifications", { signal });
      if (signal?.aborted) return;
      setNotifications(Array.isArray(response.data?.notifications) ? response.data.notifications : []);
      setNotificationsUnreadCount(Number.isInteger(response.data?.unreadCount) ? response.data.unreadCount : 0);
    } catch (requestError) {
      if (signal?.aborted) return;
      const status = requestError.response?.status;
      setNotificationsError(status === 401 ? "Your session has expired. Please log in again."
        : !requestError.response ? "Could not reach the server. Check your connection and retry."
          : "Unable to load your notifications. Please try again.");
    } finally { if (!signal?.aborted) setNotificationsLoading(false); }
  }, []);

  const markNotificationRead = async (notification) => {
    try {
      const response = await api.patch(`/appointments/my-notifications/${notification._id}/read`);
      const updated = response.data?.notification;
      if (!updated) return;
      setNotifications((current) => current.map((item) => item._id === updated._id ? updated : item));
      setNotificationsUnreadCount((count) => Math.max(0, count - (notification.readAt ? 0 : 1)));
    } catch {
      setNotificationsError("This notification could not be marked as read. Please retry.");
    }
  };

  const handleRealtimeUpdate = useCallback((event) => {
    if (event?.payload?.change !== "rescheduled") return;
    void Promise.all([loadAppointments(true), loadNotifications()]);
  }, [loadAppointments, loadNotifications]);
  useRealtimeEvents(handleRealtimeUpdate, true);

  const handleSectionChange = (section) => {
    setActiveSection(section);
    if (section === "book") void loadBookingServices();
    if (section === "bookings") void loadAppointments();
    if (section === "notifications") void loadNotifications();
  };

  const bookTeamMember = (salon, staffId) => {
    updateBooking({ service: "", staffId: "" });
    setActiveSection("book");
    void loadBookingServices({ salon, staffId });
  };

  const handleBookService = (service) => {
    updateBooking({ service: service._id });
    setBookingError("");
    handleSectionChange("book");
  };

  const handleBookingSubmit = async (event) => {
    event.preventDefault();
    const selectedService = bookingServices.find((service) => service._id === bookingForm.service);
    if (!selectedService?.salon?._id) {
      setBookingError("Choose an available service before booking.");
      return;
    }

    if (bookingTimeError(bookingForm, selectedService.duration)) {
      setBookingForm(current => ({ ...current }));
      return;
    }
    setConflict(null);
    setBookingSaving(true);
    setBookingError("");
    setBookingFeedback("");
    try {
      await api.post("/appointments", {
        salon: selectedService.salon._id,
        service: selectedService._id,
        ...(bookingForm.staffId && { staffId: bookingForm.staffId }),
        appointmentDate: bookingForm.appointmentDate,
        startTime: bookingForm.startTime,
        notes: bookingForm.notes,
      });
      setBookingFeedback("Your request is sent! The salon will confirm it soon.");
      setStaffOptions([]);
      setStaffHint("");
      setBookingForm({ staffId: "", service: "", appointmentDate: "", startTime: "", notes: "" });
      void loadAppointments();
    } catch (requestError) {
      const status = requestError.response?.status;
      const busy = staffConflict(requestError.response);
      if (busy) {
        setConflict(busy);
        setStaffOptions(current => [...current, ...busy.alternatives.filter(option => !current.some(person => person._id === option._id))]);
        return;
      }
      let message = requestError.response?.data?.message || "Unable to book this appointment. Please try again.";
      if (status === 401) message = "Your session has expired. Please log in again.";
      else if (status === 404 && !requestError.response.data?.message) message = "That service is no longer available. Choose another service.";
      else if (status >= 500) message = "The server could not complete the booking. Please try again.";
      else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
      setBookingError(message);
    } finally { setBookingSaving(false); }
  };

  const loadCatalogue = useCallback(async (isActive = () => true, { showLoading = true } = {}) => {
    const requestId = latestRequestId.current + 1;
    latestRequestId.current = requestId;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const filters = catalogueFilters.current;
    const params = { includeStaff: true };
    if (filters.search.trim()) params.q = filters.search.trim();
    if (filters.category) params.category = filters.category;
    if (showLoading) { setLoading(true); setError(""); }
    try {
      const response = await api.get("/services/catalogue", { params, signal: controller.signal });
      if (isActive() && requestId === latestRequestId.current) {
        const catalogue = Array.isArray(response.data?.services) ? response.data.services : [];
        // A service search should never narrow the shared salon directory.
        if (!params.q && !params.category) {
          setTeamCatalogue(catalogue);
          const assignments = new Map();
          for (const service of catalogue) {
            if (!service.name?.trim()) continue;
            for (const member of response.data?.staffByService?.[service._id] ?? []) {
              const names = assignments.get(member._id) ?? [];
              if (!names.includes(service.name)) names.push(service.name);
              assignments.set(member._id, names);
            }
          }
          setServicesByMember(assignments);
        }
        setServices(catalogue);
        const labels = response.data?.categories ?? catalogue.map(service => service.category);
        setCategories([...new Set(labels.filter(Boolean))]);
        setError("");
      }
    } catch (requestError) {
      if (controller.signal.aborted || requestId !== latestRequestId.current) return;
      const status = requestError.response?.status;
      let message = "Unable to load services. Please try again.";
      if (status === 401) message = "Your session has expired. Please log in again.";
      else if (status === 403) message = "The service catalogue is available to customer accounts.";
      else if (status >= 500) message = "The server could not load services. Please try again.";
      else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
      if (isActive()) setError(message);
    } finally {
      if (requestId === latestRequestId.current) activeRequest.current = null;
      if (isActive() && requestId === latestRequestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    catalogueFilters.current = { search, category: categoryFilter };
    if (previousFilters.current.search === search && previousFilters.current.category === categoryFilter) return undefined;
    previousFilters.current = { search, category: categoryFilter };
    const debounce = window.setTimeout(() => loadCatalogue(() => true, { showLoading: true }), 300);
    return () => window.clearTimeout(debounce);
  }, [search, categoryFilter, loadCatalogue]);

  useEffect(() => {
    let active = true;
    const refreshCatalogue = (showLoading = false) => {
      if (!showLoading && document.visibilityState === "hidden") return;
      loadCatalogue(() => active, { showLoading });
    };
    refreshCatalogue(true);
    const refreshInterval = window.setInterval(() => refreshCatalogue(), 30000);
    const handleVisibilityChange = () => { if (document.visibilityState === "visible") refreshCatalogue(); };
    const handleWindowFocus = () => refreshCatalogue();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleWindowFocus);
    return () => {
      active = false;
      activeRequest.current?.abort();
      window.clearInterval(refreshInterval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, [loadCatalogue]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    queueMicrotask(() => {
      if (signal.aborted) return;
      void loadAppointments(false, signal);
      void loadNotifications(signal);
    });
    const refresh = () => { if (!document.hidden) void loadAppointments(true, signal); };
    const timer = window.setInterval(refresh, 20000);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [loadAppointments, loadNotifications]);

  const upcoming = useMemo(() => upcomingAppointments(appointments), [appointments]);
  const nextVisit = upcoming[0];
  const visibleAppointments = useMemo(() => filterCustomerAppointments(appointments, bookingFilter), [appointments, bookingFilter]);
  const selectedBookingService = bookingServices.find((service) => service._id === bookingForm.service);
  const salons = useMemo(() => catalogueSalons(teamCatalogue ?? []), [teamCatalogue]);
  const selectedSalonId = selectedBookingService?.salon?._id;
  const extraService = selectedSalonId && !salons.some(salon => salon.id === selectedSalonId)
    ? selectedBookingService : null;
  const teams = useSalonTeams(salons, extraService);
  const availableSalons = salons.filter(salon => {
    const team = teams[salon.id];
    const count = team?.activeCount ?? team?.activeStaff?.length;
    return Number.isSafeInteger(count) && count > 0;
  });
  const teamsPending = salons.length > 0 && salons.some(salon => teams[salon.id] === undefined);
  const directoryPending = teamCatalogue === null || teamsPending;
  const timeError = bookingTimeError(bookingForm, selectedBookingService?.duration);
  const preferred = staffOptions.find(person => person._id === bookingForm.staffId);

  return <main className="flex min-h-screen flex-col overflow-hidden bg-[#09000f] text-white">
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-0 overflow-hidden"><div className="absolute -left-40 top-24 h-[28rem] w-[28rem] rounded-full bg-fuchsia-950/20 blur-[110px]" /><div className="absolute -right-48 top-[34rem] h-[30rem] w-[30rem] rounded-full bg-violet-950/20 blur-[130px]" /></div>
    <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#09000f]/95 shadow-[0_8px_30px_rgba(0,0,0,0.14)] backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3 sm:gap-5 sm:px-7">
        <a href="/customer/dashboard" aria-label="SalonSathi customer dashboard" className="flex shrink-0 items-center gap-2.5 focus-visible:rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300/70">
          <BrandLogo className="h-12 w-auto max-w-[170px] object-contain" />
        </a>

        <nav aria-label="Customer dashboard sections" className="relative order-last min-w-0 basis-full rounded-2xl border border-white/[0.06] bg-[#130b1a] p-1 sm:rounded-full lg:order-none lg:flex-1 lg:basis-auto">
          <div className="grid min-w-0 grid-cols-2 gap-1 sm:grid-cols-4">
            {dashboardSections.map(({ id, title }) => <button key={id} type="button" aria-current={activeSection === id ? "page" : undefined} onClick={() => handleSectionChange(id)} className={`relative z-10 flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-full px-2 py-2 text-xs font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-200/70 sm:px-3 sm:text-sm ${activeSection === id ? "border border-fuchsia-300/15 bg-gradient-to-r from-violet-500/20 to-fuchsia-500/15 text-violet-100 shadow-[0_4px_16px_rgba(139,92,246,0.1)]" : "text-slate-400 hover:text-slate-100"}`}>
              <span className="whitespace-nowrap">{title}</span>{id === "notifications" && notificationsUnreadCount > 0 && <span className="min-w-5 rounded-full border border-fuchsia-300/20 bg-fuchsia-300/10 px-1.5 py-0.5 text-[10px] font-bold leading-none text-fuchsia-100">{notificationsUnreadCount}</span>}
            </button>)}
          </div>
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-fuchsia-300/15 bg-gradient-to-br from-violet-400/20 to-fuchsia-400/10 text-xs font-semibold tracking-wide text-fuchsia-100">{customerName && customerInitials(customerName)}</span>
          <span className="hidden max-w-32 truncate text-sm font-medium text-slate-100 md:block">{customerName}</span>
          <SessionSignOut />
        </div>
      </div>
    </header>

    <div className="relative z-10 mx-auto w-full max-w-6xl flex-1 px-4 pt-6 pb-12 sm:px-7 sm:pt-9 sm:pb-16">
      {activeSection === "browse" && <section className="grid items-stretch gap-5 lg:grid-cols-[1.12fr_1fr]" aria-label="Welcome and next appointment">
        <div className="min-w-0 rounded-3xl border border-fuchsia-300/15 bg-[#170c23] bg-[radial-gradient(ellipse_at_top_right,rgba(192,90,255,0.16),transparent_65%)] p-5 sm:p-8">
          <div className="flex h-full flex-col items-start">
            <span className="inline-flex items-center gap-2 rounded-full border border-fuchsia-300/15 bg-fuchsia-300/[0.06] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-fuchsia-100"><span className="h-1.5 w-1.5 rounded-full bg-fuchsia-300 shadow-[0_0_10px_rgba(253,164,175,0.65)]" /> Your personal salon space</span>
            <h1 className="mt-5 text-2xl font-semibold tracking-tight text-[#fffafc] [overflow-wrap:anywhere] sm:text-[32px]">Welcome back{customerName && `, ${customerName}`}</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-slate-300 sm:text-[15px]">Ready for your next fresh look? Manage your visits and discover thoughtful services in one place.</p>
            <div className="mt-auto grid w-full gap-2.5 pt-7 sm:grid-cols-3">
              <DashboardStat label="Upcoming visits" loading={appointmentsLoading} value={appointmentsError ? "—" : upcoming.length}
                onClick={() => handleSectionChange("bookings")} />
              <DashboardStat label="Services available" loading={loading} value={teamCatalogue?.length ?? "—"}
                onClick={() => exploreRef.current?.scrollIntoView({ block: "start" })} />
              <DashboardStat label="Unread updates" loading={notificationsLoading} value={notificationsError ? "—" : notificationsUnreadCount}
                onClick={() => handleSectionChange("notifications")} />
            </div>
          </div>
        </div>

        <aside className="flex min-w-0 flex-col gap-6 rounded-3xl border border-white/10 bg-[#1b0d25] bg-[radial-gradient(ellipse_at_top_right,rgba(244,114,182,0.16),transparent_70%)] p-5 [overflow-wrap:anywhere] sm:p-8">
          <div className="flex items-start justify-between gap-4"><div><p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-pink-300">Your next visit</p>{appointmentsLoading ? <><LoadingSkeleton className="mt-3 h-5 w-48" /><LoadingSkeleton className="mt-2 h-4 w-32" /></> : nextVisit ? <><h2 className="mt-2 text-lg font-semibold text-white">{nextVisit.service?.name || "Salon appointment"}</h2><p className="mt-1 text-sm text-slate-300">{nextVisit.salon?.salonName || "Salon"}</p></> : <><h2 className="mt-4 text-2xl font-semibold tracking-tight text-white">A little time for you?</h2><p className="mt-3 max-w-sm text-sm leading-6 text-slate-300 sm:text-[15px]">Choose a service, pick a team member and request a time that works for you.</p></>}</div><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-fuchsia-300/15 bg-fuchsia-300/[0.06] text-fuchsia-100"><Icon name="calendar" /></span></div>
          {!appointmentsLoading && nextVisit ? <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4"><div><p className="text-sm font-medium text-white">{nextVisit.appointmentDate ? new Date(nextVisit.appointmentDate).toLocaleDateString(undefined, { dateStyle: "medium" }) : "Date unavailable"}{nextVisit.startTime ? ` · ${formatAppointmentTime(nextVisit.startTime)}` : ""}</p><span className={`mt-2 inline-flex rounded-full border px-2.5 py-1 text-[10px] font-semibold ${appointmentStatus(nextVisit.status, formatAppointmentTime(nextVisit.startTime)).style}`}>{appointmentStatus(nextVisit.status, formatAppointmentTime(nextVisit.startTime)).label}</span></div></div> : null}
          {!appointmentsLoading && (
            <div className="mt-auto flex flex-col items-center gap-3">
              <button type="button" onClick={() => handleSectionChange("book")}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-linear-to-r from-pink-600 to-purple-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-fuchsia-900/20 transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pink-300">
                Book your next visit <Icon name="arrow" className="size-4" />
              </button>
              <button type="button" onClick={() => handleSectionChange("bookings")}
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-pink-200 transition hover:text-white focus-visible:outline-2 focus-visible:outline-pink-300">
                View my bookings
              </button>
            </div>
          )}
        </aside>
      </section>}

      {activeSection === "browse" && (
        <section className="mt-10 sm:mt-12" aria-labelledby="salon-team-title">
          <h2 id="salon-team-title" className="text-2xl font-semibold tracking-tight">Salon team</h2>
          {availableSalons.length > 0 && <p className="mt-1.5 text-sm text-slate-300">Choose a salon to explore its available team.</p>}
          <div className="mt-5">
            {availableSalons.length === 0 ? (
              <div role="status" className="rounded-3xl border border-white/[0.08] bg-linear-to-br from-[#21102f] via-[#170c23] to-[#11081b] p-6 text-sm text-slate-300">
                {directoryPending ? "Finding salons with available team members…" : error ? "Team details are unavailable." : "No salon teams available yet."}
              </div>
            ) : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {availableSalons.map(salon => {
                const team = teams[salon.id];
                const count = team?.activeCount ?? team?.activeStaff?.length ?? 0;
                const expanded = expandedSalonId === salon.id;
                return <button key={salon.id} type="button" aria-expanded={expanded}
                  aria-controls={`salon-team-${salon.id}`} onClick={() => setExpandedSalonId(expanded ? null : salon.id)}
                  className={`group min-w-0 rounded-2xl border p-4 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pink-300 ${expanded ? "border-fuchsia-300/35 bg-fuchsia-300/[0.08]" : "border-white/[0.08] bg-[#160d20]/90 hover:border-fuchsia-300/25 hover:bg-white/[0.04]"}`}>
                  <span className="flex items-start justify-between gap-3"><span className="min-w-0"><span className="block truncate font-semibold text-white">{titleCaseCustomerName(salon.name)}</span><span className="mt-1 block truncate text-sm text-slate-400">{salon.city || "SalonSathi salon"}</span></span><span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl border border-fuchsia-300/15 bg-fuchsia-300/[0.06] text-fuchsia-100">✦</span></span>
                  <span className="mt-4 flex flex-wrap gap-2"><span className="rounded-full border border-emerald-300/15 bg-emerald-300/[0.06] px-2.5 py-1 text-xs font-medium text-emerald-100">{count} {count === 1 ? "team member" : "team members"}</span><span className="rounded-full border border-white/10 bg-white/[0.035] px-2.5 py-1 text-xs font-medium text-slate-300">{salon.serviceIds.length} {salon.serviceIds.length === 1 ? "service" : "services"}</span></span>
                  <span className="mt-3 block text-xs font-semibold text-pink-200">{expanded ? "Hide team" : "View team"}</span>
                </button>;
              })}
              {expandedSalonId && availableSalons.some(salon => salon.id === expandedSalonId) && (() => {
                const salon = availableSalons.find(item => item.id === expandedSalonId);
                return <div id={`salon-team-${salon.id}`} className="sm:col-span-2 xl:col-span-3"><SalonTeamCard salon={salon} team={teams[salon.id]} servicesByMember={servicesByMember}
                  disabled={bookingSaving || bookingServicesLoading} onSelect={id => bookTeamMember(salon, id)} /></div>;
              })()}
            </div>}
          </div>
        </section>
      )}

      {activeSection === "browse" && <section ref={exploreRef} className="mt-10 scroll-mt-24 sm:mt-12" aria-labelledby="explore-services-title">
        <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div><p className="text-[10px] font-semibold uppercase tracking-[0.17em] text-pink-300">Find your moment</p><h2 id="explore-services-title" className="mt-1 text-2xl font-semibold tracking-tight">Explore services</h2><p className="mt-1.5 text-sm text-slate-300">{loading ? "Discovering available services…" : `${services.length} ${services.length === 1 ? "service" : "services"} from SalonSathi salons.`}</p></div>
          <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_190px] lg:w-[540px]">
            <label className="relative block"><span className="sr-only">Search services</span><Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-300" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search services..." aria-label="Search services by name, category, or description" className="w-full rounded-xl border border-white/10 bg-[#130b1a] py-3 pl-10 pr-10 text-sm text-white outline-none transition placeholder:text-slate-400 focus-visible:border-pink-400/40 focus-visible:ring-2 focus-visible:ring-pink-400/20" />{search && <button type="button" onClick={() => setSearch("")} aria-label="Clear service search" className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md bg-[#130b1a] p-1 text-slate-300 transition hover:bg-fuchsia-400/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300">×</button>}</label>
            <label className="relative block"><span className="sr-only">Filter services by category</span><CustomSelect value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="Filter services by category" className="w-full appearance-none rounded-xl border border-white/10 bg-[#130b1a] px-3.5 py-3 pr-10 text-sm text-white outline-none transition focus-visible:border-pink-400/40 focus-visible:ring-2 focus-visible:ring-pink-400/20"><option value="">All categories</option>{categories.map((category) => <option key={category} value={category}>{category}</option>)}</CustomSelect><span aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-slate-300">⌄</span></label>
          </div>
        </div>
        <div role="group" aria-label="Service categories" className="mb-6 flex flex-wrap gap-2">
          {["", ...categories].map(category => (
            <button key={category} type="button" aria-pressed={categoryFilter === category}
              onClick={() => setCategoryFilter(category)}
              className={`max-w-full rounded-full border px-4 py-2 text-sm font-medium [overflow-wrap:anywhere] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pink-300 ${categoryFilter === category
                ? "border-pink-300/30 bg-pink-400/15 text-pink-100"
                : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-fuchsia-300/30 hover:text-white"}`}>
              {category || "All"}
            </button>
          ))}
        </div>
        {error && <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pink-400/15 bg-pink-400/[0.05] p-4"><p role="alert" className="text-sm text-fuchsia-100">{error}</p><button type="button" onClick={() => void loadCatalogue()} disabled={loading} className="rounded-lg border border-fuchsia-300/20 bg-[#130b1a] px-3 py-2 text-xs font-semibold text-fuchsia-100 transition hover:bg-fuchsia-300/[0.06] disabled:opacity-50">{loading ? "Loading…" : "Retry"}</button></div>}
        {loading ? <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <ServiceSkeleton key={index} />)}</div>
          : services.length === 0 ? <div className="rounded-2xl border border-dashed border-white/10 bg-[#13091d] px-6 py-14 text-center"><span aria-hidden="true" className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-fuchsia-300/15 bg-fuchsia-300/[0.05] text-2xl text-fuchsia-100/80">✦</span><h3 className="mt-4 font-semibold text-white">{error ? "Services are taking a moment" : "No services found"}</h3><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-300">{error ? "Please retry shortly. Your salon options will appear here when the catalogue is available." : search || categoryFilter ? "Try another search or category. We’ll show the services currently available." : "There are no services available right now. Please check back soon."}</p>
              {!error && <button type="button" onClick={() => {
                if (!search && !categoryFilter) void loadCatalogue();
                setSearch("");
                setCategoryFilter("");
              }} className="mt-5 rounded-xl border border-fuchsia-300/20 px-4 py-2 text-sm font-medium text-pink-200 hover:bg-fuchsia-300/10 focus-visible:outline-2 focus-visible:outline-pink-300">
                {search || categoryFilter ? "Reset filters" : "Refresh services"}
              </button>}
            </div>
            : <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">{services.map((service) => <ServiceCard key={service._id} service={service} onBook={handleBookService} />)}</div>}
      </section>}

      {activeSection === "book" && <section className="mt-9" aria-labelledby="appointment-booking-title">
        <div className="mb-5"><p className="text-[10px] font-semibold uppercase tracking-[0.17em] text-pink-300">Make it yours</p><h2 id="appointment-booking-title" className="mt-1 text-2xl font-semibold tracking-tight">Request a visit</h2><p className="mt-1.5 text-sm text-slate-300">Send a request anytime. The salon will confirm or suggest a new time.</p></div>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)]">
          <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#1a0d25] to-[#100718] p-5 sm:p-7">
            {bookingFeedback && <p role="status" className="mb-5 rounded-xl border border-emerald-300/15 bg-emerald-300/[0.05] p-4 text-sm text-emerald-100">{bookingFeedback}</p>}
            {bookingServicesError && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-pink-400/15 bg-pink-400/[0.05] p-4"><p role="alert" className="text-sm text-fuchsia-100">{bookingServicesError}</p><button type="button" onClick={() => void loadBookingServices()} disabled={bookingServicesLoading} className="rounded-lg border border-fuchsia-300/20 px-3 py-2 text-xs font-semibold text-fuchsia-100">Retry</button></div>}
            <form onSubmit={handleBookingSubmit}>
              <fieldset disabled={bookingSaving} className="space-y-5">
              <label className="block text-sm font-medium text-slate-100">Service and salon<CustomSelect required value={bookingForm.service} onChange={(event) => updateBooking({ service: event.target.value })} disabled={bookingServicesLoading || bookingServices.length === 0} className="mt-2 w-full rounded-xl border border-white/10 bg-[#150b1e] px-4 py-3 text-sm text-white outline-none focus-visible:border-pink-400/40 focus-visible:ring-2 focus-visible:ring-pink-400/20 disabled:opacity-60"><option value="">{bookingServicesLoading ? "Loading services…" : bookingServices.length ? "Select a service" : "No services currently available"}</option>{bookingServices.map((service) => <option key={service._id} value={service._id}>{service.name} · {service.salon?.salonName || "Salon"} · NPR {service.price?.toLocaleString("en-IN")}</option>)}</CustomSelect></label>
              <label className="block text-sm font-medium text-slate-100">Preferred staff
                <CustomSelect value={bookingForm.staffId} disabled={!staffOptions.length} onChange={event => updateBooking({ staffId: event.target.value })}
                  className="mt-2 w-full rounded-xl border border-white/10 bg-[#150b1e] px-4 py-3 text-sm text-white outline-none focus-visible:border-pink-400/40 focus-visible:ring-2 focus-visible:ring-pink-400/20 disabled:opacity-60">
                  <option value="">Any available staff</option>
                  {staffOptions.map(person => <option key={person._id} value={person._id}>{person.name}</option>)}
                </CustomSelect>
                {staffHint && <span role="status" className="mt-2 block text-xs font-normal leading-5 text-slate-400">{staffHint}</span>}
              </label>
              {staffHint.startsWith("Names") && <button type="button" className="text-sm text-pink-200" onClick={() => setStaffRetry(value => value + 1)}>Try loading names again</button>}
              <div className="grid gap-4 sm:grid-cols-2"><label className="block text-sm font-medium text-slate-100">Appointment date<CustomDatePicker  min={bookingToday()} required value={bookingForm.appointmentDate} onChange={(event) => updateBooking({ appointmentDate: event.target.value })} className="mt-2 w-full rounded-xl border border-white/10 bg-[#150b1e] px-4 py-3 text-sm text-white outline-none [color-scheme:dark] focus-visible:border-pink-400/40 focus-visible:ring-2 focus-visible:ring-pink-400/20" /></label><label className="block text-sm font-medium text-slate-100">Start time<input type="time" ref={timeInput} aria-label="Start time" aria-describedby="visit-hours" required value={bookingForm.startTime} onChange={(event) => updateBooking({ startTime: event.target.value })} className="mt-2 w-full rounded-xl border border-white/10 bg-[#150b1e] px-4 py-3 text-sm text-white outline-none [color-scheme:dark] focus-visible:border-pink-400/40 focus-visible:ring-2 focus-visible:ring-pink-400/20" /><span id="visit-hours" className="mt-2 block text-xs font-normal leading-5 text-slate-400">Open 9:00 AM – 5:00 PM · Break 1:00 PM – 2:00 PM</span></label></div>
              <QuickTimes date={bookingForm.appointmentDate} duration={selectedBookingService?.duration} value={bookingForm.startTime} onChange={startTime => updateBooking({ startTime })} />
              {timeError && <p role="alert" className="rounded-xl border border-pink-400/25 bg-pink-400/[0.08] p-3 text-sm text-pink-100">{timeError}</p>}
              <label className="block text-sm font-medium text-slate-100">Notes <span className="font-normal text-slate-400">(optional)</span><textarea maxLength={500} rows={4} value={bookingForm.notes} onChange={(event) => setBookingForm((current) => ({ ...current, notes: event.target.value }))} placeholder="Anything the salon should know before your visit?" className="mt-2 w-full resize-y rounded-xl border border-white/10 bg-[#150b1e] px-4 py-3 text-sm text-white outline-none placeholder:text-slate-500 focus-visible:border-pink-400/40 focus-visible:ring-2 focus-visible:ring-pink-400/20" /></label>
              {conflict && <div className="rounded-xl border border-pink-400/15 bg-pink-400/[0.05] p-4">
                <p role="alert" className="text-sm leading-6 text-fuchsia-100">{conflict.message}</p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button type="button" className="rounded-lg border border-fuchsia-300/20 px-3 py-2 text-xs font-semibold text-fuchsia-100" onClick={() => updateBooking({ staffId: "" })}>Any available staff</button>
                  {conflict.alternatives.map(person => <button key={person._id} type="button" onClick={() => updateBooking({ staffId: person._id })}
                    className="rounded-lg border border-fuchsia-300/20 px-3 py-2 text-xs font-semibold text-fuchsia-100">Book with {person.name} instead</button>)}
                  <button type="button" className="px-3 py-2 text-xs font-semibold text-slate-300" onClick={() => timeInput.current?.focus()}>Change time</button>
                </div>
              </div>}
              {bookingError && <p role="alert" className="rounded-xl border border-pink-400/25 bg-pink-400/[0.08] p-3 text-sm text-pink-100">{bookingError}</p>}
              <button type="submit" disabled={Boolean(timeError) || bookingSaving || bookingServicesLoading || bookingServices.length === 0} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-5 py-3.5 text-sm font-semibold text-white shadow-[0_10px_28px_rgba(217,70,133,0.14)] transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#17111c] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto">{bookingSaving ? "Sending…" : "Send request"}<Icon name="arrow" className="h-4 w-4" /></button>
              </fieldset>
            </form>
          </div>

          <aside className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#1a0d25] to-[#100718] p-5 sm:p-6 lg:sticky lg:top-28"><div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl border border-fuchsia-300/15 bg-fuchsia-300/[0.06] text-fuchsia-100"><Icon name="calendar" /></span><div><h3 className="font-semibold text-white">Your visit summary</h3><p className="mt-0.5 text-xs text-slate-300">Review your choices before booking.</p></div></div><div className="mt-5 space-y-4 border-t border-white/10 pt-5">{[["Service", selectedBookingService?.name || (bookingServicesLoading ? "Loading…" : "Choose a service")], ["Salon", selectedBookingService?.salon?.salonName || "Selected with service"], ["Staff", preferred?.name || "Any available staff"], ["Date", bookingForm.appointmentDate ? new Date(`${bookingForm.appointmentDate}T12:00:00`).toLocaleDateString(undefined, { dateStyle: "medium" }) : "Choose a date"], ["Time", formatAppointmentTime(bookingForm.startTime) || "Choose a time"]].map(([label, value]) => <div key={label} className="flex items-start justify-between gap-4"><span className="text-xs font-medium text-slate-400">{label}</span><span className="max-w-[65%] text-right text-sm font-medium text-slate-100">{value}</span></div>)}</div>
            {selectedBookingService?._id && <SalonTeam
              team={teams[selectedSalonId]} staffOptions={staffOptions}
              selectedId={bookingForm.staffId} disabled={bookingSaving || bookingServicesLoading}
              onSelect={staffId => updateBooking({ staffId })}
            />}
            <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-4"><span className="text-sm text-slate-300">Service price</span><span className="text-base font-semibold text-white">{typeof selectedBookingService?.price === "number" ? `NPR ${selectedBookingService.price.toLocaleString("en-IN")}` : "—"}</span></div><p className="mt-3 text-xs leading-5 text-slate-400">The salon will confirm your appointment. You’ll see status updates in My Bookings and Notifications.</p></aside>
        </div>
      </section>}

      {activeSection !== "bookings" && appointments.some(item => item.status === "pending" && item.suggestion) &&
        <button className="mt-5 rounded-xl border border-pink-400/15 bg-pink-400/[0.05] p-4 text-sm text-fuchsia-100" type="button"
          onClick={() => { setBookingFilter("all"); handleSectionChange("bookings"); }}>The salon suggested a new time. View and reply →</button>}
      {activeSection === "bookings" && <section className="mt-9" aria-labelledby="my-bookings-title">
        <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-[10px] font-semibold uppercase tracking-[0.17em] text-pink-300">Your visits</p><h2 id="my-bookings-title" className="mt-1 text-2xl font-semibold tracking-tight">My bookings</h2><p className="mt-1.5 text-sm text-slate-300">A calm overview of what’s coming and what you’ve enjoyed.</p></div><button type="button" onClick={() => void loadAppointments()} disabled={appointmentsLoading} className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#130b1a] px-4 py-2.5 text-sm font-medium text-slate-100 transition hover:border-fuchsia-300/20 hover:bg-fuchsia-300/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300/70 disabled:cursor-wait disabled:opacity-60"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" className={`h-4 w-4 ${appointmentsLoading ? "animate-spin" : ""}`}><path d="M16 8a6 6 0 0 0-10-3L4 7m0-3v3h3m-3 5a6 6 0 0 0 10 3l2-2m0 3v-3h-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>{appointmentsLoading ? "Refreshing…" : "Refresh bookings"}</button></div>
        {replyMessage && <p role="status" className="mb-4 text-sm text-emerald-100">{replyMessage}</p>}
        <div role="group" aria-label="Filter bookings" className="mb-5 inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-white/10 bg-[#130b1a] p-1">{bookingFilters.map(([key, label]) => <button key={key} type="button" aria-pressed={bookingFilter === key} onClick={() => setBookingFilter(key)} className={`whitespace-nowrap rounded-lg bg-[#130b1a] px-4 py-2 text-xs font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300/70 ${bookingFilter === key ? "bg-gradient-to-r from-violet-500/20 to-fuchsia-500/15 text-white shadow-sm" : "text-slate-300 hover:text-white"}`}>{label}</button>)}</div>
        {appointmentsError && <p role="alert" className="mb-5 rounded-xl border border-pink-400/15 bg-pink-400/[0.05] p-4 text-sm text-fuchsia-100">{appointmentsError}</p>}
        {appointmentsLoading && !appointments.length ? <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map((key) => <div key={key} className="space-y-4 rounded-2xl border border-white/10 bg-[#130b1a] p-5"><LoadingSkeleton className="h-5 w-1/2" /><LoadingSkeleton className="h-4 w-1/3" /><LoadingSkeleton className="h-14 w-full" /><LoadingSkeleton className="h-4 w-2/3" /></div>)}</div>
          : visibleAppointments.length ? <div className="grid gap-4 lg:grid-cols-2">{visibleAppointments.map((appointment) => { const status = appointmentStatus(appointment.status, formatAppointmentTime(appointment.startTime)); const latestReschedule = appointment.rescheduleHistory?.at(-1); return <article key={appointment._id} className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#1a0d25] to-[#100718] p-5 transition-all duration-200 hover:border-fuchsia-300/15 sm:p-6"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-semibold text-white">{appointment.service?.name || "Service"}</h3><p className="mt-1 text-sm text-pink-200">{appointment.service?.category || "General"}</p></div><span className={`rounded-full border px-3 py-1.5 text-[11px] font-semibold ${status.style}`}>{status.label}</span></div><p className="mt-4 text-sm font-medium text-slate-200">{appointment.salon?.salonName || "Salon"}</p><p className="mt-1.5 text-sm text-slate-300">{appointment.appointmentDate ? new Date(appointment.appointmentDate).toLocaleDateString(undefined, { dateStyle: "medium" }) : "Date unavailable"}{appointment.startTime ? ` · ${formatAppointmentTime(appointment.startTime)}` : ""}</p>{latestReschedule && <div className="mt-3 rounded-xl border border-violet-300/15 bg-violet-300/[0.06] px-3.5 py-3"><p className="text-xs font-semibold text-violet-100">Rescheduled appointment</p><p className="mt-1 text-xs leading-5 text-slate-300">Updated to {formatRescheduleDate(latestReschedule.newDate)}{latestReschedule.newStartTime ? ` · ${formatAppointmentTime(latestReschedule.newStartTime)}` : ""}</p>{latestReschedule.note && <p className="mt-1 text-xs leading-5 text-slate-300">Note: {latestReschedule.note}</p>}</div>}{appointment.status === "pending" && appointment.suggestion
              ? <div className="mt-4"><VisitTime key={appointment.suggestion.token} appointment={appointment} role="customer" onSaved={async message => {
                  setReplyMessage(message);
                  await Promise.all([loadAppointments(), loadNotifications()]);
                }} /></div>
              : <p className="mt-4 rounded-xl border border-white/10 bg-[#130b1a] px-3.5 py-3 text-sm leading-5 text-slate-200">{status.helper}</p>}<div className="mt-4 flex items-center justify-between border-t border-white/10 pt-4"><span className="text-xs text-slate-400">{typeof appointment.duration === "number" ? `${appointment.duration} min` : "Appointment total"}</span><span className="text-base font-semibold text-white">NPR {typeof appointment.price === "number" ? appointment.price.toLocaleString("en-IN") : "—"}</span></div></article>; })}</div>
            : <div className="rounded-2xl border border-dashed border-white/10 bg-[#13091d] px-6 py-14 text-center"><span aria-hidden="true" className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-fuchsia-300/15 bg-fuchsia-300/[0.05] text-fuchsia-100"><Icon name="calendar" className="h-5 w-5" /></span><h3 className="mt-4 font-semibold text-white">{appointments.length ? "No bookings in this view" : "Your next chapter starts here"}</h3><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-300">{appointments.length ? "Try another filter to see more of your appointment history." : "When you book a salon service, the details and confirmation status will be waiting here."}</p>{!appointments.length && <button type="button" onClick={() => handleSectionChange("browse")} className="mt-5 rounded-xl border border-fuchsia-300/20 bg-[#130b1a] px-4 py-2.5 text-sm font-semibold text-fuchsia-100 transition hover:bg-fuchsia-300/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300/70">Explore services</button>}</div>}
      </section>}

      {activeSection === "notifications" && <section className="mx-auto mt-9 max-w-5xl" aria-labelledby="customer-notifications-title">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4"><div><p className="text-[10px] font-semibold uppercase tracking-[0.17em] text-pink-300">A little reassurance</p><h2 id="customer-notifications-title" className="mt-1 text-2xl font-semibold tracking-tight">Notifications</h2><p className="mt-1.5 text-sm text-slate-300">Updates from the salons you visit.</p></div><button type="button" onClick={() => void loadNotifications()} disabled={notificationsLoading} className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#130b1a] px-4 py-2.5 text-sm font-medium text-slate-100 transition hover:border-fuchsia-300/20 hover:bg-fuchsia-300/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300/70 disabled:opacity-60"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" className={`h-4 w-4 ${notificationsLoading ? "animate-spin" : ""}`}><path d="M16 8a6 6 0 0 0-10-3L4 7m0-3v3h3m-3 5a6 6 0 0 0 10 3l2-2m0 3v-3h-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>{notificationsLoading ? "Refreshing…" : "Refresh updates"}</button></div>
        {notificationsError && <p role="alert" className="mb-4 rounded-xl border border-pink-400/15 bg-pink-400/[0.05] p-4 text-sm text-fuchsia-100">{notificationsError}</p>}
        {notificationsLoading && !notifications.length ? <div className="space-y-3">{[0, 1, 2].map((key) => <div key={key} className="flex gap-3 rounded-2xl border border-white/10 bg-[#130b1a] p-5"><LoadingSkeleton className="h-10 w-10 shrink-0 rounded-xl" /><div className="flex-1 space-y-2"><LoadingSkeleton className="h-4 w-1/3" /><LoadingSkeleton className="h-4 w-4/5" /><LoadingSkeleton className="h-3 w-20" /></div></div>)}</div>
          : notifications.length ? <div className="space-y-3">{notifications.map((notification) => { const category = notification.category || "appointments"; const createdAt = notification.createdAt ? new Date(notification.createdAt) : null; const fullDate = createdAt && Number.isFinite(createdAt.getTime()) ? createdAt.toLocaleString() : "Timestamp unavailable"; return <article key={notification._id} className={`group relative overflow-hidden rounded-2xl border bg-gradient-to-br from-[#1a0d25] to-[#100718] p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-fuchsia-300/20 hover:shadow-[0_14px_30px_rgba(0,0,0,0.18)] sm:p-5 ${notification.readAt ? "border-white/10" : "border-violet-300/[0.16]"}`}>{!notification.readAt && <span aria-hidden="true" className="absolute inset-y-4 left-0 w-0.5 rounded-r-full bg-gradient-to-b from-violet-300 to-fuchsia-400" />}<div className="flex items-start gap-3.5"><CategoryIcon category={category} /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="min-w-0 flex-1 text-sm font-semibold leading-6 text-white">{notification.title}</h3>{!notification.readAt && <span aria-label="Unread" className="h-2 w-2 shrink-0 rounded-full bg-violet-300 shadow-[0_0_12px_rgba(196,181,253,0.65)]" />}</div><p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-300">{notification.message}</p>{notification.type === "APPOINTMENT_RESCHEDULED" && notification.details && <div className="mt-3 rounded-xl border border-violet-300/15 bg-violet-300/[0.06] px-3.5 py-3 text-xs leading-5 text-slate-200"><p><span className="font-semibold text-violet-100">{notification.details.serviceName}</span> · {notification.details.salonName}</p><p className="mt-1">{formatRescheduleDate(notification.details.oldDate)} · {formatAppointmentTime(notification.details.oldStartTime)} <span className="px-1 text-violet-200">→</span> {formatRescheduleDate(notification.details.newDate)} · {formatAppointmentTime(notification.details.newStartTime)}</p><p className="mt-1">Staff: {notification.details.staffName}</p>{notification.details.note && <p className="mt-1">Note: {notification.details.note}</p>}</div>}<time className="mt-3 block w-fit text-xs text-slate-400" dateTime={createdAt?.toISOString()} title={fullDate}>{createdAt ? relativeNotificationTime(createdAt) : "Recently"}</time></div>{!notification.readAt && <button type="button" onClick={() => void markNotificationRead(notification)} className="shrink-0 rounded-lg border border-violet-300/15 bg-[#130b1a] px-3 py-2 text-xs font-semibold text-violet-100 transition hover:bg-violet-300/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-200/70">Mark as read</button>}</div></article>; })}</div>
            : <div className="rounded-2xl border border-dashed border-white/10 bg-[#13091d] px-6 py-14 text-center"><span aria-hidden="true" className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-fuchsia-300/10 bg-fuchsia-300/[0.05] text-fuchsia-100"><Icon name="bell" className="h-5 w-5" /></span><h3 className="mt-4 font-semibold text-white">You’re all caught up</h3><p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-slate-300">Appointment updates from your salons will appear here when there’s news.</p></div>}
      </section>}
    </div>
    <footer className="relative border-t border-white/[0.08] bg-[#100718]">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-5 px-4 py-7 sm:px-7 md:flex-row">
        <BrandLogo className="h-9 w-auto max-w-[130px] object-contain" />
        <nav aria-label="Dashboard shortcuts" className="flex flex-wrap justify-center gap-x-5 gap-y-1">
          {dashboardSections.map(({ id, title }) => (
            <button key={id} type="button" aria-current={activeSection === id ? "page" : undefined}
              onClick={() => {
                handleSectionChange(id);
                window.scrollTo({ top: 0 });
              }}
              className="rounded-md py-2 text-sm text-slate-300 transition hover:text-white focus-visible:outline-2 focus-visible:outline-pink-300 aria-[current=page]:text-pink-300">
              {title}
            </button>
          ))}
        </nav>
      </div>
    </footer>
  </main>;
}

export default CustomerDashboard;
