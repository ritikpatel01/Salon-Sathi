const statuses = {
  pending: { label: "Pending", style: "border-amber-300/20 bg-amber-300/10 text-amber-200", helper: "Waiting for salon confirmation." },
  confirmed: { label: "Confirmed", style: "border-emerald-300/20 bg-emerald-300/10 text-emerald-200", helper: (time) => time ? `Confirmed — see you at ${time}.` : "Your appointment is confirmed." },
  completed: { label: "Completed", style: "border-sky-300/20 bg-sky-300/10 text-sky-200", helper: "Your visit is complete. Thank you for choosing us." },
  cancelled: { label: "Cancelled", style: "border-rose-300/20 bg-rose-300/10 text-rose-200", helper: "This appointment was cancelled." },
};

export function appointmentStatus(status, time) {
  const key = String(status || "pending").toLowerCase();
  const presentation = statuses[key] || { label: key.replaceAll("_", " "), style: "border-slate-300/15 bg-slate-300/[0.06] text-slate-300", helper: "Check with the salon if you need more information." };
  return { ...presentation, helper: typeof presentation.helper === "function" ? presentation.helper(time) : presentation.helper };
}

export function formatAppointmentTime(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(value || ""));
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return value || "";
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? "AM" : "PM"}`;
}
