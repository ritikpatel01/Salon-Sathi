import { useCallback, useEffect, useState } from "react";

export function workflowErrorText(error) {
  const data = error.response?.data;
  const validationErrors = Array.isArray(data?.errors)
    ? data.errors.map(({ field, message }) => field ? `${field}: ${message}` : message).filter(Boolean)
    : [];
  return validationErrors.join(" · ")
    || data?.message || error.message || "The request could not be completed.";
}

export function useInventoryResource(load) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({ data: null });
  const refresh = useCallback(() => setRevision((current) => current + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const fetchResource = async () => {
      try {
        const { data } = await load(controller.signal);
        if (!controller.signal.aborted) setResult({ load, revision, status: "success", data, dataFor: load });
      } catch (error) {
        if (!controller.signal.aborted) {
          const accessDenied = [401, 403].includes(error.response?.status);
          setResult((current) => ({
            ...current, load, revision, status: "error", error,
            ...(accessDenied && { data: null }),
          }));
        }
      }
    };
    void fetchResource();
    return () => controller.abort();
  }, [load, revision]);

  const status = result.load === load && result.revision === revision ? result.status : "loading";
  const data = result.dataFor === load ? result.data : null;
  return { status, data, error: status === "error" ? result.error : null, refresh };
}
