import CustomSelect from "./ui/CustomSelect.jsx";
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import api, { ensureCsrfToken } from "../api/axios";
import { useInventoryResource, workflowErrorText } from "./workflowResource";
import NotificationPreferences from "./NotificationPreferences";

const field = "mt-1 w-full rounded-xl border border-white/10 bg-[#0d0613] px-3 py-2.5 text-sm text-white outline-none focus:border-pink-400/60";
const label = "block text-sm text-gray-300";
const humanStatus = (status) => String(status || "").replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
const PRODUCTS_PER_PAGE = 20;
const API_PRODUCT_LIMIT = 100;
const productSearchFields = ["name", "sku", "category", "brand"];
const notificationFilters = [
  ["all", "All"], ["unread", "Unread"], ["appointments", "Bookings"], ["inventory", "Inventory"], ["security", "Security"],
];

function notificationCategory(notification) {
  const category = String(notification.category || "").toLowerCase();
  if (["appointments", "inventory", "security"].includes(category)) return category;
  if (String(notification.type || "").startsWith("APPOINTMENT_")) return "appointments";
  if (String(notification.type || "").startsWith("SECURITY_")) return "security";
  return "inventory";
}

function notificationDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  const now = new Date();
  const day = (item) => new Date(item.getFullYear(), item.getMonth(), item.getDate()).getTime();
  const dayDelta = Math.round((day(date) - day(now)) / 86_400_000);
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  if (dayDelta === 0) return `Today at ${time}`;
  if (dayDelta === 1) return `Tomorrow at ${time}`;
  const dateText = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date);
  return `${dateText} · ${time}`;
}

function relativeNotificationTime(value) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return "Time unavailable";
  const seconds = Math.round((timestamp - Date.now()) / 1000);
  const [unit, amount] = Math.abs(seconds) < 60 ? ["second", seconds]
    : Math.abs(seconds) < 3600 ? ["minute", Math.round(seconds / 60)]
      : Math.abs(seconds) < 86_400 ? ["hour", Math.round(seconds / 3600)]
        : ["day", Math.round(seconds / 86_400)];
  return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(amount, unit);
}

