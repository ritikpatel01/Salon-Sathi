export function inventorySummaryRequest(tab, { period, from, to, productId, category }) {
  if (tab !== "Reports") return { params: { period: "today" } };

  const params = { period, productId: productId || undefined, category: category || undefined };
  if (period !== "custom") return { params };
  if (!from || !to) return { validationError: "Choose both dates to load the custom range." };
  if (from > to) return { validationError: "End date must be on or after the start date." };
  if (Date.parse(to) - Date.parse(from) > 89 * 86_400_000) {
    return { validationError: "Choose a range of no more than 90 calendar days." };
  }
  return { params: { ...params, from, to } };
}
