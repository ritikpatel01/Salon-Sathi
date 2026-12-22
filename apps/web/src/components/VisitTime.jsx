import CustomDatePicker from "./ui/CustomDatePicker.jsx";
import { useState } from "react";
import api from "../api/axios";
import { bookingToday, bookingTimeError, quickVisitTimes, suggestionReply } from "../pages/customerDashboardPresentation.js";
import { formatAppointmentTime } from "../pages/customerAppointmentStatus.js";

const button = "rounded-lg border border-fuchsia-300/20 px-3 py-2 text-xs font-semibold text-fuchsia-100 disabled:opacity-50";
const input = "mt-2 w-full rounded-xl border border-white/10 bg-[#150b1e] px-4 py-3 text-sm text-white [color-scheme:dark]";
const primary = "rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50";

export function QuickTimes({ date, duration, value, onChange }) {
  return <div className="flex flex-wrap gap-2" role="group" aria-label="Quick times">
    {quickVisitTimes(date, duration).map(time => <button type="button" key={time}
      aria-pressed={value === time} onClick={() => onChange(time)}
      className={value === time ? primary : button}>{formatAppointmentTime(time)}</button>)}
  </div>;
}

export function VisitTime({ appointment, role, onSaved }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const offer = appointment.suggestion;
  const customer = role === "customer";
  const [date, setDate] = useState(() => {
    const day = offer?.date || bookingToday(new Date(appointment.appointmentDate));
    return day < bookingToday() ? bookingToday() : day;
  });
  const [startTime, setStartTime] = useState("");
  const [note, setNote] = useState("");
  if (appointment.status !== "pending" || !appointment.customer || (customer && !offer)) return null;
  const warning = bookingTimeError({ appointmentDate: date, startTime }, appointment.duration);
  const save = async accept => {
    if (busy || (!accept && (!date || !startTime || warning))) return;
    setBusy(true);
    setError("");
    try {
      const base = role === "staff" ? "/staff/me/appointments" : "/appointments";
      const body = customer ? suggestionReply(offer.token, accept ? null : { date, startTime }) : { date, startTime, note };
      const response = await api.patch(`${base}/${appointment._id}/${customer ? "reply" : "suggestion"}`, body);
      setOpen(false);
      await onSaved(response.data.message);
    } catch (requestError) {
      setError(requestError.response?.data?.message || "We couldn’t save this time. Please try again.");
    } finally { setBusy(false); }
  };
  return <div className="flex flex-wrap items-center gap-2">
    {offer && <div className="w-full rounded-xl border border-pink-400/15 bg-pink-400/[0.05] p-4 text-sm text-fuchsia-100">
      <p>{customer ? "Salon suggested a new time: " : "Waiting for a reply: "}
        {new Date(offer.date + "T12:00:00").toLocaleDateString("en-GB", { dateStyle: "medium" })} at {formatAppointmentTime(offer.startTime)}</p>
      {offer.note && <p className="mt-2 text-sm text-slate-300">{offer.note}</p>}
    </div>}
    {customer && <button type="button" className={primary} disabled={busy} onClick={() => save(true)}>Accept</button>}
    <button type="button" disabled={busy} aria-expanded={open} className={button}
      onClick={() => { setOpen(!open); setError(""); }}>
      {open ? "Close" : customer ? "Pick another time" : "Suggest new time"}
    </button>
    {open && <fieldset disabled={busy} className="w-full space-y-4 rounded-xl border border-white/10 bg-[#130b1a] p-4 text-sm text-slate-100">
      <div className="grid gap-4 sm:grid-cols-2">
        <label>Date<CustomDatePicker  className={input} min={bookingToday()} value={date} onChange={event => setDate(event.target.value)} /></label>
        <label>Time<input className={input} type="time" value={startTime} onChange={event => setStartTime(event.target.value)} /></label>
      </div>
      <p className="text-xs text-slate-300">Open 9:00 AM – 5:00 PM · Break 1:00 PM – 2:00 PM</p>
      <QuickTimes date={date} duration={appointment.duration} value={startTime} onChange={setStartTime} />
      {!customer && <label className="block">Note (optional)<input className={input} value={note} maxLength={200}
        placeholder="Can you come at 3:30 PM?" onChange={event => setNote(event.target.value)} /></label>}
      {warning && <p role="alert" className="text-pink-100">{warning}</p>}
      <button type="button" className={primary} disabled={!date || !startTime || Boolean(warning)} onClick={() => save(false)}>
        {busy ? "Sending…" : customer ? "Send request" : "Send new time"}
      </button>
    </fieldset>}
    {error && <p role="alert" className="w-full text-sm text-pink-100">{error}</p>}
  </div>;
}