function NotificationCategoryIcon({ category }) {
  const shape = category === "appointments"
    ? <><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17M8 13h3M8 16h3" /></>
    : category === "security"
      ? <><path d="M12 3 19 6v5c0 4.6-2.9 7.8-7 10-4.1-2.2-7-5.4-7-10V6l7-3Z" /><path d="m9 12 2 2 4-4" /></>
      : <><path d="m4 7 8-4 8 4-8 4-8-4Z" /><path d="M4 7v10l8 4 8-4V7M12 11v10M8 5l8 4" /></>;
  const color = category === "appointments" ? "text-sky-200 bg-sky-400/[0.09] border-sky-300/10"
    : category === "security" ? "text-violet-200 bg-violet-400/[0.1] border-violet-300/10"
      : "text-fuchsia-200 bg-fuchsia-400/[0.09] border-fuchsia-300/10";
  return <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl border ${color}`}>
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">{shape}</svg>
  </span>;
}

function RefreshIcon({ spinning = false }) {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className={`h-4 w-4 ${spinning ? "animate-spin" : ""}`}><path d="M16.2 8a6.4 6.4 0 0 0-11-2L3.5 7.7M3.5 4.5v3.2h3.2M3.8 12a6.4 6.4 0 0 0 11 2l1.7-1.7m0 3.2v-3.2h-3.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

async function loadProducts(signal) {
  const products = new Map();
  let pageCount = 1;
  for (let page = 1; page <= pageCount; page++) {
    const { data } = await api.get("/staff/me/inventory/products", { params: { page, limit: API_PRODUCT_LIMIT }, signal });
    if (data?.success !== true || !Array.isArray(data.products)) {
      throw new Error(data?.message || "Invalid available products response.");
    }
    for (const product of data.products) products.set(product._id, product);
    pageCount = data.pagination?.pages || 1;
  }
  return { data: { products: [...products.values()] } };
}

async function loadCollection(path, fieldName, config) {
  const response = await api.get(path, config);
  if (response.data?.success !== true || !Array.isArray(response.data[fieldName])) {
    throw new Error(response.data?.message || "The server returned an invalid response.");
  }
  return response;
}

const loadEmptyCollection = async () => ({ data: {} });

function StaffInventorySection({ ref, notificationsOnly = false, stockOnly = false, onUnreadCountChange, children }) {
  const [toolsOpen, setToolsOpen] = useState(false);
  const [section, setSection] = useState(notificationsOnly ? "Notifications" : "Available stock");
  const [productSearch, setProductSearch] = useState("");
  const [productPage, setProductPage] = useState(1);
  const [requestPage, setRequestPage] = useState(1);
  const [reportPage, setReportPage] = useState(1);
  const [notificationFilter, setNotificationFilter] = useState("all");
  const [productId, setProductId] = useState("");
  const [reportProductId, setReportProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [reportNote, setReportNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const requestKey = useRef(null);
  const requestInFlight = useRef(false);
  const reportKey = useRef(null);

  const loadRequests = useCallback((signal) => loadCollection("/staff/me/stock-requests", "requests", {
    params: { page: requestPage, limit: 20 }, signal,
  }), [requestPage]);
  const loadReports = useCallback((signal) => loadCollection("/staff/me/stock-reports", "reports", {
    params: { page: reportPage, limit: 20 }, signal,
  }), [reportPage]);
  const loadNotifications = useCallback((signal) => loadCollection("/staff/me/notifications", "notifications", {
    params: { limit: 50 }, signal,
  }), []);

  const productResource = useInventoryResource(notificationsOnly ? loadEmptyCollection : loadProducts);
  const requestResource = useInventoryResource(notificationsOnly ? loadEmptyCollection : loadRequests);
  const reportResource = useInventoryResource(notificationsOnly ? loadEmptyCollection : loadReports);
  const notificationResource = useInventoryResource(stockOnly ? loadEmptyCollection : loadNotifications);
  const products = productResource.data?.products || [];
  const query = productSearch.trim().toLowerCase();
  const matchingProducts = products.filter((product) => productSearchFields.some((key) => product[key]?.toLowerCase().includes(query)));
  const productPages = Math.max(1, Math.ceil(matchingProducts.length / PRODUCTS_PER_PAGE));
  const currentProductPage = Math.min(productPage, productPages);
  const firstProduct = (currentProductPage - 1) * PRODUCTS_PER_PAGE;
  const visibleProducts = matchingProducts.slice(firstProduct, firstProduct + PRODUCTS_PER_PAGE);
  const { refresh: refreshRequests } = requestResource;
  const { refresh: refreshNotifications } = notificationResource;
  useImperativeHandle(ref, () => ({ refresh: refreshNotifications }), [refreshNotifications]);

  useEffect(() => {
    const refreshOnFocus = () => { refreshRequests(); refreshNotifications(); };
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [refreshRequests, refreshNotifications]);

  const requests = requestResource.data?.requests || [];
  const reports = reportResource.data?.reports || [];
  const notifications = notificationResource.data?.notifications || [];
  const unreadCount = notificationResource.data?.unreadCount || 0;

  useEffect(() => {
    if (notificationsOnly) onUnreadCountChange?.(unreadCount);
  }, [notificationsOnly, onUnreadCountChange, unreadCount]);

  const refresh = () => {
    setError("");
    productResource.refresh();
    requestResource.refresh();
    reportResource.refresh();
    notificationResource.refresh();
  };

  const submitRequest = async (event) => {
    event.preventDefault();
    if (requestInFlight.current) return;
    setError(""); setFeedback("");
    const selectedProduct = products.find((item) => item._id === productId);
    const amount = Number(quantity);
    if (!selectedProduct || !Number.isSafeInteger(amount) || amount < 1 || !reason.trim()) {
      setError("Choose a product, enter a positive whole-number quantity, and provide a reason."); return;
    }
    const signature = `${productId}:${amount}:${reason.trim()}`;
    if (requestKey.current?.signature !== signature) requestKey.current = { signature, key: crypto.randomUUID() };
    requestInFlight.current = true;
    setSaving(true);
    try {
      const response = await api.post("/staff/me/stock-requests", { productId, quantity: amount, reason: reason.trim(), idempotencyKey: requestKey.current.key });
      if (!response.data?.success) throw new Error(response.data?.message || "The server did not confirm the stock request.");
      requestKey.current = null; setReason(""); setQuantity("1");
      setFeedback(response.data.alreadyApplied ? "This stock request was already submitted." : "Stock request submitted to the salon owner.");
      setRequestPage(1);
      refreshRequests();
      setSection("My requests");
    } catch (submitError) { setError(workflowErrorText(submitError)); }
    finally { requestInFlight.current = false; setSaving(false); }
  };

  const submitReport = async (event) => {
    event.preventDefault(); setError(""); setFeedback("");
    const selectedProduct = products.find((item) => item._id === reportProductId);
    if (!selectedProduct || !["LOW_STOCK", "OUT_OF_STOCK"].includes(selectedProduct.stockStatus)) {
      setError("Select a product that is currently at or below its low-stock threshold."); return;
    }
    const signature = `${reportProductId}:${reportNote.trim()}`;
    if (reportKey.current?.signature !== signature) reportKey.current = { signature, key: crypto.randomUUID() };
    setSaving(true);
    try {
      const response = await api.post("/staff/me/stock-reports", { productId: reportProductId, note: reportNote.trim(), idempotencyKey: reportKey.current.key });
      if (!response.data?.success) throw new Error("The server did not confirm the stock report.");
      reportKey.current = null; setReportNote(""); setFeedback("Stock report submitted to the salon owner."); reportResource.refresh();
    } catch (submitError) { setError(workflowErrorText(submitError)); }
    finally { setSaving(false); }
  };

  const cancelRequest = async (request) => {
    if (saving) return;
    setSaving(true); setError(""); setFeedback("");
    try {
      const response = await api.post(`/staff/me/stock-requests/${request._id}/cancel`, { note: "Cancelled by staff member." });
      if (!response.data?.success) throw new Error("The server did not confirm cancellation.");
      setFeedback("Pending request cancelled."); requestResource.refresh();
    } catch (cancelError) { setError(workflowErrorText(cancelError)); }
    finally { setSaving(false); }
  };

  const markRead = async (notification) => {
    try {
      await ensureCsrfToken();
      await api.patch(`/staff/me/notifications/${notification._id}/read`);
      notificationResource.refresh();
    }
    catch (readError) { setError(workflowErrorText(readError)); }
  };

  const sections = {
    "Available stock": { resource: productResource, loadError: "Unable to load available products." },
    "My requests": { resource: requestResource, loadError: "Unable to load stock requests." },
    "My reports": { resource: reportResource, loadError: "Unable to load stock reports." },
    Notifications: { resource: notificationResource, loadError: notificationsOnly
      ? "Unable to load notifications." : "Unable to load inventory notifications." },
  };
  const { resource: activeResource, loadError } = sections[section];
  const loading = activeResource.status === "loading";
  const loaded = activeResource.status === "success";
  const pages = activeResource.data?.pagination?.pages || 1;
  const loadDetail = activeResource.error ? workflowErrorText(activeResource.error) : "";
  const visibleNotifications = notifications.filter((notification) => {
    if (notificationFilter === "unread") return !notification.readAt;
    if (notificationFilter === "all") return true;
    return notificationCategory(notification) === notificationFilter;
  });

  if (notificationsOnly) {
    return <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.07] bg-gradient-to-r from-[#190d24] via-[#160b20] to-[#110818] px-5 py-4 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl border border-fuchsia-300/10 bg-fuchsia-400/[0.08] text-fuchsia-200"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Zm-8 12h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
          <div><h2 className="text-lg font-semibold tracking-tight">Notifications</h2><p className="mt-0.5 text-xs text-slate-400">Updates for your staff workspace</p></div>
          {unreadCount > 0 && <span className="rounded-full border border-fuchsia-300/15 bg-fuchsia-400/[0.08] px-2.5 py-1 text-xs font-medium text-fuchsia-200">{unreadCount} unread</span>}
        </div>
        <button type="button" onClick={refresh} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.025] px-3.5 py-2 text-sm font-medium text-slate-200 transition-all duration-200 hover:border-fuchsia-300/25 hover:bg-fuchsia-400/[0.06] hover:text-white disabled:cursor-wait disabled:opacity-60" aria-label="Refresh notifications">
          <RefreshIcon spinning={loading} /> <span>Refresh</span>
        </button>
      </div>

      {error && error !== loadDetail && <p role="alert" className="rounded-xl border border-red-500/20 bg-red-500/[0.06] p-4 text-sm text-red-200">{error}</p>}
      {activeResource.status === "error" && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-400/15 bg-rose-400/[0.05] p-4 text-sm text-rose-200"><p role="alert">{loadDetail === loadError ? loadDetail : `${loadError} ${loadDetail}`}</p><button type="button" onClick={activeResource.refresh} className="rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-100 transition hover:bg-white/[0.04]">Retry</button></div>}
      {feedback && <p role="status" className="rounded-xl border border-emerald-400/15 bg-emerald-400/[0.05] p-4 text-sm text-emerald-200">{feedback}</p>}

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(290px,0.95fr)] xl:gap-6">
        <section aria-labelledby="notification-feed-title" className="min-w-0 rounded-2xl border border-white/[0.07] bg-[#12091b]/90 p-4 sm:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div><p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-violet-300/80">Your activity</p><h3 id="notification-feed-title" className="mt-1 text-xl font-semibold tracking-tight">Notification feed</h3></div>
            <span className="text-xs text-slate-500">{notifications.length} {notifications.length === 1 ? "update" : "updates"}</span>
          </div>

          <div className="mt-5 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Filter notifications">
            {notificationFilters.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={notificationFilter === key} onClick={() => setNotificationFilter(key)} className={`shrink-0 rounded-full border px-3.5 py-2 text-xs font-medium transition-all duration-200 ${notificationFilter === key ? "border-violet-300/25 bg-gradient-to-r from-violet-500/20 to-fuchsia-500/15 text-violet-100 shadow-[0_4px_18px_rgba(139,92,246,0.1)]" : "border-white/[0.07] bg-white/[0.015] text-slate-400 hover:border-white/15 hover:text-slate-200"}`}>{label}</button>)}
          </div>

          {children && notificationFilter === "inventory" && (
            <div className="mt-4">
              <button type="button" aria-expanded={toolsOpen} onClick={() => setToolsOpen(open => !open)}
                className="rounded-xl border border-white/10 px-4 py-2 text-sm text-fuchsia-100 hover:bg-fuchsia-300/10">
                {toolsOpen ? "Hide inventory tools" : "Open inventory tools"}
              </button>
              {toolsOpen && <div className="mt-4">{children}</div>}
            </div>
          )}
          {loading && !notifications.length ? <div role="status" className="mt-5 flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.015] p-5 text-sm text-slate-400"><span className="h-4 w-4 animate-spin rounded-full border-2 border-violet-300/20 border-t-violet-300" />Loading your notifications…</div>
            : visibleNotifications.length ? <div className="mt-4 space-y-3">
              {visibleNotifications.map((notification) => {
                const category = notificationCategory(notification);
                const fullDate = new Date(notification.createdAt);
                const status = typeof notification.status === "string" && notification.status.trim() ? humanStatus(notification.status) : "";
                return <article key={notification._id} className={`group relative overflow-hidden rounded-2xl border bg-gradient-to-br from-[#1a1023] to-[#140b1c] p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-violet-300/20 hover:shadow-[0_14px_30px_rgba(0,0,0,0.2)] sm:p-5 ${notification.readAt ? "border-white/[0.07]" : "border-violet-300/[0.16]"}`}>
                  {!notification.readAt && <span aria-hidden="true" className="absolute inset-y-4 left-0 w-0.5 rounded-r-full bg-gradient-to-b from-violet-300 to-fuchsia-400" />}
                  <div className="flex items-start gap-3.5 sm:gap-4">
                    <NotificationCategoryIcon category={category} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="min-w-0 flex-1 text-sm font-semibold leading-6 text-white sm:text-[15px]">{notification.title}</h4>
                        {!notification.readAt && <span className="h-2 w-2 shrink-0 rounded-full bg-violet-300 shadow-[0_0_12px_rgba(196,181,253,0.65)]" aria-label="Unread" />}
                        {status && <span className="rounded-full border border-violet-300/10 bg-violet-300/[0.07] px-2.5 py-1 text-[10px] font-medium text-violet-200">{status}</span>}
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6 text-slate-400">{notification.message}</p>
                      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                        <time dateTime={notification.createdAt} title={Number.isNaN(fullDate.getTime()) ? "Date unavailable" : fullDate.toLocaleString()} className="text-xs font-medium text-slate-300">{notificationDate(notification.createdAt)}</time>
                        <span aria-hidden="true" className="h-1 w-1 rounded-full bg-slate-600" />
                        <time dateTime={notification.createdAt} title={Number.isNaN(fullDate.getTime()) ? "Date unavailable" : fullDate.toLocaleString()} className="text-xs text-slate-500">{relativeNotificationTime(notification.createdAt)}</time>
                        {!notification.readAt && <button type="button" onClick={() => void markRead(notification)} className="ml-auto rounded-lg px-2.5 py-1.5 text-xs font-medium text-violet-200 transition hover:bg-violet-300/[0.08] hover:text-white">Mark read</button>}
                      </div>
                    </div>
                  </div>
                </article>;
              })}
            </div> : loaded ? <div className="mt-4 rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.012] px-6 py-12 text-center">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-violet-300/10 bg-violet-300/[0.06] text-violet-200"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-6 w-6"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Zm-8 12h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
              <h4 className="mt-4 text-sm font-semibold text-slate-100">{notificationFilter === "all" ? "You’re all caught up" : `No ${notificationFilters.find(([key]) => key === notificationFilter)?.[1].toLowerCase()} updates`}</h4>
              <p className="mx-auto mt-1.5 max-w-xs text-xs leading-5 text-slate-500">{notificationFilter === "all" ? "New bookings and workspace updates will appear here." : "Try another filter to see more activity."}</p>
            </div> : null}
        </section>

        <NotificationPreferences />
      </div>
    </section>;
  }

  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      {notificationsOnly ? <h2 className="text-lg font-semibold">Notifications{unreadCount > 0 && ` · ${unreadCount} new`}</h2>
      : <div><p className="text-sm text-gray-400">Request supplies and report stock concerns. Only safe stock information is shown.</p>
        <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Staff inventory sections">{Object.keys(sections).filter(item => !stockOnly || item !== "Notifications").map((item) => <button key={item} type="button" role="tab" aria-selected={section === item} onClick={() => { setSection(item); if (item === "My requests" || item === "Notifications") sections[item].resource.refresh(); }} className={`rounded-full border px-3 py-2 text-sm ${section === item ? "border-pink-400/50 bg-pink-500/15 text-pink-200" : "border-white/10 text-gray-400"}`}>{item}{item === "Notifications" && unreadCount > 0 ? ` · ${unreadCount} new` : ""}</button>)}</div>
      </div>}
      <button type="button" onClick={refresh} disabled={loading} className="rounded-xl border border-white/10 px-4 py-2 text-sm disabled:opacity-50">{loading ? "Refreshing…" : "Refresh"}</button>
    </div>
    {error && error !== loadDetail && <p role="alert" className="rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-200">{error}</p>}
    {activeResource.status === "error" && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-200">
      <p role="alert">{loadDetail === loadError ? loadDetail : `${loadError} ${loadDetail}`}</p>
      <button type="button" onClick={activeResource.refresh} className="rounded-xl border border-white/10 px-4 py-2 text-sm">Retry</button>
    </div>}
    {feedback && <p role="status" className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-emerald-200">{feedback}</p>}
    {section === "Available stock" && <div className="grid gap-5 xl:grid-cols-[1fr_0.8fr]">
      <div className="rounded-2xl border border-white/10 bg-[#13091d] p-5"><h2 className="text-lg font-semibold">Available products</h2><input aria-label="Search products" className={`${field} mt-3`} value={productSearch} onChange={(event) => { setProductSearch(event.target.value); setProductPage(1); }} placeholder="Search name, SKU, category" />{loading && !visibleProducts.length ? <p className="mt-4 text-sm text-gray-400">Loading stock…</p> : (visibleProducts.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2">{visibleProducts.map((product) => <article key={product._id} className="rounded-xl border border-white/10 bg-black/20 p-4"><div className="flex justify-between gap-3"><div><h3 className="font-medium">{product.name}</h3><p className="mt-1 text-xs text-gray-500">{product.category}{product.sku ? ` · ${product.sku}` : ""}</p></div><span className={`h-fit rounded-full px-2.5 py-1 text-xs ${product.stockStatus === "OUT_OF_STOCK" ? "bg-red-500/10 text-red-300" : product.stockStatus === "LOW_STOCK" ? "bg-amber-500/10 text-amber-200" : "bg-emerald-500/10 text-emerald-200"}`}>{humanStatus(product.stockStatus)}</span></div><p className="mt-4 text-sm text-gray-300">On hand: <strong>{product.quantityOnHand} {product.unit}</strong></p><p className="mt-1 text-xs text-gray-500">Low-stock threshold: {product.lowStockThreshold} {product.unit}</p></article>)}</div> : loaded && <p className="mt-4 text-sm text-gray-400">{products.length ? "No products match your search." : "No active products are available."}</p>)}{loaded && productPages > 1 && <div className="mt-4 flex items-center justify-between text-xs text-gray-400"><button type="button" disabled={currentProductPage <= 1} onClick={() => setProductPage(currentProductPage - 1)} className="disabled:opacity-40">Previous</button><span>Page {currentProductPage} of {productPages}</span><button type="button" disabled={currentProductPage >= productPages} onClick={() => setProductPage(currentProductPage + 1)} className="disabled:opacity-40">Next</button></div>}</div>
      <div className="space-y-5">
        <form onSubmit={submitRequest} className="space-y-4 rounded-2xl border border-white/10 bg-[#13091d] p-5"><h2 className="text-lg font-semibold">Request stock</h2><label className={label}>Product<CustomSelect className={field} required value={productId} onChange={(event) => setProductId(event.target.value)}><option value="">Choose product</option>{products.map((product) => <option key={product._id} value={product._id}>{product.name} · {product.quantityOnHand} {product.unit} on hand</option>)}</CustomSelect></label><label className={label}>Quantity<input className={field} type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></label><label className={label}>Reason<textarea className={field} rows="2" maxLength="500" value={reason} onChange={(event) => setReason(event.target.value)} required /></label><button type="submit" disabled={saving} className="rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-4 py-2.5 text-sm font-semibold disabled:opacity-50">{saving ? "Submitting…" : "Request stock"}</button></form>
        <form onSubmit={submitReport} className="space-y-4 rounded-2xl border border-white/10 bg-[#13091d] p-5"><h2 className="text-lg font-semibold">Report low stock</h2><label className={label}>Product<CustomSelect className={field} required value={reportProductId} onChange={(event) => setReportProductId(event.target.value)}><option value="">Choose low-stock product</option>{products.filter((product) => product.stockStatus !== "IN_STOCK").map((product) => <option key={product._id} value={product._id}>{product.name} · {product.quantityOnHand} {product.unit}</option>)}</CustomSelect></label><label className={label}>Note (optional)<textarea className={field} rows="2" maxLength="500" value={reportNote} onChange={(event) => setReportNote(event.target.value)} /></label><button type="submit" disabled={saving} className="rounded-xl border border-pink-400/30 px-4 py-2.5 text-sm text-pink-200 disabled:opacity-50">{saving ? "Submitting…" : "Report stock level"}</button></form>
      </div>
    </div>}
    {section === "My requests" && <div className="grid gap-3">{loading && !requests.length ? <p className="text-sm text-gray-400">Loading requests…</p> : (requests.length ? requests.map((request) => <article key={request._id} className="rounded-2xl border border-white/10 bg-[#13091d] p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">{request.product?.name || "Archived product"}</h3><p className="mt-1 text-sm text-gray-400">Requested {request.requestedQuantity} {request.product?.unit || "units"}{request.approvedQuantity > 0 ? ` · approved ${request.approvedQuantity}` : ""}{request.approvedQuantity > 0 ? ` · received ${request.receivedQuantity}` : ""}</p>{["APPROVED", "PARTIALLY_APPROVED", "PARTIALLY_FULFILLED"].includes(request.status) && <p className="mt-1 text-xs text-gray-500">Remaining to receive: {request.approvedQuantity - request.receivedQuantity}</p>}<p className="mt-2 text-sm text-gray-300">{request.reason}</p>{request.decisionNote && <p className="mt-2 text-sm text-gray-400">Owner note: {request.decisionNote}</p>}</div><span className="rounded-full bg-purple-500/10 px-3 py-1 text-xs text-purple-200">{humanStatus(request.status)}</span></div>{request.status === "PENDING" && <button type="button" onClick={() => void cancelRequest(request)} disabled={saving} className="mt-4 rounded-lg border border-white/10 px-3 py-2 text-xs disabled:opacity-50">Cancel request</button>}</article>) : loaded && <p className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-gray-400">You have not submitted any stock requests.</p>)}{loaded && pages > 1 && <div className="flex justify-center gap-4 text-sm text-gray-400"><button type="button" disabled={requestPage <= 1} onClick={() => setRequestPage((page) => page - 1)} className="disabled:opacity-40">Previous</button><span>Page {requestPage} of {pages}</span><button type="button" disabled={requestPage >= pages} onClick={() => setRequestPage((page) => page + 1)} className="disabled:opacity-40">Next</button></div>}</div>}
    {section === "My reports" && <div className="grid gap-3">{loading && !reports.length ? <p className="text-sm text-gray-400">Loading reports…</p> : (reports.length ? reports.map((report) => <article key={report._id} className="rounded-2xl border border-white/10 bg-[#13091d] p-5"><div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold">{report.product?.name || "Archived product"} · {humanStatus(report.reportType)}</h3><p className="mt-1 text-sm text-gray-400">Observed {report.observedQuantity} {report.product?.unit || "units"} · threshold {report.thresholdAtReport}</p>{report.note && <p className="mt-2 text-sm text-gray-300">{report.note}</p>}{report.resolutionNote && <p className="mt-2 text-sm text-gray-400">Owner note: {report.resolutionNote}</p>}<p className="mt-2 text-xs text-gray-500">Reported {new Date(report.reportedAt).toLocaleString()}</p></div><span className="h-fit rounded-full bg-purple-500/10 px-3 py-1 text-xs text-purple-200">{humanStatus(report.status)}</span></div></article>) : loaded && <p className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-gray-400">You have not submitted any stock reports.</p>)}{loaded && pages > 1 && <div className="flex justify-center gap-4 text-sm text-gray-400"><button type="button" disabled={reportPage <= 1} onClick={() => setReportPage((page) => page - 1)} className="disabled:opacity-40">Previous</button><span>Page {reportPage} of {pages}</span><button type="button" disabled={reportPage >= pages} onClick={() => setReportPage((page) => page + 1)} className="disabled:opacity-40">Next</button></div>}</div>}
    {section === "Notifications" && <div className="space-y-4"><NotificationPreferences />{loading && !notifications.length ? <p className="text-sm text-gray-400">Loading notifications…</p> : (notifications.length ? notifications.map((notification) => <article key={notification._id} className={`rounded-2xl border p-5 ${notification.readAt ? "border-white/10 bg-[#13091d]" : "border-pink-400/25 bg-pink-500/5"}`}><div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold">{notification.title}</h3><p className="mt-1 text-sm text-gray-400">{notification.message}</p><p className="mt-2 text-xs text-gray-500">{new Date(notification.createdAt).toLocaleString()}</p></div>{!notification.readAt && <button type="button" onClick={() => void markRead(notification)} className="text-sm text-pink-200">Mark read</button>}</div></article>) : loaded && <p className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-sm text-gray-400">No notifications.</p>)}</div>}
  </section>;
}

export default StaffInventorySection;
