import AppointmentPayment from "./AppointmentPayment.jsx";
import CustomDatePicker from "./ui/CustomDatePicker.jsx";
import CustomSelect from "./ui/CustomSelect.jsx";
import { VisitTime } from "./VisitTime.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import api from "../api/axios";
import { appointmentScheduleChanged, appointmentUpdatePayload, editableAppointmentStatuses, updateAppointmentForm } from "./appointmentManagementState.js";

const blankForm = () => ({ customer: "", service: "", staff: "", appointmentDate: "", startTime: "", notes: "", status: "pending" });
const statusStyles = {
  pending: "bg-amber-500/10 text-amber-200",
  confirmed: "bg-sky-500/10 text-sky-200",
  cancelled: "bg-red-500/10 text-red-200",
  completed: "bg-emerald-500/10 text-emerald-200",
  noShow: "bg-gray-500/10 text-gray-300",
  expired: "bg-gray-500/10 text-gray-300",
};
const displayStatus = (status) => status === "noShow" ? "No show" : status;
const appointmentCustomer = (appointment) => appointment.customerContact || appointment.customer;
const errorMessage = (error, fallback) => error.response?.data?.message || (!error.response ? "Could not reach the server. Check your connection and retry." : fallback);
const nepalDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kathmandu", year: "numeric", month: "2-digit", day: "2-digit" });
const historyDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kathmandu", dateStyle: "medium", timeStyle: "short" });
const historyActor = { owner: "Salon owner", staff: "Assigned staff", customer: "Customer", public: "Online booking", system: "System" };
const appointmentDay = (date) => date ? nepalDate.format(new Date(date)) : "";

function AppointmentDropdown({ id, label, value, options, placeholder, disabled = false, required = false, onChange }) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("touchstart", closeOutside);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("touchstart", closeOutside);
    };
  }, [open]);

  const choose = (option) => {
    if (option.disabled) return;
    onChange(option.value);
    setOpen(false);
    buttonRef.current?.focus();
  };
  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      if (!open) setOpen(true);
      const start = activeIndex < 0 ? Math.max(0, options.findIndex((option) => option.value === value)) : activeIndex;
      const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
        : (start + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      setActiveIndex(next);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open && activeIndex >= 0) choose(options[activeIndex]);
      else setOpen(true);
    }
  };

  return <div ref={rootRef} className="relative mt-2">
    <button ref={buttonRef} id={id} type="button" role="combobox" aria-label={label} aria-expanded={open}
      aria-controls={`${id}-options`} aria-haspopup="listbox" aria-required={required} aria-invalid={required && !value}
      disabled={disabled} onClick={() => setOpen((current) => !current)} onKeyDown={handleKeyDown}
      className="flex w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#100718] px-4 py-3 text-left text-white disabled:opacity-60">
      <span className={`min-w-0 truncate ${selected ? "" : "text-gray-400"}`}>{selected?.label || placeholder}</span>
      <span aria-hidden="true" className="shrink-0 text-pink-300">▾</span>
    </button>
    {open && <div id={`${id}-options`} role="listbox" aria-label={label}
      className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-[#1a0d25] p-1 shadow-xl shadow-black/40">
      {options.map((option, index) => <button key={option.value} type="button" role="option"
        aria-selected={option.value === value} disabled={option.disabled} onMouseEnter={() => setActiveIndex(index)}
        onClick={() => choose(option)} className={`block w-full rounded-lg px-3 py-2 text-left text-sm ${option.value === value ? "bg-gradient-to-r from-pink-600/30 to-purple-600/30 text-white" : "text-gray-200 hover:bg-pink-500/10 hover:text-white"} ${index === activeIndex ? "ring-1 ring-pink-400/40" : ""} disabled:cursor-not-allowed disabled:opacity-50`}>
        <span className="block truncate">{option.label}</span>
      </button>)}
    </div>}
  </div>;
}

const localDateValue = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const parseDateValue = (value) => {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
};

