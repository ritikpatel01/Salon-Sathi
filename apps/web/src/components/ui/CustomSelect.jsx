import { Children, isValidElement, useEffect, useId, useRef, useState } from "react";

export default function CustomSelect({ children, value, defaultValue, onChange, className = "", name, required = false, disabled = false, "aria-label": ariaLabel }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [internalValue, setInternalValue] = useState(defaultValue ?? "");
  const selectedValue = value ?? internalValue;
  const root = useRef(null);
  const trigger = useRef(null);
  const options = Children.toArray(children).filter(isValidElement).map((child) => ({ value: String(child.props.value ?? child.props.children), label: child.props.children }));
  const selected = options.find((option) => option.value === String(selectedValue));
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("touchstart", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("touchstart", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  const choose = (option) => { if (value === undefined) setInternalValue(option.value); onChange?.({ target: { name, value: option.value } }); setOpen(false); trigger.current?.focus(); };
  return <div ref={root} className="relative mt-2 w-full">
    {name && <input type="hidden" name={name} value={String(selectedValue)} />}
    <button ref={trigger} type="button" role="combobox" aria-label={ariaLabel} aria-expanded={open} aria-controls={id} aria-haspopup="listbox" aria-required={required} disabled={disabled} className={`flex w-full items-center justify-between gap-2 text-left ${className}`} onClick={() => setOpen((current) => !current)} onKeyDown={(event) => {
      if (event.key === "Escape") setOpen(false);
      if (["ArrowDown", "Enter", " "].includes(event.key)) { event.preventDefault(); setOpen(true); }
    }}>
      <span className="min-w-0 truncate">{selected?.label}</span><span aria-hidden="true" className="shrink-0 text-pink-300">▾</span>
    </button>
    {open && <div id={id} role="listbox" aria-label={ariaLabel} className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-xl border border-white/10 bg-[#1a0d25] p-1 shadow-xl">
      {options.map((option) => <button key={option.value} type="button" role="option" aria-selected={option.value === String(selectedValue)} onClick={() => choose(option)} className={`block w-full truncate rounded-lg px-3 py-2 text-left text-sm ${option.value === String(selectedValue) ? "bg-gradient-to-r from-pink-600/30 to-purple-600/30 text-white" : "text-gray-200 hover:bg-pink-500/10 hover:text-white"}`}>{option.label}</button>)}
    </div>}
  </div>;
}
