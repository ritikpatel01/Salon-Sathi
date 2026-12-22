import CustomDatePicker from "./ui/CustomDatePicker.jsx";
import CustomSelect from "./ui/CustomSelect.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import api from "../api/axios";
import InventoryWorkflowManagement from "./InventoryWorkflowManagement.jsx";
import { InventorySnapshot, OmittedMovementNotice } from "./reports/InventoryReport.jsx";
import { ReportFeedback } from "./reports/ReportRangeForm.jsx";
import { inventorySummaryRequest } from "./inventorySummaryFilters.js";
import { useInventoryResource } from "./workflowResource.js";

const tabs = ["Products", "Transactions", "Suppliers", "Reports", "Staff Workflow"];
const emptyProduct = { name: "", sku: "", category: "", description: "", brand: "", unit: "unit", costPrice: "", sellingPrice: "", lowStockThreshold: "0", supplier: "" };
const emptySupplier = { name: "", contactPerson: "", email: "", phone: "", address: "", notes: "" };
const errorMessage = (error, fallback) => {
  const data = error.response?.data;
  if (Array.isArray(data?.errors) && data.errors.length) {
    const details = data.errors.map((item) => item.field ? `${item.field}: ${item.message}` : item.message).join("; ");
    return `${data.message || fallback} ${details}`;
  }
  return data?.message || error.message || fallback;
};
const money = (value) => `NPR ${Number(value || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateBoundaryUtc = (date, end = false) => new Date(`${date}T${end ? "23:59:59.999" : "00:00:00"}+05:45`).toISOString();
const fieldClass = "mt-1 w-full rounded-xl border border-white/10 bg-[#0d0613] px-3 py-2.5 text-base text-white outline-none transition placeholder:text-gray-600 focus:border-pink-400/60";
const labelClass = "block text-sm text-gray-300";

function InventoryManagement({ refreshSignal = 0 }) {
  const [tab, setTab] = useState("Products");
  const [products, setProducts] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [stockAlerts, setStockAlerts] = useState([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("active");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ pages: 1, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [saving, setSaving] = useState(false);
  const [productDialog, setProductDialog] = useState(null);
  const [productForm, setProductForm] = useState(emptyProduct);
  const [productFormError, setProductFormError] = useState("");
  const productSaveInFlight = useRef(false);
  const [supplierDialog, setSupplierDialog] = useState(null);
  const [supplierForm, setSupplierForm] = useState(emptySupplier);
  const [movementDialog, setMovementDialog] = useState(null);
  const [movementForm, setMovementForm] = useState({ quantity: "", reason: "", notes: "", reference: "", supplier: "", direction: "DECREASE" });
  const movementRequestRef = useRef(null);
  const [productDetail, setProductDetail] = useState(null);
  const [transactionDetail, setTransactionDetail] = useState(null);
  const [pendingArchive, setPendingArchive] = useState(null);
  const [transactionPage, setTransactionPage] = useState(1);
  const [transactionPagination, setTransactionPagination] = useState({ pages: 1, total: 0 });
  const [transactionFilters, setTransactionFilters] = useState({ type: "", from: "", to: "", productId: "", search: "" });
  const [reportFilters, setReportFilters] = useState({ period: "30d", from: "", to: "", productId: "", category: "" });
  const [reportProducts, setReportProducts] = useState([]);
  const [supplierSearch, setSupplierSearch] = useState("");
  const [supplierStatus, setSupplierStatus] = useState("active");
  const { params: summaryParams, validationError: summaryValidationError } = useMemo(
    () => inventorySummaryRequest(tab, reportFilters), [tab, reportFilters],
  );
  const loadSummary = useCallback((signal) => summaryParams
    ? api.get("/inventory/reports/summary", { params: summaryParams, signal }) : { data: null }, [summaryParams]);
  const summary = useInventoryResource(loadSummary);
  const reloadSummary = summary.refresh;
  const report = summary.status === "success" ? summary.data?.report : null;
  const alerts = tab === "Reports" ? stockAlerts.filter((item) =>
    (!reportFilters.productId || item._id === reportFilters.productId) && (!reportFilters.category || item.category === reportFilters.category),
  ) : stockAlerts;

  const loadProducts = useCallback(async () => {
    const params = { search: search || undefined, category: category || undefined, status, lowStock: lowStockOnly ? "true" : undefined, page, limit: 20 };
    const response = await api.get("/inventory/products", { params });
    setProducts(response.data.products || []);
    setPagination(response.data.pagination || { pages: 1, total: 0 });
  }, [search, category, status, lowStockOnly, page]);

  const loadSuppliers = useCallback(async () => {
    const response = await api.get("/inventory/suppliers", { params: { status: supplierStatus, search: supplierSearch || undefined, limit: 100 } });
    setSuppliers(response.data.suppliers || []);
  }, [supplierStatus, supplierSearch]);

  const loadTransactions = useCallback(async () => {
    const params = { limit: 50, page: transactionPage, type: transactionFilters.type || undefined, productId: transactionFilters.productId || undefined, search: transactionFilters.search || undefined };
    if (transactionFilters.from) params.from = dateBoundaryUtc(transactionFilters.from);
    if (transactionFilters.to) params.to = dateBoundaryUtc(transactionFilters.to, true);
    const response = await api.get("/inventory/transactions", { params });
    setTransactions(response.data.transactions || []);
    setTransactionPagination(response.data.pagination || { pages: 1, total: 0 });
  }, [transactionFilters, transactionPage]);

  const loadDashboardData = useCallback(async () => {
    const [alertResponse, productResponse] = await Promise.all([
      api.get("/inventory/alerts/low-stock"),
      api.get("/inventory/products", { params: { limit: 100, status: "all", sort: "name" } }),
    ]);
    setStockAlerts(alertResponse.data.products || []);
    setReportProducts(productResponse.data.products || []);
  }, []);

  const refresh = useCallback(async (includeSummary = true) => {
    setLoading(true);
    setError("");
    if (includeSummary) reloadSummary();
    try {
      await Promise.all([loadProducts(), loadSuppliers(), loadTransactions(), loadDashboardData()]);
    } catch (loadError) {
      setError(errorMessage(loadError, "Unable to load inventory data."));
    } finally {
      setLoading(false);
    }
  }, [loadProducts, loadSuppliers, loadTransactions, loadDashboardData, reloadSummary]);

  useEffect(() => {
    const initialLoad = setTimeout(() => refresh(false), 0);
    return () => clearTimeout(initialLoad);
  }, [refresh]);

  useEffect(() => {
    if (refreshSignal <= 0) return undefined;
    const refreshTimer = setTimeout(() => { void refresh(); }, 0);
    return () => clearTimeout(refreshTimer);
  }, [refreshSignal, refresh]);

  const categories = useMemo(() => Array.from(new Set(products.map((product) => product.category))).sort(), [products]);

  const saveProduct = async (event) => {
    event.preventDefault();
    if (productSaveInFlight.current) return;
    const body = {
      ...productForm,
      costPrice: productForm.costPrice.trim() === "" ? Number.NaN : Number(productForm.costPrice),
      sellingPrice: productForm.sellingPrice.trim() === "" ? Number.NaN : Number(productForm.sellingPrice),
      lowStockThreshold: productForm.lowStockThreshold.trim() === "" ? Number.NaN : Number(productForm.lowStockThreshold),
      supplier: productForm.supplier || null,
    };
    const validationErrors = [];
    if (!body.name.trim() || body.name.trim().length > 120) validationErrors.push("Product name is required and must be 120 characters or fewer.");
    if (!body.category.trim() || body.category.trim().length > 80) validationErrors.push("Category is required and must be 80 characters or fewer.");
    if (!body.unit.trim() || body.unit.trim().length > 32) validationErrors.push("Unit is required and must be 32 characters or fewer.");
    if (body.sku.trim().length > 64) validationErrors.push("SKU must be 64 characters or fewer.");
    if (body.brand.trim().length > 100) validationErrors.push("Brand must be 100 characters or fewer.");
    if (body.description.trim().length > 1000) validationErrors.push("Description must be 1,000 characters or fewer.");
    for (const field of ["costPrice", "sellingPrice"]) {
      if (!Number.isFinite(body[field]) || body[field] < 0 || body[field] > 99999999 || Math.abs(body[field] * 100 - Math.round(body[field] * 100)) >= 1e-7) {
        validationErrors.push(`${field === "costPrice" ? "Cost price" : "Selling price"} must be a nonnegative amount with at most two decimal places.`);
      }
    }
    if (!Number.isSafeInteger(body.lowStockThreshold) || body.lowStockThreshold < 0) validationErrors.push("Low-stock threshold must be a nonnegative whole number.");
    if (validationErrors.length) {
      setProductFormError(validationErrors.join(" "));
      return;
    }

    productSaveInFlight.current = true;
    setSaving(true); setError(""); setFeedback(""); setProductFormError("");
    try {
      const response = productDialog?.product
        ? await api.put(`/inventory/products/${productDialog.product._id}`, body)
        : await api.post("/inventory/products", body);
      if (response.data?.success !== true) throw new Error(response.data?.message || "The server did not confirm the product save.");
      setProductDialog(null); setFeedback(productDialog?.product ? "Product updated." : "Product created. Record opening stock with Stock in.");
      await refresh();
    } catch (saveError) { setProductFormError(errorMessage(saveError, "Unable to save product.")); }
    finally { productSaveInFlight.current = false; setSaving(false); }
  };

  const openProduct = (product = null) => {
    setProductFormError("");
    setProductForm(product ? {
      name: product.name, sku: product.sku || "", category: product.category, description: product.description || "", brand: product.brand || "", unit: product.unit,
      costPrice: String(product.costPrice), sellingPrice: String(product.sellingPrice), lowStockThreshold: String(product.lowStockThreshold), supplier: product.supplier?._id || product.supplier || "",
    } : emptyProduct);
    setProductDialog({ product });
  };

  const archiveProduct = async (product) => {
    setPendingArchive({ kind: "product", record: product });
  };

  const saveSupplier = async (event) => {
    event.preventDefault(); setSaving(true); setError("");
    try {
      if (supplierDialog?.supplier) await api.put(`/inventory/suppliers/${supplierDialog.supplier._id}`, supplierForm);
      else await api.post("/inventory/suppliers", supplierForm);
      setSupplierDialog(null); setFeedback("Supplier saved."); await refresh();
    } catch (saveError) { setError(errorMessage(saveError, "Unable to save supplier.")); }
    finally { setSaving(false); }
  };

  const openSupplier = (supplier = null) => {
    setSupplierForm(supplier ? { name: supplier.name, contactPerson: supplier.contactPerson || "", email: supplier.email || "", phone: supplier.phone || "", address: supplier.address || "", notes: supplier.notes || "" } : emptySupplier);
    setSupplierDialog({ supplier });
  };

  const archiveSupplier = async (supplier) => {
    setPendingArchive({ kind: "supplier", record: supplier });
  };

  const confirmArchive = async () => {
    if (!pendingArchive) return;
    const { kind, record } = pendingArchive;
    setSaving(true); setError("");
    try {
      await api.patch(`/inventory/${kind === "product" ? "products" : "suppliers"}/${record._id}/archive`);
      setPendingArchive(null);
      setFeedback(`${kind === "product" ? "Product" : "Supplier"} archived; transaction history retained.`);
      await refresh();
    } catch (archiveError) { setError(errorMessage(archiveError, "Unable to archive this record.")); }
    finally { setSaving(false); }
  };

  const openMovement = (product, type) => {
    movementRequestRef.current = null;
    setMovementForm({ quantity: "", reason: "", notes: "", reference: "", supplier: "", direction: "DECREASE" });
    setMovementDialog({ product, type });
  };

  const saveMovement = async (event) => {
    event.preventDefault(); setSaving(true); setError("");
    const body = {
      productId: movementDialog.product._id,
      type: movementDialog.type,
      quantity: Number(movementForm.quantity),
      reason: movementForm.reason,
      notes: movementForm.notes,
      reference: movementForm.reference,
      ...(movementForm.supplier && movementDialog.type === "STOCK_IN" ? { supplier: movementForm.supplier } : {}),
      ...(movementDialog.type === "ADJUSTMENT" ? { direction: movementForm.direction } : {}),
    };
    const signature = JSON.stringify(body);
    if (movementRequestRef.current?.signature !== signature) movementRequestRef.current = { signature, key: crypto.randomUUID() };
    body.idempotencyKey = movementRequestRef.current.key;
    try {
      await api.post("/inventory/transactions", body);
      movementRequestRef.current = null;
      setMovementDialog(null); setFeedback("Stock movement recorded."); await refresh();
    } catch (saveError) { setError(errorMessage(saveError, "Unable to record stock movement.")); }
    finally { setSaving(false); }
  };

  const openStockIn = (product) => openMovement(product, "STOCK_IN");
  const openStockOut = (product) => openMovement(product, "STOCK_OUT");

  const viewProduct = async (product) => {
    setError("");
    try {
      const response = await api.get(`/inventory/products/${product._id}`);
      setProductDetail(response.data);
    } catch (detailError) { setError(errorMessage(detailError, "Unable to load product details.")); }
  };

  const viewTransaction = async (transaction) => {
    try {
      const response = await api.get(`/inventory/transactions/${transaction._id}`);
      setTransactionDetail(response.data.transaction);
    } catch (detailError) { setError(errorMessage(detailError, "Unable to load transaction details.")); }
  };

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-gray-400">Salon-scoped products, stock movements, suppliers, and reports.</p>
          <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Inventory sections">
            {tabs.map((item) => <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => setTab(item)} className={`rounded-full border px-4 py-2 text-sm transition ${tab === item ? "border-pink-400/50 bg-pink-500/15 text-pink-200" : "border-white/10 text-gray-400 hover:text-white"}`}>{item}</button>)}
          </div>
        </div>
        <div className="flex gap-2">
          {tab === "Products" && <button type="button" onClick={() => openProduct()} className="rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-4 py-2.5 text-sm font-semibold">Add product</button>}
          {tab === "Suppliers" && <button type="button" onClick={() => openSupplier()} className="rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-4 py-2.5 text-sm font-semibold">Add supplier</button>}
          <button type="button" onClick={() => refresh()} disabled={loading || (Boolean(summaryParams) && summary.status === "loading")} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm text-gray-300 disabled:opacity-50">Refresh</button>
        </div>
      </div>

      {error && <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-200">{error}</div>}
      {feedback && <div role="status" className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-emerald-200">{feedback}<button type="button" className="float-right" onClick={() => setFeedback("")} aria-label="Dismiss">×</button></div>}

      {tab !== "Reports" && summary.status === "error" && <ReportFeedback report={summary} />}
      {tab !== "Reports" && <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ["Active products", report?.totalProducts],
          ["On hand by unit", report?.quantitiesByUnit.map(({ unit, quantity }) => `${quantity ?? "Unavailable"} ${unit || "(unspecified unit)"}`).join(" · ") || undefined],
          ["Low stock", report?.lowStockCount], ["Out of stock", report?.outOfStockCount],
          ["Estimated cost at current prices", report?.estimatedCostValue == null ? undefined : money(report.estimatedCostValue)],
        ].map(([title, value]) => <div key={title} className="rounded-2xl border border-white/10 bg-[#13091d] p-4"><p className="text-xs text-gray-400">{title}</p><p className="mt-2 break-words text-lg font-semibold text-white">{summary.status === "loading" ? "…" : value ?? "—"}</p></div>)}
      </div>}

      {alerts.length > 0 && <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-4"><h3 className="font-semibold text-amber-200">Stock alerts <span className="text-sm font-normal text-amber-200/70">({alerts.length})</span></h3><p className="mt-1 text-sm text-gray-400">{alerts.filter((item) => item.quantityOnHand === 0).length} out of stock · {alerts.filter((item) => item.quantityOnHand > 0).length} at or below threshold</p></div>}

      {tab === "Staff Workflow" && <InventoryWorkflowManagement onStockReceived={refresh} />}

      {tab === "Products" && <div className="space-y-4">
        <div className="grid gap-3 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:grid-cols-2 lg:grid-cols-5">
          <label className={labelClass}>Search<input className={fieldClass} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Name, SKU, category" /></label>
          <label className={labelClass}>Category<CustomSelect className={fieldClass} value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }}><option value="">All categories</option>{categories.map((item) => <option key={item}>{item}</option>)}</CustomSelect></label>
          <label className={labelClass}>Products<CustomSelect className={fieldClass} value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="active">Active</option><option value="archived">Archived</option><option value="all">All</option></CustomSelect></label>
          <label className="flex items-center gap-2 self-end pb-3 text-sm text-gray-300"><input type="checkbox" checked={lowStockOnly} onChange={(event) => { setLowStockOnly(event.target.checked); setPage(1); }} className="accent-pink-500" />Low stock only</label>
          <p className="self-end pb-3 text-sm text-gray-500">{pagination.total} product{pagination.total === 1 ? "" : "s"}</p>
        </div>
        {loading ? <div className="rounded-2xl border border-white/10 bg-[#13091d] p-10 text-center text-gray-400">Loading inventory…</div> : products.length === 0 ? <div className="rounded-2xl border border-white/10 bg-[#13091d] p-10 text-center"><p className="font-semibold">No products found</p><p className="mt-2 text-sm text-gray-400">Create a product to begin tracking stock.</p></div> : <div className="grid gap-4 xl:grid-cols-2">
          {products.map((product) => {
            const out = product.quantityOnHand === 0;
            const low = !out && product.quantityOnHand <= product.lowStockThreshold;
            return <article key={product._id} className="rounded-2xl border border-white/10 bg-[#13091d] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-lg font-semibold">{product.name}</h3><p className="mt-1 text-sm text-gray-400">{product.category}{product.sku ? ` · ${product.sku}` : ""}{product.brand ? ` · ${product.brand}` : ""}</p></div><span className={`rounded-full px-3 py-1 text-xs ${out ? "bg-red-500/10 text-red-300" : low ? "bg-amber-500/10 text-amber-200" : "bg-emerald-500/10 text-emerald-300"}`}>{out ? "Out of Stock" : low ? "Low Stock" : "In Stock"}</span></div>
              <div className="mt-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4"><div><p className="text-gray-500">On hand</p><p className="mt-1 font-semibold">{product.quantityOnHand} {product.unit}</p></div><div><p className="text-gray-500">Threshold</p><p className="mt-1">{product.lowStockThreshold} {product.unit}</p></div><div><p className="text-gray-500">Cost</p><p className="mt-1">{money(product.costPrice)}</p></div><div><p className="text-gray-500">Selling</p><p className="mt-1">{money(product.sellingPrice)}</p></div></div>
              {product.description && <p className="mt-4 line-clamp-2 text-sm text-gray-400">{product.description}</p>}
              <div className="mt-5 flex flex-wrap gap-2 border-t border-white/5 pt-4">
                <button type="button" onClick={() => viewProduct(product)} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-200 hover:bg-white/5">Details & history</button>
                {product.isActive && <><button type="button" onClick={() => openStockIn(product)} className="rounded-lg border border-emerald-500/20 px-3 py-2 text-xs text-emerald-200 hover:bg-emerald-500/10">Stock in</button><button type="button" onClick={() => openStockOut(product)} className="rounded-lg border border-amber-500/20 px-3 py-2 text-xs text-amber-200 hover:bg-amber-500/10">Stock out</button><button type="button" onClick={() => openMovement(product, "ADJUSTMENT")} className="rounded-lg border border-purple-500/20 px-3 py-2 text-xs text-purple-200 hover:bg-purple-500/10">Adjust</button><button type="button" onClick={() => openProduct(product)} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-200 hover:bg-white/5">Edit</button><button type="button" onClick={() => archiveProduct(product)} className="ml-auto rounded-lg border border-red-500/20 px-3 py-2 text-xs text-red-200 hover:bg-red-500/10">Archive</button></>}
                {!product.isActive && <span className="text-xs text-gray-500">Archived · transaction history retained</span>}
              </div>
            </article>;
          })}
        </div>}
        {pagination.pages > 1 && <div className="flex items-center justify-center gap-3"><button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-lg border border-white/10 px-3 py-2 text-sm disabled:opacity-40">Previous</button><span className="text-sm text-gray-400">Page {page} of {pagination.pages}</span><button type="button" disabled={page >= pagination.pages} onClick={() => setPage(page + 1)} className="rounded-lg border border-white/10 px-3 py-2 text-sm disabled:opacity-40">Next</button></div>}
      </div>}

      {tab === "Transactions" && <div className="space-y-4 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"><label className={labelClass}>Search<input className={fieldClass} value={transactionFilters.search} onChange={(event) => setTransactionFilters((current) => ({ ...current, search: event.target.value }))} placeholder="Product, reason, reference" /></label><label className={labelClass}>Product<CustomSelect className={fieldClass} value={transactionFilters.productId} onChange={(event) => setTransactionFilters((current) => ({ ...current, productId: event.target.value }))}><option value="">All products</option>{reportProducts.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</CustomSelect></label><label className={labelClass}>Movement type<CustomSelect className={fieldClass} value={transactionFilters.type} onChange={(event) => setTransactionFilters((current) => ({ ...current, type: event.target.value }))}><option value="">All movements</option><option value="STOCK_IN">Stock in</option><option value="STOCK_OUT">Stock out</option><option value="ADJUSTMENT">Adjustment</option></CustomSelect></label><label className={labelClass}>From<CustomDatePicker  className={fieldClass} value={transactionFilters.from} onChange={(event) => setTransactionFilters((current) => ({ ...current, from: event.target.value }))} /></label><label className={labelClass}>To<CustomDatePicker  className={fieldClass} value={transactionFilters.to} onChange={(event) => setTransactionFilters((current) => ({ ...current, to: event.target.value }))} /></label></div>
        {transactions.length === 0 ? <p className="py-8 text-center text-sm text-gray-400">No stock movements recorded yet.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="text-xs uppercase text-gray-500"><tr>{["Date", "Product", "Type", "Qty", "Before → after", "Reason", "Supplier", "Recorded by", ""].map((heading, index) => <th key={`${heading}-${index}`} className="border-b border-white/10 px-3 py-3">{heading}</th>)}</tr></thead><tbody>{transactions.map((item) => <tr key={item._id} className="border-b border-white/5 last:border-0"><td className="px-3 py-3 text-gray-400">{new Date(item.createdAt).toLocaleString()}</td><td className="px-3 py-3">{item.product?.name || "Product unavailable"}</td><td className="px-3 py-3 text-pink-200">{item.type.replaceAll("_", " ")}</td><td className="px-3 py-3">{item.quantity}</td><td className="px-3 py-3">{item.quantityBefore} → {item.quantityAfter}</td><td className="max-w-48 truncate px-3 py-3 text-gray-400" title={item.reason}>{item.reason}</td><td className="px-3 py-3 text-gray-400">{item.supplier?.name || "—"}</td><td className="px-3 py-3 text-gray-400">{item.performedBy?.name || "—"}</td><td className="px-3 py-3"><button type="button" onClick={() => viewTransaction(item)} className="text-xs text-pink-200 hover:text-white">Details</button></td></tr>)}</tbody></table></div>}
        {transactionPagination.pages > 1 && <div className="flex items-center justify-center gap-3"><button type="button" disabled={transactionPage <= 1} onClick={() => setTransactionPage((current) => current - 1)} className="rounded-lg border border-white/10 px-3 py-2 text-sm disabled:opacity-40">Previous</button><span className="text-sm text-gray-400">Page {transactionPage} of {transactionPagination.pages}</span><button type="button" disabled={transactionPage >= transactionPagination.pages} onClick={() => setTransactionPage((current) => current + 1)} className="rounded-lg border border-white/10 px-3 py-2 text-sm disabled:opacity-40">Next</button></div>}
      </div>}

      {tab === "Suppliers" && <div className="space-y-4"><div className="grid gap-3 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:grid-cols-2"><label className={labelClass}>Search suppliers<input className={fieldClass} value={supplierSearch} onChange={(event) => setSupplierSearch(event.target.value)} placeholder="Name, contact, email, phone" /></label><label className={labelClass}>Status<CustomSelect className={fieldClass} value={supplierStatus} onChange={(event) => setSupplierStatus(event.target.value)}><option value="active">Active</option><option value="archived">Archived</option><option value="all">All</option></CustomSelect></label></div><div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{suppliers.length === 0 ? <div className="rounded-2xl border border-white/10 bg-[#13091d] p-8 text-center text-sm text-gray-400">No suppliers found.</div> : suppliers.map((supplier) => <article key={supplier._id} className="rounded-2xl border border-white/10 bg-[#13091d] p-5"><div className="flex justify-between gap-3"><div><h3 className="font-semibold">{supplier.name}</h3><p className="mt-1 text-sm text-gray-400">{supplier.contactPerson || "Supplier"}</p></div><span className={`h-fit rounded-full px-2.5 py-1 text-xs ${supplier.isActive ? "bg-emerald-500/10 text-emerald-200" : "bg-gray-500/10 text-gray-400"}`}>{supplier.isActive ? "Active" : "Archived"}</span></div><div className="mt-4 space-y-1 text-sm text-gray-400">{supplier.email && <p>{supplier.email}</p>}{supplier.phone && <p>{supplier.phone}</p>}{supplier.address && <p>{supplier.address}</p>}{supplier.notes && <p className="pt-2">{supplier.notes}</p>}</div>{supplier.isActive && <div className="mt-4 flex gap-2 border-t border-white/5 pt-4"><button type="button" onClick={() => openSupplier(supplier)} className="rounded-lg border border-white/10 px-3 py-2 text-xs">Edit</button><button type="button" onClick={() => archiveSupplier(supplier)} className="rounded-lg border border-red-500/20 px-3 py-2 text-xs text-red-200">Archive</button></div>}</article>)}</div></div>}

      {tab === "Reports" && <div className="space-y-5">
        <div className="grid gap-3 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:grid-cols-2 lg:grid-cols-5"><label className={labelClass}>Movement period<CustomSelect className={fieldClass} value={reportFilters.period} onChange={(event) => setReportFilters((current) => ({ ...current, period: event.target.value }))}><option value="90d">Last 90 days</option><option value="today">Today</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="custom">Custom range</option></CustomSelect></label><label className={labelClass}>Product<CustomSelect className={fieldClass} value={reportFilters.productId} onChange={(event) => setReportFilters((current) => ({ ...current, productId: event.target.value }))}><option value="">All products</option>{reportProducts.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</CustomSelect></label><label className={labelClass}>Category<CustomSelect className={fieldClass} value={reportFilters.category} onChange={(event) => setReportFilters((current) => ({ ...current, category: event.target.value }))}><option value="">All categories</option>{Array.from(new Set(reportProducts.map((item) => item.category))).sort().map((item) => <option key={item}>{item}</option>)}</CustomSelect></label>{reportFilters.period === "custom" && <><label className={labelClass}>From<CustomDatePicker  className={fieldClass} value={reportFilters.from} onChange={(event) => setReportFilters((current) => ({ ...current, from: event.target.value }))} /></label><label className={labelClass}>To<CustomDatePicker  className={fieldClass} value={reportFilters.to} onChange={(event) => setReportFilters((current) => ({ ...current, to: event.target.value }))} /></label></>}</div>
        <p className="-mt-3 px-1 text-xs text-gray-500">Product and category filters apply to current stock and movement counts. The movement period only applies to recorded stock movements.</p>
        {summaryValidationError && <p role="alert" className="text-sm text-amber-200">{summaryValidationError}</p>}
        {summaryParams && <ReportFeedback report={summary} />}
        {report && (
          <>
            <InventorySnapshot snapshot={report} />
            <div className="space-y-3 rounded-2xl border border-white/10 bg-[#13091d] p-5">
              <h3 className="font-semibold">Stock movement totals · {summary.data.range.from} to {summary.data.range.to}</h3>
              <p className="text-xs text-gray-400">Counts represent movement events. Recorded movements do not carry historical units.</p>
              <OmittedMovementNotice count={report.omittedMovementCount} categoryFiltered={Boolean(reportFilters.category)} />
              <div className="grid gap-3 sm:grid-cols-3">
                {["STOCK_IN", "STOCK_OUT", "ADJUSTMENT"].map((type) => (
                  <div key={type} className="rounded-xl border border-white/5 bg-black/20 p-4">
                    <p className="text-xs text-gray-400">{type.replaceAll("_", " ")}</p>
                    <p className="mt-2 text-lg font-semibold">{report.movementSummary[type]?.count ?? 0} events</p>
                  </div>
                ))}
              </div>
              {report.topMovements.length > 0 && (
                <div>
                  <h4 className="text-sm font-medium text-gray-300">Products with the most movement events</h4>
                  <div className="mt-2 divide-y divide-white/5">
                    {report.topMovements.map((item) => (
                      <div key={item.productId} className="flex justify-between gap-3 py-2 text-sm">
                        <span>{item.productName}</span><span className="text-gray-400">{item.movements} events</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
        <div className="rounded-2xl border border-white/10 bg-[#13091d] p-5"><h3 className="font-semibold">Low-stock products</h3>{alerts.length === 0 ? <p className="mt-3 text-sm text-gray-400">No low-stock products match.</p> : <div className="mt-3 divide-y divide-white/5">{alerts.map((item) => <div key={item._id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span>{item.name}</span><span className={item.quantityOnHand === 0 ? "text-red-300" : "text-amber-200"}>{item.quantityOnHand} {item.unit} · threshold {item.lowStockThreshold}</span></div>)}</div>}</div>
      </div>}

      {productDetail && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4"><div className="my-auto max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#13091d] p-6" role="dialog" aria-modal="true" aria-labelledby="inventory-product-details-title"><div className="flex justify-between"><div><h3 id="inventory-product-details-title" className="text-xl font-semibold">{productDetail.product.name}</h3><p className="mt-1 text-sm text-gray-400">{productDetail.product.sku || "No SKU"} · {productDetail.product.category}</p></div><button type="button" onClick={() => setProductDetail(null)} aria-label="Close" className="text-2xl text-gray-400">×</button></div><div className="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4"><p><span className="block text-gray-500">Brand</span>{productDetail.product.brand || "—"}</p><p><span className="block text-gray-500">Stock</span>{productDetail.product.quantityOnHand} {productDetail.product.unit}</p><p><span className="block text-gray-500">Cost</span>{money(productDetail.product.costPrice)}</p><p><span className="block text-gray-500">Selling</span>{money(productDetail.product.sellingPrice)}</p></div>{productDetail.product.description && <p className="mt-4 text-sm text-gray-300">{productDetail.product.description}</p>}<h4 className="mt-7 font-semibold">Recent stock history</h4>{productDetail.transactions?.length ? <div className="mt-2 divide-y divide-white/5">{productDetail.transactions.map((item) => <div key={item._id} className="flex flex-wrap justify-between gap-2 py-3 text-sm"><span>{item.type.replaceAll("_", " ")} · {item.reason}</span><span className="text-gray-400">{item.quantityBefore} → {item.quantityAfter} · {new Date(item.createdAt).toLocaleDateString()}</span></div>)}</div> : <p className="mt-2 text-sm text-gray-400">No stock movements recorded.</p>}</div></div>}

      {pendingArchive && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"><div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#13091d] p-6" role="dialog" aria-modal="true" aria-labelledby="inventory-archive-title"><h3 id="inventory-archive-title" className="text-lg font-semibold">Archive {pendingArchive.kind}?</h3><p className="mt-2 text-sm text-gray-400">{pendingArchive.record.name} will no longer be available for new inventory operations. Existing stock and transaction history will remain preserved.</p>{error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}<div className="mt-6 flex justify-end gap-3"><button type="button" onClick={() => setPendingArchive(null)} disabled={saving} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm">Keep active</button><button type="button" onClick={confirmArchive} disabled={saving} className="rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-5 py-2.5 text-sm font-semibold disabled:opacity-50">{saving ? "Archiving…" : "Confirm archive"}</button></div></div></div>}

      {transactionDetail && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"><div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#13091d] p-6" role="dialog" aria-modal="true" aria-labelledby="inventory-transaction-title"><div className="flex justify-between"><div><h3 id="inventory-transaction-title" className="text-xl font-semibold">{transactionDetail.type.replaceAll("_", " ")}</h3><p className="mt-1 text-sm text-gray-400">{transactionDetail.product?.name || "Product unavailable"}</p></div><button type="button" onClick={() => setTransactionDetail(null)} aria-label="Close" className="text-2xl text-gray-400">×</button></div><dl className="mt-5 grid grid-cols-2 gap-4 text-sm"><div><dt className="text-gray-500">Quantity</dt><dd>{transactionDetail.quantity} {transactionDetail.product?.unit}</dd></div><div><dt className="text-gray-500">Stock before / after</dt><dd>{transactionDetail.quantityBefore} → {transactionDetail.quantityAfter}</dd></div><div><dt className="text-gray-500">Supplier</dt><dd>{transactionDetail.supplier?.name || "—"}</dd></div><div><dt className="text-gray-500">Reference</dt><dd>{transactionDetail.reference || "—"}</dd></div><div><dt className="text-gray-500">Recorded by</dt><dd>{transactionDetail.performedBy?.name || "—"}</dd></div><div><dt className="text-gray-500">Date</dt><dd>{new Date(transactionDetail.createdAt).toLocaleString()}</dd></div><div className="col-span-2"><dt className="text-gray-500">Reason</dt><dd>{transactionDetail.reason}</dd></div>{transactionDetail.notes && <div className="col-span-2"><dt className="text-gray-500">Notes</dt><dd>{transactionDetail.notes}</dd></div>}</dl></div></div>}

      {productDialog && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4" role="presentation"><form noValidate onSubmit={saveProduct} className="my-auto max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#13091d] p-5 shadow-2xl sm:p-7" role="dialog" aria-modal="true" aria-labelledby="inventory-product-title" aria-busy={saving}><div className="flex justify-between"><h3 id="inventory-product-title" className="text-xl font-semibold">{productDialog.product ? "Edit product" : "Add product"}</h3><button type="button" onClick={() => setProductDialog(null)} disabled={saving} aria-label="Close" className="text-2xl text-gray-400 disabled:opacity-50">×</button></div><p className="mt-1 text-sm text-gray-400">Quantity changes are recorded separately in the stock ledger.</p>{productFormError && <div role="alert" aria-live="polite" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{productFormError}</div>}<div className="mt-5 grid gap-4 sm:grid-cols-2">{[["Product name", "name", true], ["SKU", "sku"], ["Category", "category", true], ["Brand", "brand"], ["Unit", "unit", true], ["Cost price", "costPrice", true, "number"], ["Selling price", "sellingPrice", true, "number"], ["Low-stock threshold", "lowStockThreshold", true, "number"]].map(([label, key, required, type]) => <label key={key} className={labelClass}>{label}<input className={fieldClass} type={type || "text"} min={type === "number" ? "0" : undefined} step={key.includes("Price") ? "0.01" : "1"} required={required} value={productForm[key]} onChange={(event) => { setProductFormError(""); setProductForm((current) => ({ ...current, [key]: event.target.value })); }} /></label>)}<label className={`${labelClass} sm:col-span-2`}>Supplier<CustomSelect className={fieldClass} value={productForm.supplier} onChange={(event) => { setProductFormError(""); setProductForm((current) => ({ ...current, supplier: event.target.value })); }}><option value="">No supplier</option>{suppliers.filter((item) => item.isActive).map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</CustomSelect></label><label className={`${labelClass} sm:col-span-2`}>Description<textarea className={fieldClass} rows="3" value={productForm.description} onChange={(event) => { setProductFormError(""); setProductForm((current) => ({ ...current, description: event.target.value })); }} /></label></div><div className="mt-6 flex justify-end gap-3"><button type="button" onClick={() => setProductDialog(null)} disabled={saving} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm disabled:opacity-50">Cancel</button><button type="submit" disabled={saving} className="rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-5 py-2.5 text-sm font-semibold disabled:opacity-50">{saving ? "Saving…" : "Save product"}</button></div></form></div>}

      {supplierDialog && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4"><form onSubmit={saveSupplier} className="my-auto max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/10 bg-[#13091d] p-6" role="dialog" aria-modal="true" aria-labelledby="inventory-supplier-title"><div className="flex justify-between"><h3 id="inventory-supplier-title" className="text-xl font-semibold">{supplierDialog.supplier ? "Edit supplier" : "Add supplier"}</h3><button type="button" onClick={() => setSupplierDialog(null)} aria-label="Close" className="text-2xl text-gray-400">×</button></div><div className="mt-5 grid gap-4 sm:grid-cols-2">{[["Name", "name", true], ["Contact person", "contactPerson"], ["Email", "email", false, "email"], ["Phone", "phone"], ["Address", "address"], ["Notes", "notes"]].map(([label, key, required, type]) => <label key={key} className={labelClass}>{label}<input className={fieldClass} type={type || "text"} required={required} value={supplierForm[key]} onChange={(event) => setSupplierForm((current) => ({ ...current, [key]: event.target.value }))} /></label>)}</div><div className="mt-6 flex justify-end gap-3"><button type="button" onClick={() => setSupplierDialog(null)} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm">Cancel</button><button disabled={saving} className="rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-5 py-2.5 text-sm font-semibold">{saving ? "Saving…" : "Save supplier"}</button></div></form></div>}

      {movementDialog && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/75 p-4"><form onSubmit={saveMovement} className="my-auto max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#13091d] p-6" role="dialog" aria-modal="true" aria-labelledby="inventory-movement-title"><div className="flex justify-between"><div><h3 id="inventory-movement-title" className="text-xl font-semibold">{movementDialog.type.replaceAll("_", " ")}</h3><p className="mt-1 text-sm text-gray-400">{movementDialog.product.name} · Current stock {movementDialog.product.quantityOnHand} {movementDialog.product.unit}</p></div><button type="button" onClick={() => setMovementDialog(null)} aria-label="Close" className="text-2xl text-gray-400">×</button></div><div className="mt-5 space-y-4"><label className={labelClass}>Quantity<input className={fieldClass} type="number" min="1" step="1" required value={movementForm.quantity} onChange={(event) => setMovementForm((current) => ({ ...current, quantity: event.target.value }))} /></label>{movementDialog.type === "ADJUSTMENT" && <label className={labelClass}>Adjustment direction<CustomSelect className={fieldClass} value={movementForm.direction} onChange={(event) => setMovementForm((current) => ({ ...current, direction: event.target.value }))}><option value="DECREASE">Decrease</option><option value="INCREASE">Increase</option></CustomSelect></label>}<label className={labelClass}>Reason<input className={fieldClass} required maxLength="300" value={movementForm.reason} onChange={(event) => setMovementForm((current) => ({ ...current, reason: event.target.value }))} placeholder="Sale, usage, damaged, received…" /></label>{movementDialog.type === "STOCK_IN" && <label className={labelClass}>Supplier<CustomSelect className={fieldClass} value={movementForm.supplier} onChange={(event) => setMovementForm((current) => ({ ...current, supplier: event.target.value }))}><option value="">No supplier</option>{suppliers.filter((item) => item.isActive).map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</CustomSelect></label>}<label className={labelClass}>Reference (optional)<input className={fieldClass} maxLength="120" value={movementForm.reference} onChange={(event) => setMovementForm((current) => ({ ...current, reference: event.target.value }))} /></label><label className={labelClass}>Notes (optional)<textarea className={fieldClass} rows="2" maxLength="1000" value={movementForm.notes} onChange={(event) => setMovementForm((current) => ({ ...current, notes: event.target.value }))} /></label></div><div className="mt-6 flex justify-end gap-3"><button type="button" onClick={() => setMovementDialog(null)} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm">Cancel</button><button disabled={saving} className="rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-5 py-2.5 text-sm font-semibold">{saving ? "Saving…" : "Record movement"}</button></div></form></div>}
    </section>
  );
}

export default InventoryManagement;