function AppointmentDatePicker({ value, minDate, onChange }) {
  const [open, setOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const selected = parseDateValue(value) || parseDateValue(minDate) || new Date();
    return new Date(selected.getFullYear(), selected.getMonth(), 1);
  });
  const rootRef = useRef(null);
  const minimumDate = parseDateValue(minDate);
  const monthLabel = visibleMonth.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const firstDay = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1).getDay();
  const dayCount = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate();
  const todayValue = localDateValue(new Date());
  const days = [...Array(firstDay).fill(null), ...Array.from({ length: dayCount }, (_, index) => index + 1)];

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    const handleEscape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  const pick = (date) => {
    const dateValue = localDateValue(date);
    if (minimumDate && dateValue < localDateValue(minimumDate)) return;
    onChange(dateValue);
    setOpen(false);
  };
  const showToday = () => {
    const today = new Date();
    if (!minimumDate || todayValue >= localDateValue(minimumDate)) pick(today);
    else setOpen(false);
  };

  return <div ref={rootRef} className="relative mt-2">
    <button type="button" aria-label="Choose appointment date" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen((current) => !current)}
      className="flex w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#100718] px-4 py-3 text-left text-white">
      <span className={value ? "" : "text-gray-400"}>{value || "Select date"}</span>
      <span aria-hidden="true" className="text-pink-300">▦</span>
    </button>
    {open && <div role="dialog" aria-label="Choose appointment date" className="absolute left-0 right-0 sm:right-auto top-full z-30 mt-2 rounded-xl border border-white/10 bg-[#1a0d25] p-3 shadow-xl shadow-black/40 sm:w-72">
      <div className="mb-3 flex items-center justify-between gap-2">
        <button type="button" aria-label="Previous month" onClick={() => setVisibleMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="grid h-9 w-9 place-items-center rounded-lg text-pink-300 hover:bg-pink-500/10">‹</button>
        <p aria-live="polite" className="text-sm font-semibold text-white">{monthLabel}</p>
        <button type="button" aria-label="Next month" onClick={() => setVisibleMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="grid h-9 w-9 place-items-center rounded-lg text-pink-300 hover:bg-pink-500/10">›</button>
      </div>
      <div role="grid" aria-label={monthLabel} className="grid grid-cols-7 gap-1 text-center">
        {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => <span key={day} role="columnheader" className="py-1 text-xs text-gray-500">{day}</span>)}
        {days.map((day, index) => {
          if (!day) return <span key={`blank-${index}`} aria-hidden="true" />;
          const date = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), day);
          const dateValue = localDateValue(date);
          const disabled = Boolean(minimumDate && dateValue < localDateValue(minimumDate));
          const isSelected = dateValue === value;
          return <button key={dateValue} type="button" role="gridcell" aria-selected={isSelected} aria-label={date.toLocaleDateString(undefined, { dateStyle: "full" })} disabled={disabled} onClick={() => pick(date)}
            className={`aspect-square rounded-lg text-sm transition ${isSelected ? "bg-gradient-to-br from-pink-600 to-purple-600 text-white" : dateValue === todayValue ? "border border-pink-400/40 text-pink-200" : "text-gray-200 hover:bg-pink-500/15"} disabled:cursor-not-allowed disabled:text-gray-600 disabled:hover:bg-transparent`}>
            {day}
          </button>;
        })}
      </div>
      <div className="mt-3 flex justify-between border-t border-white/10 pt-3">
        <button type="button" onClick={() => { onChange(""); setOpen(false); }} className="rounded-lg px-3 py-2 text-sm text-gray-300 hover:bg-white/5">Clear</button>
        <button type="button" onClick={showToday} className="rounded-lg px-3 py-2 text-sm text-pink-300 hover:bg-pink-500/10">Today</button>
      </div>
    </div>}
  </div>;
}

