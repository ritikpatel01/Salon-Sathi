import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import api from "../api/axios";
import { openStaffProfile, staffProfileViewReducer } from "./staffManagementView.js";
import {
  appendScheduleBreak,
  normalizeSchedule,
  removeScheduleBreak,
  updateScheduleBreak,
  updateScheduleDay,
  validateStaffScheduleForm,
} from "./staffScheduleForm.js";

const weekDays = [
  ["monday", "Monday"], ["tuesday", "Tuesday"], ["wednesday", "Wednesday"],
  ["thursday", "Thursday"], ["friday", "Friday"], ["saturday", "Saturday"], ["sunday", "Sunday"],
];

const emptySchedule = () => Object.fromEntries(
  weekDays.map(([key]) => [key, { isWorking: false, startTime: "09:00", endTime: "17:00", breaks: [] }])
);

const emptyForm = () => ({
  name: "", email: "", phone: "", position: "", salary: "0", serviceIds: [],
  permissions: { inventoryManagement: false }, schedule: emptySchedule(),
});

const describeError = (error, fallback) =>
  error.response?.data?.message || (!error.response ? "Could not reach the server. Check your connection and retry." : fallback);

function StaffManagement() {
  const [staff, setStaff] = useState([]);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [profileView, dispatchProfileView] = useReducer(staffProfileViewReducer, { mode: "list", staff: null });
  const [editingId, setEditingId] = useState("");
  const [form, setForm] = useState(emptyForm);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [staffResponse, servicesResponse] = await Promise.all([
        api.get("/staff"),
        api.get("/services"),
      ]);
      setStaff(Array.isArray(staffResponse.data?.staff) ? staffResponse.data.staff : []);
      setServices(Array.isArray(servicesResponse.data?.services)
        ? servicesResponse.data.services.filter((service) => service.isArchived !== true)
        : []);
    } catch (requestError) {
      setError(describeError(requestError, "Unable to load staff management data."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void Promise.resolve().then(loadStaff); }, [loadStaff]);

  const updateForm = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const updateSchedule = (day, field, value) => setForm((current) => ({
    ...current,
    schedule: updateScheduleDay(current.schedule, day, field, value),
  }));
  const updateBreak = (day, index, field, value) => setForm((current) => ({
    ...current,
    schedule: updateScheduleBreak(current.schedule, day, index, field, value),
  }));
  const addBreak = (day) => setForm((current) => ({ ...current, schedule: appendScheduleBreak(current.schedule, day) }));
  const removeBreak = (day, index) => setForm((current) => ({ ...current, schedule: removeScheduleBreak(current.schedule, day, index) }));

  const startEdit = (member) => {
    const schedule = normalizeSchedule(member.schedule);
    setForm({
      name: member.name || "",
      email: member.email || "",
      phone: member.phone || "",
      position: member.position || "",
      salary: String(member.salary ?? 0),
      serviceIds: (member.assignedServices || []).map((service) => typeof service === "string" ? service : service._id),
      permissions: { inventoryManagement: member.permissions?.inventoryManagement === true },
      schedule,
    });
    setEditingId(member._id);
    dispatchProfileView({ type: "CLOSE_PROFILE" });
    setError("");
    setFeedback("");
  };

  const clearForm = () => {
    setEditingId("");
    setForm(emptyForm());
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setFeedback("");
    const scheduleError = validateStaffScheduleForm(form.schedule);
    if (scheduleError) {
      setError(scheduleError);
      return;
    }
    setSaving(true);
    const payload = { ...form, salary: Number(form.salary) };
    try {
      const response = editingId
        ? await api.put(`/staff/${editingId}`, payload)
        : await api.post("/staff", payload);
      setFeedback(response.data?.message || (editingId ? "Staff profile updated." : "Staff profile created."));
      clearForm();
      await loadStaff();
    } catch (requestError) {
      setError(describeError(requestError, "Unable to save this staff profile."));
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (member) => {
    const status = member.status === "active" ? "inactive" : "active";
    setError("");
    setFeedback("");
    try {
      const response = await api.put(`/staff/${member._id}`, { status });
      setFeedback(response.data?.message || `Staff member ${status === "active" ? "reactivated" : "deactivated"}.`);
      await loadStaff();
    } catch (requestError) {
      setError(describeError(requestError, "Unable to update staff status."));
    }
  };

  const manageInvitation = async (member, action) => {
    setError("");
    setFeedback("");
    try {
      const response = await api.post(`/staff/${member._id}/invitation/${action}`);
      setFeedback(response.data?.message || (action === "resend" ? "Invitation sent." : "Invitation revoked."));
      await loadStaff();
    } catch (requestError) {
      setError(describeError(requestError, "Unable to update this invitation."));
    }
  };

  const viewProfile = async (member) => {
    setError("");
    try {
      await openStaffProfile(member, api, dispatchProfileView);
    } catch (requestError) {
      dispatchProfileView({ type: "PROFILE_FAILED" });
      setError(describeError(requestError, "Unable to load this staff profile."));
    }
  };

  const selectableServices = useMemo(() => services, [services]);

  return (
    <section className="space-y-6" aria-labelledby="staff-management-title">
      <header>
        <h3 id="staff-management-title" className="text-xl font-semibold">Staff Management</h3>
        <p className="mt-1 text-sm text-gray-400">Manage employee profiles, service assignments, schedules, and invitations.</p>
      </header>

      {feedback && <p role="status" className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-emerald-300">{feedback}</p>}
      {error && <p role="alert" className="rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-300">{error}</p>}

      {profileView.mode === "profileLoading" && (
        <p role="status" className="rounded-2xl border border-white/10 bg-[#13091d] p-8 text-center text-gray-300">Loading staff profile...</p>
      )}

      {profileView.mode === "profile" && profileView.staff && (
        <section className="rounded-2xl border border-pink-500/20 bg-[#13091d] p-5 sm:p-7" aria-label="Staff profile details">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-pink-300">Staff profile</p>
              <h4 className="mt-2 text-xl font-semibold">{profileView.staff.name}</h4>
            </div>
            <button type="button" onClick={() => dispatchProfileView({ type: "CLOSE_PROFILE" })} className="rounded-lg border border-white/10 px-3 py-2 text-sm text-gray-300 hover:bg-white/5">Back to staff list</button>
          </div>
          <dl className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div><dt className="text-xs text-gray-500">Full name</dt><dd className="mt-1 text-sm text-gray-200">{profileView.staff.name}</dd></div>
            <div><dt className="text-xs text-gray-500">Email</dt><dd className="mt-1 break-all text-sm text-gray-200">{profileView.staff.email}</dd></div>
            <div><dt className="text-xs text-gray-500">Phone</dt><dd className="mt-1 text-sm text-gray-200">{profileView.staff.phone}</dd></div>
            <div><dt className="text-xs text-gray-500">Position</dt><dd className="mt-1 text-sm text-gray-200">{profileView.staff.position}</dd></div>
            <div><dt className="text-xs text-gray-500">Salary</dt><dd className="mt-1 text-sm text-gray-200">NPR {Number(profileView.staff.salary || 0).toLocaleString("en-IN")}</dd></div>
            <div><dt className="text-xs text-gray-500">Account status</dt><dd className="mt-1 text-sm capitalize text-gray-200">{profileView.staff.status}</dd></div>
            <div><dt className="text-xs text-gray-500">Invitation status</dt><dd className="mt-1 text-sm capitalize text-gray-200">{profileView.staff.user ? "accepted" : profileView.staff.invitation?.status || "pending"}</dd></div>
          </dl>
          <div className="mt-6">
            <h5 className="text-sm font-semibold text-gray-200">Assigned services</h5>
            {profileView.staff.assignedServices?.length ? (
              <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {profileView.staff.assignedServices.map((service) => (
                  <li key={service._id} className="rounded-xl border border-white/10 bg-black/20 p-4">
                    <p className="text-sm font-medium text-gray-100">{service.name}</p>
                    <p className="mt-1 text-xs text-pink-300">{service.category}</p>
                    <p className="mt-2 text-xs text-gray-400">{service.duration} min · NPR {Number(service.price || 0).toLocaleString("en-IN")}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-sm text-gray-400">No services assigned.</p>}
          </div>
          <div className="mt-6">
            <h5 className="text-sm font-semibold text-gray-200">Working schedule</h5>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {weekDays.map(([key, label]) => {
                const day = profileView.staff.schedule?.[key];
                return <p key={key} className="rounded-lg bg-black/20 px-3 py-2 text-xs text-gray-400">{label}: {(day?.isWorking ?? day?.enabled) ? `${day.startTime}–${day.endTime}${day.breaks?.length ? ` · Breaks ${day.breaks.map((period) => `${period.startTime}–${period.endTime}`).join(", ")}` : ""}` : "Off"}</p>;
              })}
            </div>
          </div>
        </section>
      )}

      {profileView.mode === "list" && <>
      <form onSubmit={handleSubmit} className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#1a0d25] to-[#100718] p-5 sm:p-7">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-lg font-semibold">{editingId ? "Edit staff profile" : "Add staff member"}</h4>
            <p className="mt-1 text-sm text-gray-400">An invitation is sent by email when SMTP is configured.</p>
          </div>
          {editingId && <button type="button" onClick={clearForm} className="text-sm text-gray-300 hover:text-white">Cancel editing</button>}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm text-gray-300">Full name
            <input required minLength={2} maxLength={100} value={form.name} onChange={(event) => updateForm("name", event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
          </label>
          <label className="text-sm text-gray-300">Email
            <input required type="email" disabled={Boolean(editingId && staff.find((member) => member._id === editingId)?.user)} value={form.email} onChange={(event) => updateForm("email", event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60 disabled:opacity-60" />
          </label>
          <label className="text-sm text-gray-300">Phone
            <input required minLength={7} maxLength={20} value={form.phone} onChange={(event) => updateForm("phone", event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
          </label>
          <label className="text-sm text-gray-300">Position
            <input required minLength={2} maxLength={100} value={form.position} onChange={(event) => updateForm("position", event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
          </label>
          <label className="text-sm text-gray-300">Salary
            <input type="number" min="0" step="0.01" value={form.salary} onChange={(event) => updateForm("salary", event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
          </label>
        </div>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-gray-200">Assigned services</legend>
          {selectableServices.length ? (
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {selectableServices.map((service) => {
                const checked = form.serviceIds.includes(service._id);
                return (
                  <label key={service._id} className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-gray-300">
                    <input type="checkbox" checked={checked} onChange={(event) => updateForm("serviceIds", event.target.checked ? [...form.serviceIds, service._id] : form.serviceIds.filter((id) => id !== service._id))} className="h-4 w-4 accent-pink-500" />
                    <span>{service.name}{service.isAvailable ? "" : " · unavailable"}</span>
                  </label>
                );
              })}
            </div>
          ) : <p className="mt-2 text-sm text-gray-500">Add a service before assigning work.</p>}
        </fieldset>

        <fieldset className="mt-6 rounded-xl border border-white/10 bg-black/20 p-4">
          <legend className="px-2 text-sm font-medium text-gray-200">Permissions</legend>
          <label className="flex items-start gap-3 text-sm text-gray-300">
            <input type="checkbox" checked={form.permissions.inventoryManagement} onChange={(event) => updateForm("permissions", { inventoryManagement: event.target.checked })} className="mt-0.5 h-4 w-4 accent-pink-500" />
            <span><span className="block text-gray-100">Inventory management</span><span className="mt-1 block text-xs text-gray-500">Allows this staff member to access inventory workflows and receive low-stock alerts.</span></span>
          </label>
        </fieldset>

        <fieldset className="mt-6">
          <legend className="text-sm font-medium text-gray-200">Working schedule</legend>
          <div className="mt-3 space-y-2">
            {weekDays.map(([key, label]) => {
              const day = form.schedule[key];
              return (
                <div key={key} className="rounded-xl border border-white/10 bg-black/20 p-3">
                  <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 sm:grid-cols-[1fr_auto_150px_150px]">
                    <label className="flex items-center gap-3 text-sm text-gray-300">
                      <input type="checkbox" checked={day.isWorking} onChange={(event) => updateSchedule(key, "isWorking", event.target.checked)} className="h-4 w-4 accent-pink-500" />
                      {label}
                    </label>
                    <span className="hidden text-xs text-gray-500 sm:inline">Hours</span>
                    <input aria-label={`${label} start time`} required={day.isWorking} type="time" disabled={!day.isWorking} value={day.startTime} onChange={(event) => updateSchedule(key, "startTime", event.target.value)} className="rounded-lg border border-white/10 bg-[#100718] px-2 py-2 text-sm text-white disabled:opacity-40" />
                    <input aria-label={`${label} end time`} required={day.isWorking} type="time" disabled={!day.isWorking} value={day.endTime} onChange={(event) => updateSchedule(key, "endTime", event.target.value)} className="rounded-lg border border-white/10 bg-[#100718] px-2 py-2 text-sm text-white disabled:opacity-40" />
                  </div>
                  {day.isWorking && <div className="mt-3 border-t border-white/5 pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h5 className="text-xs font-semibold text-gray-300">Break Times</h5>
                      <button type="button" onClick={() => addBreak(key)} className="rounded-lg border border-pink-500/30 px-3 py-1.5 text-xs text-pink-200 hover:bg-pink-500/10">Add break</button>
                    </div>
                    {day.breaks.length === 0 ? <p className="mt-2 text-xs text-gray-500">No breaks configured.</p> : (
                      <div className="mt-2 space-y-2">
                        {day.breaks.map((period, index) => <div key={`${key}-break-${index}`} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_1fr_auto]">
                          <label className="text-xs text-gray-500">Break {index + 1} start
                            <input required aria-label={`${label} break ${index + 1} start time`} type="time" min={day.startTime} max={day.endTime} value={period.startTime} onChange={(event) => updateBreak(key, index, "startTime", event.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#100718] px-2 py-2 text-sm text-white" />
                          </label>
                          <label className="text-xs text-gray-500">Break {index + 1} end
                            <input required aria-label={`${label} break ${index + 1} end time`} type="time" min={day.startTime} max={day.endTime} value={period.endTime} onChange={(event) => updateBreak(key, index, "endTime", event.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#100718] px-2 py-2 text-sm text-white" />
                          </label>
                          <button type="button" onClick={() => removeBreak(key, index)} className="justify-self-start rounded-lg border border-red-500/20 px-3 py-2 text-xs text-red-200 hover:bg-red-500/10 sm:mt-4">Remove</button>
                        </div>)}
                      </div>
                    )}
                  </div>}
                </div>
              );
            })}
          </div>
        </fieldset>

        <button type="submit" disabled={saving} className="mt-6 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-5 py-3 text-sm font-semibold transition hover:opacity-90 disabled:opacity-50">
          {saving ? "Saving..." : editingId ? "Save staff profile" : "Create staff and invite"}
        </button>
      </form>

      <section className="rounded-2xl border border-white/10 bg-[#13091d] p-5 sm:p-7">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div><h4 className="text-lg font-semibold">Your team</h4><p className="mt-1 text-sm text-gray-400">{staff.length} {staff.length === 1 ? "staff member" : "staff members"}</p></div>
          <button type="button" onClick={() => void loadStaff()} disabled={loading} className="rounded-lg border border-pink-400/40 px-4 py-2 text-sm text-pink-200 disabled:opacity-50">Refresh</button>
        </div>
        {loading ? <p role="status" className="py-8 text-center text-sm text-gray-400">Loading staff...</p> : staff.length === 0 ? (
          <p className="rounded-xl border border-dashed border-white/10 p-8 text-center text-sm text-gray-400">No staff profiles yet. Add a team member above.</p>
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {staff.map((member) => {
              const invitationStatus = member.user ? "accepted" : member.invitation?.status || "pending";
              return (
                <article key={member._id} className="rounded-xl border border-white/10 bg-black/20 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><h5 className="font-semibold">{member.name}</h5><p className="mt-1 text-sm text-gray-400">{member.position} · {member.email}</p></div>
                    <div className="flex gap-2 text-xs">
                      <span className={`rounded-full px-3 py-1 ${member.status === "active" ? "bg-emerald-500/10 text-emerald-300" : "bg-gray-500/10 text-gray-400"}`}>{member.status}</span>
                      <span className={`rounded-full px-3 py-1 ${invitationStatus === "accepted" ? "bg-sky-500/10 text-sky-300" : "bg-amber-500/10 text-amber-200"}`}>Invite: {invitationStatus}</span>
                    </div>
                  </div>
                  <p className="mt-3 text-sm text-gray-400">{(member.assignedServices || []).map((service) => service.name).join(", ") || "No services assigned"}</p>
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-white/5 pt-4">
                    <button type="button" onClick={() => void viewProfile(member)} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-200 hover:bg-white/5">View profile</button>
                    <button type="button" onClick={() => startEdit(member)} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-200 hover:bg-white/5">Edit</button>
                    <button type="button" onClick={() => void updateStatus(member)} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-200 hover:bg-white/5">{member.status === "active" ? "Deactivate" : "Reactivate"}</button>
                    {!member.user && member.status === "active" && invitationStatus !== "accepted" && (
                      <button type="button" onClick={() => void manageInvitation(member, "resend")} className="rounded-lg border border-pink-500/20 px-3 py-2 text-xs text-pink-200 hover:bg-pink-500/10">{member.invitation?.lastSentAt ? "Resend invite" : "Send invite"}</button>
                    )}
                    {!member.user && invitationStatus === "pending" && (
                      <button type="button" onClick={() => void manageInvitation(member, "revoke")} className="rounded-lg border border-amber-500/20 px-3 py-2 text-xs text-amber-200 hover:bg-amber-500/10">Revoke invite</button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
      </>}
    </section>
  );
}

export default StaffManagement;
