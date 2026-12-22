import { useState } from "react";
import api from "../api/axios.js";
import { paymentMethods } from "./paymentMethods.js";
import CustomSelect from "./ui/CustomSelect.jsx";

const field = "mt-1 block w-full min-w-0 rounded-lg border border-white/10 bg-[#10071a] p-2 text-sm text-white focus:border-pink-300";
const button = "rounded-lg border border-pink-300/20 px-3 py-2 text-xs font-medium text-pink-200 hover:bg-pink-400/10 disabled:opacity-50";

export default function AppointmentPayment({ appointment, onSaved }) {
  const paid = appointment.paymentStatus === "paid";
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState("paid");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = { paymentStatus: status, paymentNote: form.get("note") };
    if (status === "paid") {
      body.paymentMethod = form.get("method");
      body.amountPaid = Number(form.get("amount"));
    }
    setSaving(true);
    setError("");
    try {
      await api.patch("/appointments/" + appointment._id + "/payment", body);
      await onSaved();
      setEditing(false);
    } catch (err) {
      setError(err.response?.data?.message || "Could not save payment. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="my-3">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {paid ? <span className="rounded-full bg-emerald-400/10 px-3 py-1 text-emerald-200">Paid · {paymentMethods[appointment.paymentMethod]}</span>
          : <span className="rounded-full bg-amber-400/10 px-3 py-1 text-amber-200">Unpaid</span>}
        {!editing && <button type="button" className={button} onClick={() => {
          setStatus("paid");
          setError("");
          setEditing(true);
        }}>{paid ? "Edit payment" : "Record payment"}</button>}
      </div>
      {editing && <form onSubmit={save} className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
        <fieldset disabled={saving} className="grid min-w-0 gap-3 text-xs text-slate-300 sm:grid-cols-2">
          <label>Payment status
            <CustomSelect className={field} value={status} onChange={event => setStatus(event.target.value)}>
              <option value="paid">Paid</option><option value="unpaid">Unpaid</option>
            </CustomSelect>
          </label>
          {status === "paid" && <>
            <label>Method
              <CustomSelect className={field} name="method" required defaultValue={appointment.paymentMethod || ""}>
                <option disabled value="">Select method</option>
                {Object.entries(paymentMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </CustomSelect>
            </label>
            <label>Amount Paid (NPR)
              <input className={field} name="amount" type="number" min="0" step="0.01" required defaultValue={appointment.amountPaid ?? appointment.price} />
            </label>
          </>}
          <label>Reference or note (optional)
            <input className={field} name="note" maxLength={160} defaultValue={appointment.paymentNote ?? ""} />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <button className={button} type="submit">{saving ? "Saving…" : "Save payment"}</button>
            <button type="button" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </fieldset>
        {error && <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p>}
      </form>}
    </div>
  );
}