export function AppointmentStatusHistory({ events = [] }) {
  return <details className="mt-3 text-sm text-gray-300">
    <summary className="cursor-pointer font-medium">Status history</summary>
    {events.length ? <ol className="mt-2 space-y-2 border-l border-white/15 pl-3">
      {events.map(({ from, to, at, actor }) => (
        <li key={to}>
          <p className="capitalize">{from ? `${displayStatus(from)} → ${displayStatus(to)}` : `Booked as ${displayStatus(to)}`}</p>
          <p className="text-xs text-gray-400">{historyActor[actor]} · <time dateTime={at}>{historyDate.format(new Date(at))} Kathmandu</time></p>
        </li>
      ))}
    </ol> : <p className="mt-2 text-gray-400">No status changes recorded.</p>}
  </details>;
}
const idOf = (value) => {
  const id = typeof value === "string" ? value : value?._id;
  return id == null ? "" : String(id);
};
const editFields = (appointment) => ({
  customer: idOf(appointmentCustomer(appointment)),
  service: idOf(appointment.service),
  staff: idOf(appointment.staff),
  appointmentDate: appointmentDay(appointment.appointmentDate),
  startTime: appointment.startTime || "",
  notes: appointment.notes || "",
  status: appointment.status || "pending",
});

function AppointmentManagement({ refreshSignal = 0 }) {
  const [appointments, setAppointments] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [services, setServices] = useState([]);
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [assignments, setAssignments] = useState({});
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState(blankForm);
  const [availableSlots, setAvailableSlots] = useState([]);
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState("");
  const [serviceDuration, setServiceDuration] = useState(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [appointmentResponse, customerResponse, serviceResponse, staffResponse] = await Promise.all([
        api.get("/appointments/salon"),
        api.get("/appointments/salon/customers"),
        api.get("/services"),
        api.get("/staff"),
      ]);
      setAppointments(Array.isArray(appointmentResponse.data?.appointments) ? appointmentResponse.data.appointments : []);
      setCustomers(Array.isArray(customerResponse.data?.customers) ? customerResponse.data.customers : []);
      setServices(serviceResponse.data?.services || []);
      setStaff(staffResponse.data?.staff || []);
    } catch (requestError) {
      setError(errorMessage(requestError, "Unable to load appointment management data."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void Promise.resolve().then(loadData); }, [loadData]);
  useEffect(() => {
    if (refreshSignal <= 0) return undefined;
    const refreshTimer = setTimeout(() => { void loadData(); }, 0);
    return () => clearTimeout(refreshTimer);
  }, [refreshSignal, loadData]);

  const selectableServices = useMemo(() => services.filter((service) =>
    (service.isArchived !== true && service.isAvailable !== false)
      || (editingId && idOf(service) === form.service)), [services, editingId, form.service]);
  const eligibleStaff = useMemo(() => staff.filter((member) => member.status === "active"
    && (member.assignedServices || []).some((service) => idOf(service) === form.service)), [staff, form.service]);
  const currentStaff = staff.find((member) => idOf(member) === form.staff);
  const editedAppointment = appointments.find((appointment) => appointment._id === editingId);
  const original = editedAppointment ? editFields(editedAppointment) : null;
  const changingSchedule = !original || appointmentScheduleChanged(original, form);

  useEffect(() => {
    if (!form.service || !form.staff || !form.appointmentDate) {
      return undefined;
    }

    const controller = new AbortController();
    Promise.resolve().then(() => {
      if (controller.signal.aborted) return null;
      setAvailabilityLoading(true);
      setAvailableSlots([]);
      setAvailabilityError("");
      setServiceDuration(null);
      return api.get("/appointments/availability", {
        params: {
          serviceId: form.service,
          staffId: form.staff,
          date: form.appointmentDate,
          ...(editingId ? { appointmentId: editingId } : {}),
        },
        signal: controller.signal,
      });
    }).then((response) => {
      if (!response || controller.signal.aborted) return;
      const slots = Array.isArray(response.data?.slots) ? response.data.slots : [];
      setAvailableSlots(slots);
      setServiceDuration(response.data?.serviceDuration ?? null);
    }).catch((requestError) => {
      if (requestError.code === "ERR_CANCELED") return;
      setAvailableSlots([]);
      setAvailabilityError(errorMessage(requestError, "Unable to load available appointment times."));
    }).finally(() => {
      if (!controller.signal.aborted) setAvailabilityLoading(false);
    });

    return () => controller.abort();
  }, [editingId, form.appointmentDate, form.service, form.staff]);

  const filteredAppointments = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return appointments.filter((appointment) => {
      const matchesStatus = statusFilter === "all" || appointment.status === statusFilter;
      const appointmentDate = appointmentDay(appointment.appointmentDate);
      const matchesDate = !dateFilter || appointmentDate === dateFilter;
      const customer = appointmentCustomer(appointment);
      const haystack = [customer?.name, customer?.email, appointment.service?.name, appointment.staff?.name]
        .filter(Boolean).join(" ").toLocaleLowerCase();
      return matchesStatus && matchesDate && haystack.includes(term);
    });
  }, [appointments, dateFilter, search, statusFilter]);

  const clearAvailability = () => {
    setAvailableSlots([]);
    setAvailabilityLoading(false);
    setAvailabilityError("");
    setServiceDuration(null);
  };
  const updateForm = (field, value) => {
    setForm((current) => updateAppointmentForm(current, field, value));
    if (["service", "staff", "appointmentDate"].includes(field)) clearAvailability();
  };
  const resetForm = () => { setEditingId(""); setForm(blankForm()); clearAvailability(); };

  const startEdit = (appointment) => {
    clearAvailability();
    setEditingId(appointment._id);
    setForm(editFields(appointment));
    setError("");
    setFeedback("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!form.customer || !form.service || !form.appointmentDate || (!editingId && !form.staff)) {
      setError("Select a customer, service, date, and staff member before saving this appointment.");
      return;
    }
    if (changingSchedule && !["pending", "confirmed"].includes(form.status)) {
      setError("Save scheduling changes before closing the appointment.");
      return;
    }
    if (changingSchedule && (!form.staff || !availableSlots.includes(form.startTime))) {
      setError("Select an available start time before saving this appointment.");
      return;
    }
    const customerField = customers.find((customer) => customer._id === form.customer)?.kind === "contact"
      ? "customerContact" : "customer";
    const payload = original
      ? appointmentUpdatePayload(original, form)
      : { [customerField]: form.customer, service: form.service, staff: form.staff, appointmentDate: form.appointmentDate, startTime: form.startTime, notes: form.notes };
    if (original && !Object.keys(payload).length) {
      setError("Change an appointment field before saving.");
      return;
    }
    setSaving(true);
    setError("");
    setFeedback("");
    try {
      const response = editingId
        ? await api.put(`/appointments/${editingId}`, payload)
        : await api.post("/appointments/salon", payload);
      setFeedback(response.data?.message || (editingId ? "Appointment updated." : "Appointment created."));
      resetForm();
      await loadData();
    } catch (requestError) {
      if (editingId && [404, 409].includes(requestError.response?.status)) {
        resetForm();
        await loadData();
      }
      setError(errorMessage(requestError, "Unable to save this appointment."));
    } finally {
      setSaving(false);
    }
  };

  const cancelAppointment = async (appointment, status = "cancelled") => {
    setBusyId(appointment._id);
    setError("");
    setFeedback("");
    try {
      const response = status === "confirmed" && !appointment.staff && assignments[appointment._id]
        ? await api.put(`/appointments/${appointment._id}`, { status, staff: assignments[appointment._id] })
        : await api.patch(`/appointments/${appointment._id}/status`, { status });
      setFeedback(response.data?.message || (status === "cancelled" ? "Appointment cancelled. History preserved." : "Appointment status updated."));
      if (editingId === appointment._id) resetForm();
      await loadData();
    } catch (requestError) {
      if ([404, 409].includes(requestError.response?.status)) await loadData();
      setError(errorMessage(requestError, "Unable to update this appointment."));
    } finally {
      setBusyId("");
    }
  };

  return (
    <section className="space-y-6" aria-labelledby="appointments-title">
      <header>
        <h3 id="appointments-title" className="text-xl font-semibold">Appointment Management</h3>
        <p className="mt-1 text-sm text-gray-400">Schedule and manage appointments for your salon.</p>
      </header>
      {feedback && <p role="status" className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-emerald-300">{feedback}</p>}
      {error && <p role="alert" className="rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-300">{error}</p>}

      <form onSubmit={handleSubmit} className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#1a0d25] to-[#100718] p-5 sm:p-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div><h4 className="text-lg font-semibold">{editingId ? "Edit appointment" : "Create appointment"}</h4><p className="mt-1 text-sm text-gray-400">Appointments are checked against salon hours, staff schedules, and existing bookings.</p></div>
          {editingId && <button type="button" onClick={resetForm} className="text-sm text-gray-300 hover:text-white">Cancel editing</button>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <label className="text-sm text-gray-300">Customer
            <AppointmentDropdown id="appointment-customer" label="Customer" required value={form.customer} disabled={Boolean(editingId)}
              placeholder="Select customer" onChange={(value) => updateForm("customer", value)}
              options={customers.map((customer) => ({ value: customer._id, label: `${customer.name}${(customer.email || customer.phone) ? ` · ${customer.email || customer.phone}` : ""}` }))} />
          </label>
          <label className="text-sm text-gray-300">Service
            <AppointmentDropdown id="appointment-service" label="Service" required value={form.service} disabled={Boolean(editingId)}
              placeholder="Select service" onChange={(value) => updateForm("service", value)}
              options={selectableServices.map((service) => ({ value: service._id, label: `${service.name}${service.isArchived || !service.isAvailable ? " · unavailable" : ""} · NPR ${Number(service.price).toLocaleString("en-IN")}` }))} />
          </label>
          <label className="text-sm text-gray-300">Assigned staff
            <AppointmentDropdown id="appointment-staff" label="Assigned staff" required={!editingId} value={form.staff}
              placeholder="Select eligible staff" onChange={(value) => updateForm("staff", value)}
              options={[{ value: "any", label: "Any Available Employee" }, ...(currentStaff && !eligibleStaff.some((member) => idOf(member) === form.staff) ? [{ value: form.staff, label: `${currentStaff.name} · inactive or not assigned` }] : []), ...eligibleStaff.map((member) => ({ value: member._id, label: `${member.name} · ${member.position}` }))]} />
          </label>
          <label className="text-sm text-gray-300">Date
            <AppointmentDatePicker minDate={editingId ? undefined : localDateValue(new Date())} value={form.appointmentDate} onChange={(value) => updateForm("appointmentDate", value)} />
          </label>
          <fieldset className="sm:col-span-2 xl:col-span-3">
            <legend className="text-sm text-gray-300">Available start times{serviceDuration ? ` · ${serviceDuration} min service` : ""}</legend>
            {!form.service || !form.staff || !form.appointmentDate ? <p className="mt-2 text-xs text-gray-500">Select a service, staff member, and date to see available times.</p> : availabilityLoading ? <p role="status" className="mt-2 text-sm text-gray-400">Checking availability...</p> : availabilityError ? <p role="alert" className="mt-2 text-sm text-red-300">{availabilityError}</p> : availableSlots.length === 0 ? <p className="mt-2 text-sm text-amber-200">No available times for this staff member and date.</p> : (
              <div className="mt-3 flex flex-wrap gap-2">{availableSlots.map((slot) => <button key={slot} type="button" aria-pressed={form.startTime === slot} onClick={() => updateForm("startTime", slot)} className={`rounded-lg border px-3 py-2 text-sm transition ${form.startTime === slot ? "border-pink-400 bg-gradient-to-r from-pink-600/30 to-purple-600/30 text-white" : "border-white/10 bg-black/20 text-gray-300 hover:border-pink-400/50 hover:text-white"}`}>{slot}</button>)}</div>
            )}
          </fieldset>
          {editingId && <label className="text-sm text-gray-300">Status
            <CustomSelect value={form.status} onChange={(event) => updateForm("status", event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#100718] px-4 py-3 text-white">
              {editableAppointmentStatuses(original?.status).map((status) => <option key={status} value={status}>{displayStatus(status)}</option>)}
            </CustomSelect>
          </label>}
          <label className="text-sm text-gray-300 sm:col-span-2 xl:col-span-3">Appointment notes
            <textarea maxLength={500} rows={3} value={form.notes} onChange={(event) => updateForm("notes", event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
          </label>
        </div>
        <button type="submit" disabled={saving || loading || (changingSchedule && availabilityLoading) || (!editingId && (!customers.length || !services.length || !eligibleStaff.length))} className="mt-5 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-5 py-3 text-sm font-semibold transition hover:opacity-90 disabled:opacity-50">{saving ? "Saving..." : editingId ? "Save appointment" : "Create appointment"}</button>
        {!editingId && !customers.length && <p className="mt-3 text-xs text-amber-200">Add a customer from the Customers section to book their first appointment.</p>}
        {!editingId && form.service && !eligibleStaff.length && <p className="mt-3 text-xs text-amber-200">No active staff member is assigned to this service.</p>}
      </form>

      <section className="rounded-2xl border border-white/10 bg-[#13091d] p-5 sm:p-7">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div><h4 className="text-lg font-semibold">Appointments</h4><p className="mt-1 text-sm text-gray-400">{filteredAppointments.length} shown · {appointments.length} total</p></div>
          <div className="grid w-full gap-3 sm:grid-cols-3 sm:w-auto">
            <input aria-label="Search appointments" placeholder="Search customer, service, staff" value={search} onChange={(event) => setSearch(event.target.value)} className="min-h-11 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-base text-white placeholder:text-gray-500" />
            <label className="block text-xs font-medium text-gray-400">
              <span className="mb-1 flex items-center justify-between">Status <span className={statusFilter === "all" ? "text-gray-500" : "text-pink-300"}>{statusFilter === "all" ? "All statuses" : "Filter active"}</span></span>
              <CustomSelect aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={`min-h-11 w-full rounded-xl border px-3 py-2 text-base text-white ${statusFilter === "all" ? "border-white/10 bg-[#100718]" : "border-pink-400/50 bg-pink-500/10"}`}><option value="all">All statuses</option>{["pending", "confirmed", "cancelled", "completed", "noShow", "expired"].filter(Boolean).map((status) => <option key={status} value={status}>{displayStatus(status)}</option>)}</CustomSelect>
            </label>
            <label className="block text-xs font-medium text-gray-400">
              <span className="mb-1 flex items-center justify-between">Date <span className={dateFilter ? "text-pink-300" : "text-gray-500"}>{dateFilter ? "Filter active" : "Any date"}</span></span>
              <CustomDatePicker aria-label="Filter by date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} className={`min-h-11 w-full rounded-xl border px-3 py-2 text-base text-white [color-scheme:dark] ${dateFilter ? "border-pink-400/50 bg-pink-500/10" : "border-white/10 bg-[#100718]"}`} />
            </label>
          </div>
        </div>
        {loading ? <p role="status" className="py-10 text-center text-sm text-gray-400">Loading appointments...</p> : filteredAppointments.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-gray-400">No appointments match these filters.</p>
        ) : (
          <div className="space-y-3">
            {filteredAppointments.map((appointment) => (
              <article key={appointment._id} className="rounded-xl border border-white/10 bg-black/20 p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h5 className="font-semibold">{appointmentCustomer(appointment)?.name || appointment.guestName || "Customer"}</h5><p className="mt-1 text-sm text-gray-400">{appointmentCustomer(appointment)?.email || ""}</p></div>
                  <span className={`rounded-full px-3 py-1 text-xs capitalize ${statusStyles[appointment.status] || statusStyles.pending}`}>{displayStatus(appointment.status)}</span>
                </div>
                <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <p><span className="text-gray-500">Service</span><br />{appointment.service?.name || "Service"}</p>
                  <p><span className="text-gray-500">Staff</span><br />{appointment.staff?.name || (appointment.preferredStaff?.name ? "Requested " + appointment.preferredStaff.name : "Unassigned")}</p>
                  <p><span className="text-gray-500">Date and time</span><br />{appointmentDay(appointment.appointmentDate) || "—"} · {appointment.startTime}</p>
                  <p><span className="text-gray-500">Price</span><br />NPR {Number(appointment.price || 0).toLocaleString("en-IN")} · {appointment.duration} min</p>
                </div>
                {appointment.bookingSource === "public" && <div className="mt-3 space-y-1 text-sm text-pink-100">
                  <p>Online booking · <span className="break-all">{appointment.publicReference}</span></p>
                  {appointment.pendingExpiresAt && <p>Approval deadline · {new Intl.DateTimeFormat("en-GB", {
                    timeZone: "Asia/Kathmandu", dateStyle: "medium", timeStyle: "short",
                  }).format(new Date(appointment.pendingExpiresAt))} Kathmandu</p>}
                  {appointment.holdNeedsRepair && <p role="alert">Approval deadline needs repair.</p>}
                  {appointment.needsContactReview && <p className="break-words">Guest contact needs review · {appointment.guestDetails?.name} · {appointment.guestDetails?.phone}{appointment.guestDetails?.email && ` · ${appointment.guestDetails.email}`}</p>}
                </div>}
                {appointment.notes && <p className="mt-3 whitespace-pre-wrap text-sm text-gray-400">Notes: {appointment.notes}</p>}
                {["confirmed", "completed"].includes(appointment.status) &&
                  <AppointmentPayment appointment={appointment} onSaved={loadData} />}
                <AppointmentStatusHistory events={appointment.statusHistory} />
                <div className="mt-4 flex flex-wrap gap-2 border-t border-white/5 pt-4">
                  {editableAppointmentStatuses(appointment.status).length > 0 && <button type="button" onClick={() => startEdit(appointment)} className="min-h-11 rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-200 hover:bg-white/5">Edit</button>}
                  <VisitTime appointment={appointment} role="owner" onSaved={async message => { setFeedback(message); await loadData(); }} />
                  {appointment.status === "pending" && !appointment.staff && appointment.customerRequest && !appointment.suggestion &&
                    <CustomSelect aria-label="Assign staff" className="rounded-lg border border-white/10 bg-[#130b1a] px-3 py-2 text-sm text-white"
                      value={assignments[appointment._id] || ""} onChange={event => setAssignments({ ...assignments, [appointment._id]: event.target.value })}>
                      <option value="">Any available staff</option>
                      {staff.filter(member => member.status === "active" && member.assignedServices?.some(service => idOf(service) === idOf(appointment.service)))
                        .map(member => <option key={member._id} value={member._id}>{member.name}</option>)}
                    </CustomSelect>}
                  {appointment.status === "pending" && !appointment.suggestion &&
                    <button type="button" disabled={busyId === appointment._id || (appointment.bookingSource === "public" && appointment.holdNeedsRepair)} onClick={() => void cancelAppointment(appointment, "confirmed")}
                      className="min-h-11 rounded-lg border border-emerald-300/20 px-3 py-2 text-xs text-emerald-200 disabled:opacity-50">{busyId === appointment._id ? "Updating…" : "Confirm"}</button>}
                  {appointment.status === "confirmed" &&
                    <button type="button" disabled={busyId === appointment._id} onClick={() => void cancelAppointment(appointment, "completed")}
                      className="min-h-11 rounded-lg border border-sky-300/20 px-3 py-2 text-xs text-sky-200 disabled:opacity-50">{busyId === appointment._id ? "Updating…" : "Mark completed"}</button>}
                  {["pending", "confirmed"].includes(appointment.status) &&
                    <button type="button" disabled={busyId === appointment._id} onClick={() => void cancelAppointment(appointment)}
                      className="min-h-11 rounded-lg border border-red-500/20 px-3 py-2 text-xs text-red-200 hover:bg-red-500/10 disabled:opacity-50">
                      {busyId === appointment._id ? "Updating…" : appointment.bookingSource === "public" && appointment.status === "pending" ? "Reject booking" : "Cancel appointment"}
                    </button>}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  );
}

export default AppointmentManagement;
