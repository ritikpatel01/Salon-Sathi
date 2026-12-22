import CustomSelect from "../ui/CustomSelect.jsx";
import { useCallback, useState } from "react";
import api from "../../api/axios";
import { useInventoryResource } from "../workflowResource.js";
import ReportRangeForm, { ReportFeedback } from "./ReportRangeForm.jsx";
import { MetricCards } from "./StaffReport.jsx";

const panel = "min-w-0 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-5";
const field = "mt-1 block w-full min-w-0 rounded-lg border border-white/15 bg-[#150b1e] px-3 py-2 text-sm text-white focus-visible:outline-2 focus-visible:outline-pink-400";
const button = "rounded-lg border border-white/15 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-40";
const number = new Intl.NumberFormat("en-NP");
const date = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kathmandu" });
const movementTypes = { STOCK_IN: "Stock in", STOCK_OUT: "Stock out", ADJUSTMENT: "Adjustment" };
const money = (amount) => {
  if (amount == null) return "Unavailable";
  const minor = BigInt(amount);
  return `NPR ${number.format(minor / 100n)}.${String(minor % 100n).padStart(2, "0")}`;
};
const emptyQuery = { page: 1, limit: 25 };

async function loadProducts(signal) {
  const products = [];
  let page = 1;
  do {
    const { data } = await api.get("/inventory/products", { params: { status: "all", limit: 100, page }, signal });
    products.push(...data.products);
    if (page >= data.pagination.pages) break;
    page += 1;
  } while (!signal.aborted);
  return { data: products };
}

export function InventorySnapshot({ snapshot, onInventory }) {
  return (
    <section className={`${panel} space-y-4`} aria-label="Current inventory snapshot">
      <div>
        <h3 className="font-semibold text-white">Current inventory snapshot</h3>
        <p className="mt-1 text-sm text-gray-400">Active products and their current prices. The selected dates apply to period activity.</p>
      </div>
      {snapshot.totalProducts === 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-4">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 text-violet-300" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
            <path d="m12 2 9 5v10l-9 5-9-5V7l9-5ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5" />
          </svg>
          <p className="flex-1 text-sm text-slate-300">No active products match.</p>
          {onInventory && <button type="button" onClick={onInventory}
            className="rounded-lg border border-fuchsia-300/20 bg-fuchsia-400/[0.07] px-3 py-2 text-sm font-medium text-pink-200 transition hover:bg-fuchsia-400/15 focus-visible:outline-2 focus-visible:outline-pink-300">
            Open Inventory <span aria-hidden="true">→</span>
          </button>}
        </div>
      ) : (
        <>
          <MetricCards items={[["Active products", snapshot.totalProducts], ["Low stock, including out of stock", snapshot.lowStockCount], ["Out of stock", snapshot.outOfStockCount]]} />
          <dl className="flex flex-wrap gap-x-7 gap-y-3 text-sm">
            {snapshot.quantitiesByUnit.map(({ unit, quantity }) => (
              <div key={unit}><dt className="text-gray-400">On hand · {unit || "Unit unspecified"}</dt><dd className="mt-1 text-white">{quantity === null ? "Unavailable" : number.format(quantity)}</dd></div>
            ))}
            <div><dt className="text-gray-400">Estimated cost at current prices</dt><dd className="mt-1 text-white">{money(snapshot.estimatedCostValueCents)}</dd></div>
            <div><dt className="text-gray-400">Estimated selling value at current prices</dt><dd className="mt-1 text-white">{money(snapshot.estimatedSellingValueCents)}</dd></div>
          </dl>
        </>
      )}
    </section>
  );
}

export function OmittedMovementNotice({ count, categoryFiltered }) {
  if (!count) return null;
  return (
    <p role="status" className="rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-sm text-amber-200">
      {number.format(count)} {count === 1 ? "movement was" : "movements were"} excluded from the history and totals because the product links could not be resolved within this salon.
      {categoryFiltered && " The count includes movements whose category is unknown."}
    </p>
  );
}

