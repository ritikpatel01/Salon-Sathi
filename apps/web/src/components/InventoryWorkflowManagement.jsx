import CustomSelect from "./ui/CustomSelect.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import api from "../api/axios";
import { useInventoryResource, workflowErrorText } from "./workflowResource";

const field = "mt-1 w-full rounded-xl border border-white/10 bg-[#0d0613] px-3 py-2.5 text-sm text-white outline-none focus:border-pink-400/60";
const label = "block text-sm text-gray-300";
const humanStatus = (status) => String(status || "").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
const requestStatuses = ["PENDING", "APPROVED", "PARTIALLY_APPROVED", "PARTIALLY_FULFILLED", "FULFILLED", "REJECTED", "CANCELLED"];

function InventoryWorkflowManagement({ onStockReceived }) {
  const [section, setSection] = useState("Requests");
  const [requestStatus, setRequestStatus] = useState("");
  const [reportStatus, setReportStatus] = useState("");
  const [reportType, setReportType] = useState("");
  const [requestPage, setRequestPage] = useState(1);
  const [reportPage, setReportPage] = useState(1);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [selectedReport, setSelectedReport] = useState(null);
  const [decisionQuantity, setDecisionQuantity] = useState("");
  const [ownerNote, setOwnerNote] = useState("");
  const [receiptForm, setReceiptForm] = useState({ quantity: "", reason: "Stock request receipt", notes: "", reference: "", supplier: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const receiptKey = useRef(null);

  const receiptInFlight = useRef(false);
  const loadRequests = useCallback((signal) => api.get("/inventory/stock-requests", {
    params: { status: requestStatus || undefined, page: requestPage, limit: 20 }, signal,
  }), [requestStatus, requestPage]);
  const loadReports = useCallback((signal) => api.get("/inventory/stock-reports", {
    params: { status: reportStatus || undefined, reportType: reportType || undefined, page: reportPage, limit: 20 }, signal,
  }), [reportStatus, reportType, reportPage]);
  const loadNotifications = useCallback((signal) => api.get("/inventory/notifications", {
    params: { limit: 50 }, signal,
  }), []);
  const loadSuppliers = useCallback((signal) => api.get("/inventory/suppliers", {
    params: { limit: 100, status: "active" }, signal,
  }), []);

  const requestResource = useInventoryResource(loadRequests);
  const reportResource = useInventoryResource(loadReports);
  const notificationResource = useInventoryResource(loadNotifications);
  const supplierResource = useInventoryResource(loadSuppliers);
  const requests = requestResource.data?.requests || [];
  const reports = reportResource.data?.reports || [];
  const notifications = notificationResource.data?.notifications || [];
  const unreadCount = notificationResource.data?.unreadCount || 0;
  const suppliers = supplierResource.data?.suppliers || [];
  const pages = {
    requests: requestResource.data?.pagination?.pages || 1,
    reports: reportResource.data?.pagination?.pages || 1,
  };
  const sections = { Requests: requestResource, "Low-stock reports": reportResource, Notifications: notificationResource };
  const activeResource = sections[section];
  const loading = activeResource.status === "loading";
  const loaded = activeResource.status === "success";
  const { refresh: refreshRequests } = requestResource;
  const { refresh: refreshNotifications } = notificationResource;

  useEffect(() => {
    const refreshOnFocus = () => { refreshRequests(); refreshNotifications(); };
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [refreshRequests, refreshNotifications]);

  const refresh = () => {
    setError("");
    refreshRequests();
    reportResource.refresh();
    refreshNotifications();
    supplierResource.refresh();
  };

  const openRequest = async (request) => {
    setError("");
    try {
      const response = await api.get(`/inventory/stock-requests/${request._id}`);
      setSelectedRequest(response.data);
      setDecisionQuantity(String(request.requestedQuantity));
      setOwnerNote("");
      setReceiptForm({ quantity: "", reason: "Stock request receipt", notes: "", reference: "", supplier: "" });
    } catch (detailError) { setError(workflowErrorText(detailError)); }
  };

  const decide = async (decision) => {
    const request = selectedRequest?.request;
    if (!request || saving) return;
    const approvedQuantity = Number(decisionQuantity);
    if (decision === "APPROVE" && (!Number.isSafeInteger(approvedQuantity) || approvedQuantity < 1 || approvedQuantity > request.requestedQuantity)) {
      setError(`Enter a whole number from 1 to ${request.requestedQuantity}.`); return;
    }
    if (decision === "REJECT" && !ownerNote.trim()) {
      setError("Enter a reason for rejecting this request."); return;
    }
    setSaving(true); setError(""); setFeedback("");
    try {
      const response = await api.patch(`/inventory/stock-requests/${request._id}/decision`, { decision, ...(decision === "APPROVE" ? { approvedQuantity } : {}), note: ownerNote.trim(), revision: request.revision });
      if (!response.data?.success) throw new Error("The server did not confirm the decision.");
      setFeedback(decision === "APPROVE" ? `${humanStatus(response.data.request.status)}. Record stock when the delivery arrives.` : "Request rejected.");
      setSelectedRequest(null); refreshRequests();
    } catch (actionError) { setError(workflowErrorText(actionError)); }
    finally { setSaving(false); }
  };

  const recordReceipt = async (event) => {
    event.preventDefault();
    const request = selectedRequest?.request;
    if (!request || saving || receiptInFlight.current) return;
    const quantity = Number(receiptForm.quantity);
    const remaining = request.approvedQuantity - request.receivedQuantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > remaining) { setError(`Enter a whole number from 1 to ${remaining}.`); return; }
    const signature = `${request._id}:${request.revision}:${quantity}:${receiptForm.reason}:${receiptForm.notes}:${receiptForm.reference}:${receiptForm.supplier}`;
    if (receiptKey.current?.signature !== signature) receiptKey.current = { signature, key: crypto.randomUUID() };
    receiptInFlight.current = true;
    setSaving(true); setError(""); setFeedback("");
    try {
      const response = await api.post(`/inventory/stock-requests/${request._id}/receipts`, { quantity, reason: receiptForm.reason.trim(), notes: receiptForm.notes.trim(), reference: receiptForm.reference.trim(), supplier: receiptForm.supplier || null, idempotencyKey: receiptKey.current.key, revision: request.revision });
      if (!response.data?.success) throw new Error("The server did not confirm the receipt.");
      receiptKey.current = null;
      setFeedback(response.data.alreadyApplied ? "This receipt was already recorded." : "Receipt recorded in the inventory ledger and request history.");
      setSelectedRequest(null); refreshRequests();
      void onStockReceived?.();
    } catch (actionError) { setError(workflowErrorText(actionError)); }
    finally { receiptInFlight.current = false; setSaving(false); }
  };

  const cancelRequest = async () => {
    const request = selectedRequest?.request;
    if (!request || saving) return;
    setSaving(true); setError("");
    try {
      const response = await api.post(`/inventory/stock-requests/${request._id}/cancel`, { note: ownerNote.trim(), revision: request.revision });
      if (!response.data?.success) throw new Error("The server did not confirm cancellation.");
      setFeedback("Request cancelled. Any already received stock remains in the ledger."); setSelectedRequest(null); refreshRequests();
    } catch (actionError) { setError(workflowErrorText(actionError)); }
    finally { setSaving(false); }
  };

  const openReport = async (report) => {
    setError("");
    try { const response = await api.get(`/inventory/stock-reports/${report._id}`); setSelectedReport(response.data); setOwnerNote(""); }
    catch (detailError) { setError(workflowErrorText(detailError)); }
  };

  const updateReport = async (action) => {
    const report = selectedReport?.report;
    if (!report || saving) return;
    setSaving(true); setError(""); setFeedback("");
    try {
      const response = await api.patch(`/inventory/stock-reports/${report._id}/status`, { action, note: ownerNote.trim(), revision: report.revision });
      if (!response.data?.success) throw new Error("The server did not confirm the report update.");
      setFeedback(`Report ${action.toLowerCase()}d.`); setSelectedReport(null); reportResource.refresh();
    } catch (actionError) { setError(workflowErrorText(actionError)); }
    finally { setSaving(false); }
  };

  const markRead = async (notification) => {
    try { await api.patch(`/inventory/notifications/${notification._id}/read`); refreshNotifications(); }
    catch (readError) { setError(workflowErrorText(readError)); }
  };

  const tabs = Object.keys(sections);
  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm text-gray-400">Review staff requests and reports. Stock changes only when an actual receipt is recorded.</p><div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Staff inventory workflow">{tabs.map((item) => <button key={item} type="button" role="tab" aria-selected={section === item} onClick={() => { setSection(item); sections[item].refresh(); }} className={`rounded-full border px-3 py-2 text-sm ${section === item ? "border-pink-400/50 bg-pink-500/15 text-pink-200" : "border-white/10 text-gray-400"}`}>{item}{item === "Notifications" && unreadCount > 0 ? ` · ${unreadCount} new` : ""}</button>)}</div></div><button type="button" onClick={refresh} disabled={loading} className="rounded-xl border border-white/10 px-4 py-2 text-sm disabled:opacity-50">{loading ? "Refreshing…" : "Refresh"}</button></div>
    {error && !selectedRequest && !selectedReport && <p role="alert" className="rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-200">{error}</p>}
    {activeResource.error && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-200">
      <p role="alert">{workflowErrorText(activeResource.error)}</p>
      <button type="button" onClick={activeResource.refresh} className="rounded-lg border border-white/10 px-3 py-2">Retry</button>
    </div>}
    {feedback && <p role="status" className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-emerald-200">{feedback}</p>}
    {section === "Requests" && <div className="space-y-4"><h2 className="text-lg font-semibold">Staff stock requests</h2><div className="flex flex-wrap gap-2">{[["", "All requests"], ...requestStatuses.map((status) => [status, humanStatus(status)])].map(([value, title]) => <button key={value || "all"} type="button" onClick={() => { setRequestStatus(value); setRequestPage(1); }} className={`rounded-full border px-3 py-1.5 text-xs ${requestStatus === value ? "border-pink-400/40 bg-pink-500/10 text-pink-200" : "border-white/10 text-gray-400"}`}>{title}</button>)}</div>{loading ? <p className="text-sm text-gray-400">Loading requests…</p> : loaded && (requests.length ? <div className="grid gap-3 lg:grid-cols-2">{requests.map((request) => <article key={request._id} className="rounded-2xl border border-white/10 bg-[#13091d] p-5"><div className="flex justify-between gap-3"><div><h3 className="font-semibold">{request.product?.name || "Archived product"}</h3><p className="mt-1 text-sm text-gray-400">{request.product?.sku && <span>SKU {request.product.sku} · </span>}On hand: {request.product?.quantityOnHand ?? "—"}{request.product?.unit ? ` ${request.product.unit}` : ""}</p><p className="mt-1 text-sm text-gray-400">{request.staff?.name || "Staff"} · requested {request.requestedQuantity} {request.product?.unit || "units"}</p><p className="mt-1 text-xs text-gray-500">Approved {request.approvedQuantity} · received {request.receivedQuantity} · {new Date(request.createdAt).toLocaleString()}</p></div><span className="h-fit rounded-full bg-purple-500/10 px-3 py-1 text-xs text-purple-200">{humanStatus(request.status)}</span></div><p className="mt-3 text-sm text-gray-300">{request.reason}</p>{request.decisionNote && <p className="mt-2 text-xs text-gray-400">Note: {request.decisionNote}</p>}<button type="button" onClick={() => void openRequest(request)} className="mt-4 rounded-lg border border-white/10 px-3 py-2 text-xs text-pink-200">Review / history</button></article>)}</div> : <p className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-gray-400">No requests in this section.</p>)}{loaded && pages.requests > 1 && <div className="flex justify-center gap-4 text-sm text-gray-400"><button type="button" disabled={requestPage <= 1} onClick={() => setRequestPage((page) => page - 1)} className="disabled:opacity-40">Previous</button><span>Page {requestPage} of {pages.requests}</span><button type="button" disabled={requestPage >= pages.requests} onClick={() => setRequestPage((page) => page + 1)} className="disabled:opacity-40">Next</button></div>}</div>}
    {section === "Low-stock reports" && <div className="space-y-4"><div className="flex flex-wrap gap-2">{[["", "All types"], ["LOW_STOCK", "Low-stock reports"], ["OUT_OF_STOCK", "Out-of-stock reports"]].map(([value, title]) => <button key={value || "all-types"} type="button" onClick={() => { setReportType(value); setReportPage(1); }} className={`rounded-full border px-3 py-1.5 text-xs ${reportType === value ? "border-pink-400/40 bg-pink-500/10 text-pink-200" : "border-white/10 text-gray-400"}`}>{title}</button>)}{[["", "All statuses"], ...["OPEN", "ACKNOWLEDGED", "RESOLVED", "DISMISSED"].map((status) => [status, humanStatus(status)])].map(([value, title]) => <button key={value || "all-status"} type="button" onClick={() => { setReportStatus(value); setReportPage(1); }} className={`rounded-full border px-3 py-1.5 text-xs ${reportStatus === value ? "border-purple-400/40 bg-purple-500/10 text-purple-200" : "border-white/10 text-gray-400"}`}>{title}</button>)}</div>{loading ? <p className="text-sm text-gray-400">Loading reports…</p> : loaded && (reports.length ? <div className="grid gap-3 lg:grid-cols-2">{reports.map((report) => <article key={report._id} className="rounded-2xl border border-white/10 bg-[#13091d] p-5"><div className="flex justify-between gap-3"><div><h3 className="font-semibold">{report.product?.name || "Archived product"}</h3><p className={`mt-1 text-sm ${report.reportType === "OUT_OF_STOCK" ? "text-red-300" : "text-amber-200"}`}>{humanStatus(report.reportType)} · observed {report.observedQuantity} {report.product?.unit || "units"} · threshold {report.thresholdAtReport}</p><p className="mt-1 text-xs text-gray-500">{report.staff?.name || "Staff"} · {new Date(report.reportedAt).toLocaleString()}</p></div><span className="h-fit rounded-full bg-purple-500/10 px-3 py-1 text-xs text-purple-200">{humanStatus(report.status)}</span></div>{report.note && <p className="mt-3 text-sm text-gray-300">{report.note}</p>}<button type="button" onClick={() => void openReport(report)} className="mt-4 rounded-lg border border-white/10 px-3 py-2 text-xs text-pink-200">Review / history</button></article>)}</div> : <p className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-gray-400">No reports in this section.</p>)}{loaded && pages.reports > 1 && <div className="flex justify-center gap-4 text-sm text-gray-400"><button type="button" disabled={reportPage <= 1} onClick={() => setReportPage((page) => page - 1)} className="disabled:opacity-40">Previous</button><span>Page {reportPage} of {pages.reports}</span><button type="button" disabled={reportPage >= pages.reports} onClick={() => setReportPage((page) => page + 1)} className="disabled:opacity-40">Next</button></div>}</div>}
    {section === "Notifications" && <div className="space-y-3">{loading ? <p className="text-sm text-gray-400">Loading notifications…</p> : loaded && (notifications.length ? notifications.map((notification) => <article key={notification._id} className={`rounded-2xl border p-5 ${notification.readAt ? "border-white/10 bg-[#13091d]" : "border-pink-400/25 bg-pink-500/5"}`}><div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold">{notification.title}</h3><p className="mt-1 text-sm text-gray-400">{notification.message}</p><p className="mt-2 text-xs text-gray-500">{new Date(notification.createdAt).toLocaleString()}</p></div>{!notification.readAt && <button type="button" onClick={() => void markRead(notification)} className="text-sm text-pink-200">Mark read</button>}</div></article>) : <p className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-gray-400">No inventory notifications.</p>)}</div>}

    {selectedRequest && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4"><div className="my-auto max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#13091d] p-5 sm:p-7" role="dialog" aria-modal="true" aria-labelledby="workflow-request-title"><div className="flex justify-between gap-3"><div><h2 id="workflow-request-title" className="text-xl font-semibold">{selectedRequest.request.product?.name || "Archived product"}</h2><p className="mt-1 text-sm text-gray-400">Request by {selectedRequest.request.staff?.name} · {humanStatus(selectedRequest.request.status)}</p></div><button type="button" onClick={() => setSelectedRequest(null)} aria-label="Close" className="text-2xl text-gray-400">×</button></div><div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-white/5 bg-black/20 p-4 text-sm sm:grid-cols-4"><p>Requested<strong className="mt-1 block">{selectedRequest.request.requestedQuantity}</strong></p><p>Approved<strong className="mt-1 block">{selectedRequest.request.approvedQuantity}</strong></p><p>Received<strong className="mt-1 block">{selectedRequest.request.receivedQuantity}</strong></p><p>On hand<strong className="mt-1 block">{selectedRequest.request.product?.quantityOnHand ?? "—"}</strong></p></div><p className="mt-4 text-sm text-gray-300">{selectedRequest.request.reason}</p><h3 className="mt-5 font-semibold">Request history</h3><div className="mt-2 space-y-2">{selectedRequest.events?.map((event) => <div key={event._id} className="rounded-lg border border-white/5 p-3 text-xs"><strong>{humanStatus(event.action)}</strong><span className="ml-2 text-gray-400">{event.actorUser?.name || "Account"} · {new Date(event.createdAt).toLocaleString()}</span>{event.note && <p className="mt-1 text-gray-400">{event.note}</p>}</div>)}</div>{selectedRequest.receipts?.length > 0 && <><h3 className="mt-5 font-semibold">Receipt ledger</h3><div className="mt-2 space-y-2">{selectedRequest.receipts.map((receipt) => <div key={receipt._id} className="flex justify-between rounded-lg border border-white/5 p-3 text-xs"><span>{receipt.quantity} received · {receipt.reason}</span><span className="text-gray-400">{new Date(receipt.createdAt).toLocaleString()}</span></div>)}</div></>}
      {error && <p role="alert" className="mt-4 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-200">{error}</p>}
      {selectedRequest.request.status === "PENDING" && <div className="mt-6 space-y-3 border-t border-white/10 pt-5"><h3 className="font-semibold">Owner decision</h3><label className={label}>Approve quantity<input className={field} type="number" min="1" max={selectedRequest.request.requestedQuantity} step="1" value={decisionQuantity} onChange={(event) => setDecisionQuantity(event.target.value)} /></label><label className={label}>Decision note (required for rejection)<textarea className={field} rows="2" maxLength="500" value={ownerNote} onChange={(event) => setOwnerNote(event.target.value)} /></label><div className="flex flex-wrap gap-2"><button type="button" disabled={saving} onClick={() => void decide("APPROVE")} className="rounded-lg bg-gradient-to-r from-pink-600 to-purple-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">Approve / partially approve</button><button type="button" disabled={saving} onClick={() => void decide("REJECT")} className="rounded-lg border border-red-500/30 px-4 py-2 text-sm text-red-200 disabled:opacity-50">Reject</button><button type="button" disabled={saving} onClick={() => void cancelRequest()} className="rounded-lg border border-white/10 px-4 py-2 text-sm disabled:opacity-50">Cancel</button></div></div>}
      {["APPROVED", "PARTIALLY_APPROVED", "PARTIALLY_FULFILLED"].includes(selectedRequest.request.status) && <form onSubmit={recordReceipt} className="mt-6 space-y-3 border-t border-white/10 pt-5"><h3 className="font-semibold">Record actual receipt</h3><p className="text-xs text-gray-500">Remaining approved quantity: {selectedRequest.request.approvedQuantity - selectedRequest.request.receivedQuantity}. Recording a receipt updates on-hand stock and adds a ledger entry.</p><label className={label}>Received quantity<input className={field} type="number" min="1" max={selectedRequest.request.approvedQuantity - selectedRequest.request.receivedQuantity} step="1" value={receiptForm.quantity} onChange={(event) => setReceiptForm((current) => ({ ...current, quantity: event.target.value }))} required /></label><label className={label}>Reason<input className={field} maxLength="300" value={receiptForm.reason} onChange={(event) => setReceiptForm((current) => ({ ...current, reason: event.target.value }))} required /></label><label className={label}>Supplier (optional)<CustomSelect className={field} disabled={supplierResource.status !== "success"} value={receiptForm.supplier} onChange={(event) => setReceiptForm((current) => ({ ...current, supplier: event.target.value }))}><option value="">No supplier</option>{suppliers.map((supplier) => <option key={supplier._id} value={supplier._id}>{supplier.name}</option>)}</CustomSelect></label>{supplierResource.error && <p className="text-xs text-red-200" role="status">{workflowErrorText(supplierResource.error)} <button type="button" onClick={supplierResource.refresh} className="underline">Retry suppliers</button></p>}<label className={label}>Reference<input className={field} maxLength="120" value={receiptForm.reference} onChange={(event) => setReceiptForm((current) => ({ ...current, reference: event.target.value }))} /></label><label className={label}>Notes<textarea className={field} rows="2" maxLength="500" value={receiptForm.notes} onChange={(event) => setReceiptForm((current) => ({ ...current, notes: event.target.value }))} /></label><div className="flex flex-wrap gap-2"><button type="submit" disabled={saving} className="rounded-lg bg-gradient-to-r from-pink-600 to-purple-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">{saving ? "Recording…" : "Record receipt"}</button><button type="button" disabled={saving} onClick={() => void cancelRequest()} className="rounded-lg border border-white/10 px-4 py-2 text-sm">Cancel remaining request</button></div></form>}</div></div>}
    {selectedReport && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4"><div className="my-auto max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/10 bg-[#13091d] p-6" role="dialog" aria-modal="true" aria-labelledby="workflow-report-title"><div className="flex justify-between"><div><h2 id="workflow-report-title" className="text-xl font-semibold">{selectedReport.report.product?.name || "Archived product"} · {humanStatus(selectedReport.report.reportType)}</h2><p className="mt-1 text-sm text-gray-400">Reported by {selectedReport.report.staff?.name} · observed {selectedReport.report.observedQuantity}, threshold {selectedReport.report.thresholdAtReport}</p></div><button type="button" onClick={() => setSelectedReport(null)} aria-label="Close" className="text-2xl text-gray-400">×</button></div>{selectedReport.report.note && <p className="mt-4 text-sm text-gray-300">{selectedReport.report.note}</p>}{error && <p role="alert" className="mt-4 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-200">{error}</p>}<h3 className="mt-5 font-semibold">Report history</h3><div className="mt-2 space-y-2">{selectedReport.events?.map((event) => <div key={event._id} className="rounded-lg border border-white/5 p-3 text-xs"><strong>{humanStatus(event.action)}</strong><span className="ml-2 text-gray-400">{event.actorUser?.name || "Account"} · {new Date(event.createdAt).toLocaleString()}</span>{event.note && <p className="mt-1 text-gray-400">{event.note}</p>}</div>)}</div>{["OPEN", "ACKNOWLEDGED"].includes(selectedReport.report.status) && <div className="mt-5 space-y-3"><label className={label}>Owner note<textarea className={field} rows="2" value={ownerNote} onChange={(event) => setOwnerNote(event.target.value)} /></label><div className="flex flex-wrap gap-2">{selectedReport.report.status === "OPEN" && <button type="button" disabled={saving} onClick={() => void updateReport("ACKNOWLEDGE")} className="rounded-lg border border-white/10 px-3 py-2 text-sm">Acknowledge</button>}<button type="button" disabled={saving} onClick={() => void updateReport("RESOLVE")} className="rounded-lg bg-gradient-to-r from-pink-600 to-purple-600 px-3 py-2 text-sm">Resolve</button><button type="button" disabled={saving} onClick={() => void updateReport("DISMISS")} className="rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-200">Dismiss</button></div></div>}</div></div>}
  </section>;
}

export default InventoryWorkflowManagement;
