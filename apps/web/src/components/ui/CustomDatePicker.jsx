import { useEffect, useRef, useState } from "react";

const formatDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const parseDate = (value) => {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
};

export default function CustomDatePicker({ name, value = "", min, max, required = false, onChange, className = "" }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => {
    const date = parseDate(value) || new Date();
    return new Date(date.getFullYear(), date.getMonth(), 1);
  });
  const root = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("touchstart", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("touchstart", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const offset = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
  const emit = (next) => { onChange({ target: { name, value: next, validity: { valid: !next || ((!min || next >= min) && (!max || next <= max)) } } }); setOpen(false); };
  return <div ref={root} className="relative mt-2 w-full">
    <button type="button" aria-label={name === "from" ? "From date" : "To date"} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((current) => !current)} className={`flex w-full items-center justify-between gap-3 text-left ${className}`}>
      <span className="min-w-0 truncate">{value || "Select date"}</span><span aria-hidden="true" className="shrink-0 text-pink-300">▦</span>
    </button>
    {required && <input type="text" aria-hidden="true" tabIndex={-1} required value={value} onChange={() => {}} className="pointer-events-none absolute h-px w-px opacity-0" />}
    {open && <div role="dialog" aria-label={name === "from" ? "From date" : "To date"} className="absolute left-0 right-0 sm:right-auto top-full z-30 mt-2 max-w-full overflow-hidden rounded-xl border border-white/10 bg-[#1a0d25] p-2 shadow-xl sm:w-72 sm:p-3">
      <div className="mb-2 flex items-center justify-between"><button type="button" aria-label="Previous month" onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))} className="grid h-8 w-8 place-items-center rounded-lg text-pink-300 hover:bg-pink-500/10">‹</button><span aria-live="polite" className="text-sm font-semibold">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</span><button type="button" aria-label="Next month" onClick={() => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))} className="grid h-8 w-8 place-items-center rounded-lg text-pink-300 hover:bg-pink-500/10">›</button></div>
      <div className="grid grid-cols-7 gap-0.5 text-center">{["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => <span key={day} className="py-1 text-[11px] text-gray-500">{day}</span>)}{[...Array(offset).fill(null), ...Array.from({ length: days }, (_, index) => index + 1)].map((day, index) => { if (!day) return <span key={`blank-${index}`} />; const date = new Date(month.getFullYear(), month.getMonth(), day); const formatted = formatDate(date); const disabled = (min && formatted < min) || (max && formatted > max); return <button key={formatted} type="button" disabled={disabled} aria-pressed={formatted === value} onClick={() => emit(formatted)} className={`aspect-square min-w-0 rounded-md text-xs sm:rounded-lg sm:text-sm ${formatted === value ? "bg-gradient-to-br from-pink-600 to-purple-600 text-white" : formatted === formatDate(new Date()) ? "border border-pink-400/40 text-pink-200" : "text-gray-200 hover:bg-pink-500/15"} disabled:cursor-not-allowed disabled:text-gray-600`}>{day}</button>; })}</div>
      <div className="mt-2 flex justify-between border-t border-white/10 pt-2"><button type="button" onClick={() => emit("")} className="rounded-lg px-2 py-1.5 text-sm text-gray-300 hover:bg-white/5">Clear</button><button type="button" onClick={() => emit(formatDate(new Date()))} className="rounded-lg px-2 py-1.5 text-sm text-pink-300 hover:bg-pink-500/10">Today</button></div>
    </div>}
  </div>;
}