function MovementHistory({ report, onPage, categoryFiltered }) {
  const { movementSummary, topMovements, rows, omittedMovementCount } = report.data;
  const { total, page, pages } = report.pagination;
  return (
    <section className={`${panel} space-y-4`} aria-label="Period stock movements">
      <div>
        <h3 className="font-semibold text-white">Stock movements · {report.range.from} to {report.range.to}</h3>
        <p className="mt-1 text-sm text-gray-400">Totals count recorded events. Historical units and prices were not captured. Each row shows the quantity recorded at the time.</p>
      </div>
      <OmittedMovementNotice count={omittedMovementCount} categoryFiltered={categoryFiltered} />
      <MetricCards items={Object.entries(movementTypes).map(([key, label]) => [`${label} events`, movementSummary[key]?.count ?? 0])} />
      {topMovements.length > 0 && (
        <div>
          <h4 className="font-medium text-white">Most frequently moved products</h4>
          <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
            {topMovements.map(({ productId, productName, sku, movements }) => (
              <li key={productId} className="flex justify-between gap-3 rounded-lg border border-white/10 px-3 py-2">
                <span>{productName}{sku && <span className="ml-2 text-gray-400">{sku}</span>}</span><span className="shrink-0 text-gray-300">{number.format(movements)} events</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {rows.length === 0 ? <p className="text-sm text-gray-400">{total === 0 ? "No stock movements match this range and these filters." : "No movements on this page."}</p> : (
        <div role="region" aria-label="Scrollable stock movement history" tabIndex={0} className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="border-b border-white/10 text-gray-300">
              <tr>{["Date (Kathmandu)", "Product", "Movement", "Recorded quantity", "Before → after"].map((title) => <th key={title} scope="col" className="px-3 py-3">{title}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap px-3 py-3">{date.format(new Date(row.createdAt))}</td>
                  <td className="px-3 py-3">{row.productName}</td>
                  <td className="px-3 py-3">{movementTypes[row.type]}</td>
                  <td className="px-3 py-3 tabular-nums">{number.format(row.quantity)}</td>
                  <td className="px-3 py-3 tabular-nums">{number.format(row.quantityBefore)} → {number.format(row.quantityAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(pages > 1 || page > 1) && (
        <nav aria-label="Stock movement pages" className="flex flex-wrap items-center justify-end gap-2 text-sm">
          <button type="button" className={button} disabled={page <= 1} onClick={() => onPage(Math.max(1, Math.min(page - 1, pages)))}>Previous</button>
          <span>Page {page} of {pages}</span>
          <button type="button" className={button} disabled={page >= pages || page >= 10000} onClick={() => onPage(page + 1)}>Next</button>
        </nav>
      )}
    </section>
  );
}

export default function InventoryReport() {
  const [query, setQuery] = useState(emptyQuery);
  const [productId, setProduct] = useState("");
  const [category, setCategory] = useState("");
  const load = useCallback((signal) => api.get("/reports/inventory", { params: query, signal }), [query]);
  const report = useInventoryResource(load);
  const catalogue = useInventoryResource(loadProducts);
  const products = catalogue.data ?? [];
  const categories = [...new Set(products.map((product) => product.category))].sort((a, b) => a.localeCompare(b));
  const range = query.from ? query : report.data?.range;

  function reset() {
    setProduct("");
    setCategory("");
    setQuery({ ...emptyQuery });
  }

  return (
    <section className="space-y-5" aria-label="Inventory report">
      <div>
        <h2 className="text-xl font-semibold text-white">Inventory reports</h2>
        <p className="mt-1 text-sm text-gray-400">Filter current stock and period movements by product or current catalogue category. Dates use Asia/Kathmandu.</p>
      </div>
      <ReportRangeForm label="Inventory report filters" range={range} onReset={reset}
        onApply={(dates) => setQuery({ ...emptyQuery, ...dates, productId: productId || undefined, category: category || undefined })}>
        <label className="min-w-0 text-sm text-gray-300">Product
          <CustomSelect className={field} value={productId} onChange={(event) => setProduct(event.target.value)} disabled={!catalogue.data}>
            <option value="">All products</option>
            {products.map((item) => <option key={item._id} value={item._id}>{item.name}{item.sku ? ` (${item.sku})` : ""}{item.isActive ? "" : " · Archived"}</option>)}
          </CustomSelect>
        </label>
        <label className="min-w-0 text-sm text-gray-300">Current category
          <CustomSelect className={field} value={category} onChange={(event) => setCategory(event.target.value)} disabled={!catalogue.data}>
            <option value="">All categories</option>
            {categories.map((item) => <option key={item} value={item}>{item}</option>)}
          </CustomSelect>
        </label>
      </ReportRangeForm>
      {catalogue.status === "error" && <p className="text-sm text-amber-200">Product and category filters are unavailable. <button type="button" className="underline" onClick={catalogue.refresh}>Retry filters</button></p>}
      <ReportFeedback report={report} />
      {report.status === "success" && (
        <>
          <InventorySnapshot snapshot={report.data.data.snapshot} />
          <MovementHistory report={report.data} categoryFiltered={Boolean(query.category)}
            onPage={(page) => setQuery((current) => ({ ...current, from: range.from, to: range.to, page }))} />
        </>
      )}
    </section>
  );
}
