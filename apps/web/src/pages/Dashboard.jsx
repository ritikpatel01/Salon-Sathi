import CustomSelect from "../components/ui/CustomSelect.jsx";

import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/useAuth.js";
import api, { fetchCsrfToken } from "../api/axios";
import StaffManagement from "../components/StaffManagement";
import AppointmentManagement from "../components/AppointmentManagement";
import InventoryManagement from "../components/InventoryManagement";
import CustomerManagement from "../components/CustomerManagement.jsx";
import ReportsSection from "../components/ReportsSection.jsx";
import SettingsSection from "../components/SettingsSection.jsx";
import SubscriptionSection from "../components/SubscriptionSection.jsx";
import OverviewReport from "../components/reports/OverviewReport.jsx";
import BrandLogo from "../components/BrandLogo.jsx";
import { dashboardMessage as translateDashboard } from "../i18n/dashboardMessages.js";

const menuItems = [
  { name: "Overview", icon: "◫" },
  { name: "Appointments", icon: "▦" },
  { name: "Customers", icon: "♙" },
  { name: "Staff", icon: "♧" },
  { name: "Services", icon: "✂" },
  { name: "Inventory", icon: "▤" },
  { name: "Reports", icon: "▥" },
  { name: "Subscription", icon: "◈" },
  { name: "Settings", icon: "⚙" },
];

function ownerDisplayName(name) {
  return name?.trim().toLocaleLowerCase().replace(/(^|[\s'-])(\p{L})/gu,
    (_, separator, letter) => separator + letter.toLocaleUpperCase()) || "Owner";
}

function Dashboard() {
  const { user, logout } = useAuth();
  const language = ["en", "ne", "hi"].includes(user?.preferredLanguage) ? user.preferredLanguage : "en";
  const tr = (key, values) => translateDashboard(language, key, values);
  const navigate = useNavigate();

  const [error, setError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const [activeMenu, setActiveMenu] = useState("Overview");
  const [realtimeToast, setRealtimeToast] = useState("");
  const [realtimeRefresh, setRealtimeRefresh] = useState(0);
  const realtimeRefreshTimer = useRef(null);
  const realtimeToastTimer = useRef(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [services, setServices] = useState([]);
  const [failedServiceImages, setFailedServiceImages] = useState(() => new Set());
  const [servicesLoading, setServicesLoading] = useState(false);
  const [servicesError, setServicesError] = useState("");
  const [serviceFeedback, setServiceFeedback] = useState("");
  const [serviceFormError, setServiceFormError] = useState("");
  const [serviceImageError, setServiceImageError] = useState("");
  const [serviceSaving, setServiceSaving] = useState(false);
  const [serviceDeleting, setServiceDeleting] = useState("");
  const archiveRequestInFlight = useRef(false);
  const [pendingDeleteService, setPendingDeleteService] = useState(null);
  const [serviceDeleteError, setServiceDeleteError] = useState("");
  const [editingServiceId, setEditingServiceId] = useState(null);
  const [serviceImageFile, setServiceImageFile] = useState(null);
  const [serviceImagePreview, setServiceImagePreview] = useState("");
  const [serviceImagePreviewFailed, setServiceImagePreviewFailed] = useState(false);
  const [serviceSearch, setServiceSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [availabilityFilter, setAvailabilityFilter] = useState("all");
  const [serviceForm, setServiceForm] = useState({
    name: "",
    description: "",
    category: "",
    price: "",
    duration: "",
    isAvailable: true,
  });

  useEffect(() => {
    const messages = {
      APPOINTMENT_UPDATED: "Appointment details updated.",
      PAYMENT_UPDATED: "Payment status updated.",
      INVENTORY_ALERT: "Inventory update received.",
    };
    const onRealtimeEvent = (event) => {
      const message = messages[event.detail?.type];
      if (!message) return;

      setRealtimeToast(message);
      clearTimeout(realtimeToastTimer.current);
      realtimeToastTimer.current = setTimeout(() => setRealtimeToast(""), 4_000);

      clearTimeout(realtimeRefreshTimer.current);
      realtimeRefreshTimer.current = setTimeout(() => setRealtimeRefresh((current) => current + 1), 300);
    };
    window.addEventListener("salonsathi:realtime-event", onRealtimeEvent);
    return () => {
      window.removeEventListener("salonsathi:realtime-event", onRealtimeEvent);
      clearTimeout(realtimeRefreshTimer.current);
      clearTimeout(realtimeToastTimer.current);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (serviceImagePreview.startsWith("blob:")) {
        URL.revokeObjectURL(serviceImagePreview);
      }
    };
  }, [serviceImagePreview]);

  const loadServices = useCallback(async (isActive = () => true) => {
    try {
      const response = await api.get("/services");
      if (isActive()) setServices(Array.isArray(response.data?.services) ? response.data.services : []);
    } catch (requestError) {
      const status = requestError.response?.status;
      let message = "Unable to load services. Please try again.";
      if (status === 401) message = "Your session has expired. Please log in again.";
      else if (status === 403) message = "You do not have permission to manage services.";
      else if (status === 404) message = "A salon profile was not found for this account.";
      else if (status >= 500) message = "The server could not load services. Please try again.";
      else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
      if (isActive()) setServicesError(message);
    } finally {
      if (isActive()) setServicesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeMenu !== "Services") return undefined;

    let active = true;
    api.get("/services")
      .then((response) => {
        if (active) {
          setServices(
            Array.isArray(response.data?.services)
              ? response.data.services
              : []
          );
        }
      })
      .catch((requestError) => {
        const status = requestError.response?.status;
        let message = "Unable to load services. Please try again.";
        if (status === 401) message = "Your session has expired. Please log in again.";
        else if (status === 403) message = "You do not have permission to manage services.";
        else if (status === 404) message = "A salon profile was not found for this account.";
        else if (status >= 500) message = "The server could not load services. Please try again.";
        else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
        if (active) setServicesError(message);
      })
      .finally(() => {
        if (active) setServicesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [activeMenu]);

  const resetServiceForm = () => {
    setEditingServiceId(null);
    setServiceImageFile(null);
    setServiceImagePreview("");
    setServiceImagePreviewFailed(false);
    setServiceForm({
      name: "",
      description: "",
      category: "",
      price: "",
      duration: "",
      isAvailable: true,
    });
    setServiceFormError("");
    setServiceImageError("");
  };

  const handleServiceImageChange = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const allowedTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      setServiceImageError("Choose a JPG, PNG, or WebP image.");
      setServiceImageFile(null);
      setServiceImagePreview("");
      setServiceImagePreviewFailed(false);
      event.target.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setServiceImageError("Image must be 5 MB or smaller.");
      setServiceImageFile(null);
      setServiceImagePreview("");
      setServiceImagePreviewFailed(false);
      event.target.value = "";
      return;
    }

    setServiceImageError("");
    setServiceImageFile(file);
    setServiceImagePreview(URL.createObjectURL(file));
    setServiceImagePreviewFailed(false);
  };

  const handleServiceFormChange = (event) => {
    const { name, value, checked, type } = event.target;
    setServiceForm((current) => ({
      ...current,
      [name]: type === "checkbox" ? checked : value,
    }));
  };

  const handleServiceSubmit = async (event) => {
    event.preventDefault();
    setServiceFormError("");
    setServiceFeedback("");

    if (serviceImageError) {
      setServiceFormError(serviceImageError);
      return;
    }

    const price = Number(serviceForm.price);
    const duration = Number(serviceForm.duration);
    if (serviceForm.name.trim().length < 2) {
      setServiceFormError("Service name must be at least 2 characters.");
      return;
    }
    if (serviceForm.description.trim().length > 500) {
      setServiceFormError("Description cannot exceed 500 characters.");
      return;
    }
    if (!Number.isInteger(price) || price < 1) {
      setServiceFormError("Enter a positive whole-number price.");
      return;
    }
    if (!Number.isInteger(duration) || duration < 1) {
      setServiceFormError("Duration must be a whole number of at least 1 minute.");
      return;
    }
    if (serviceForm.category.trim().length < 2) {
      setServiceFormError("Category must be at least 2 characters.");
      return;
    }

    const payload = {
      name: serviceForm.name.trim(),
      description: serviceForm.description.trim(),
      category: serviceForm.category.trim(),
      price,
      duration,
      isAvailable: serviceForm.isAvailable,
    };

    let requestBody = payload;
    let requestConfig;
    if (serviceImageFile) {
      requestBody = new FormData();
      Object.entries(payload).forEach(([field, value]) => {
        requestBody.append(field, String(value));
      });
      requestBody.append("image", serviceImageFile);
      requestConfig = { headers: { "Content-Type": "multipart/form-data" } };
    }

    setServiceSaving(true);
    setServicesLoading(true);
    setServicesError("");
    try {
      if (editingServiceId) {
        await api.put(`/services/${editingServiceId}`, requestBody, requestConfig);
        setServiceFeedback("Service updated successfully.");
      } else {
        await api.post("/services", requestBody, requestConfig);
        setServiceFeedback("Service created successfully.");
      }
      resetServiceForm();
      await loadServices();
    } catch (requestError) {
      const status = requestError.response?.status;
      let message = requestError.response?.data?.message || "Unable to save service. Please try again.";
      if (status === 401) message = "Your session has expired. Please log in again.";
      else if (status === 403) message = "You do not have permission to manage services.";
      else if (status === 404) message = "The salon or service could not be found.";
      else if (status >= 500) message = "The server could not save the service. Please try again.";
      else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
      setServiceFormError(message);
    } finally {
      setServiceSaving(false);
      setServicesLoading(false);
    }
  };

  const startEditingService = (service) => {
    setEditingServiceId(service._id);
    setServiceImageFile(null);
    setServiceImagePreview(service.imageUrl || "");
    setServiceImagePreviewFailed(false);
    setServiceImageError("");
    setServiceForm({
      name: service.name || "",
      description: service.description || "",
      category: service.category || "",
      price: String(service.price ?? ""),
      duration: String(service.duration ?? ""),
      isAvailable: service.isAvailable ?? true,
    });
    setServiceFormError("");
    setServiceFeedback("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleDeleteService = async () => {
    const service = pendingDeleteService;
    if (!service || archiveRequestInFlight.current) return;

    archiveRequestInFlight.current = true;
    setServiceDeleting(service._id);
    setServicesLoading(true);
    setServicesError("");
    setServiceFeedback("");
    setServiceDeleteError("");
    try {
      let response;
      try {
        response = await api.delete(`/services/${service._id}`);
      } catch (requestError) {
        const status = requestError.response?.status;
        const serverMessage = requestError.response?.data?.message;
        const isCsrfFailure = status === 403
          && typeof serverMessage === "string"
          && /csrf/i.test(serverMessage)
          && /(invalid|expired)/i.test(serverMessage);

        if (!isCsrfFailure) throw requestError;

        // CSRF failures happen before the archive route runs, so refreshing the
        // token and retrying once cannot duplicate a completed archive operation.
        await fetchCsrfToken();
        response = await api.delete(`/services/${service._id}`);
      }

      if (editingServiceId === service._id) resetServiceForm();
      setServiceFeedback(response.data?.archived
        ? "Service archived. Its appointment history has been preserved."
        : "Service removed successfully.");
      setPendingDeleteService(null);
      await loadServices();
    } catch (requestError) {
      const status = requestError.response?.status;
      const serverMessage = requestError.response?.data?.message;
      let message = serverMessage || "Unable to archive service. Please try again.";
      if (!serverMessage && status === 401) message = "Your session has expired. Please log in again.";
      else if (!serverMessage && status === 403) message = "You do not have permission to manage services.";
      else if (!serverMessage && status === 404) message = "The salon or service could not be found.";
      else if (!serverMessage && status >= 500) message = "The server could not archive the service. Please try again.";
      else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
      setServiceDeleteError(message);
    } finally {
      archiveRequestInFlight.current = false;
      setServiceDeleting("");
      setServicesLoading(false);
    }
  };

  const handleRestoreService = async (service) => {
    setServiceDeleting(service._id);
    setServicesLoading(true);
    setServicesError("");
    setServiceFeedback("");
    try {
      await api.patch(`/services/${service._id}/restore`);
      setServiceFeedback("Service restored. It remains unavailable until you enable it.");
      await loadServices();
    } catch (requestError) {
      const status = requestError.response?.status;
      let message = requestError.response?.data?.message || "Unable to restore service. Please try again.";
      if (status === 401) message = "Your session has expired. Please log in again.";
      else if (status === 403) message = "You do not have permission to manage services.";
      else if (status === 404) message = "The salon or service could not be found.";
      else if (status >= 500) message = "The server could not restore the service. Please try again.";
      else if (!requestError.response) message = "Could not reach the server. Check your connection and retry.";
      setServicesError(message);
    } finally {
      setServiceDeleting("");
      setServicesLoading(false);
    }
  };

  const serviceCategories = [...new Map(services
    .map((service) => service.category?.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .map((category) => [category.toLocaleLowerCase(), category]))
    .values()]
    .sort((first, second) => first.localeCompare(second));
  const filteredServices = services.filter((service) => {
    const searchTerm = serviceSearch.trim().toLowerCase();
    const searchableText = [
      service.name,
      service.category,
      service.description,
    ].filter(Boolean).join(" ").toLowerCase();
    const matchesSearch = searchableText.includes(searchTerm);
    const normalizeCategoryKey = (value) => (value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const matchesCategory = categoryFilter === "all"
      || normalizeCategoryKey(service.category) === normalizeCategoryKey(categoryFilter);
    const matchesAvailability = availabilityFilter === "all"
      || (availabilityFilter === "available" ? service.isAvailable : !service.isAvailable);
    return matchesSearch && matchesCategory && matchesAvailability;
  });
  const serviceGridColumns = filteredServices.length <= 1
    ? "grid-cols-1"
    : filteredServices.length === 2
    ? "grid-cols-1 sm:grid-cols-2"
    : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";

  const handleLogout = async () => {
    setError("");
    setLoggingOut(true);

    try {
      await logout();
      navigate("/login", { replace: true });
    } catch (logoutError) {
      setError(
        logoutError.response?.data?.message ||
          "Unable to log out. Please try again."
      );
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#09000f] text-white">

      {/* Mobile Header */}
      <header className="flex items-center justify-between border-b border-white/10 px-5 py-4 lg:hidden">
        <BrandLogo className="h-11 w-auto max-w-[185px] object-contain" />

        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="rounded-lg border border-white/10 px-3 py-2"
        >
          {sidebarOpen ? "Close" : "Menu"}
        </button>
      </header>

      <div className="flex min-h-screen">

        {/* Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-40 flex h-dvh w-64 shrink-0 flex-col border-r border-white/10 bg-[#10051a] p-6 transition-transform lg:sticky lg:top-0 lg:translate-x-0 ${
            sidebarOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="mb-6 hidden shrink-0 lg:block">
            <BrandLogo className="h-14 w-auto max-w-[220px] object-contain" />
            <p className="mt-1 text-xs text-gray-500">
              Salon Management Platform
            </p>
          </div>

          <p className="mb-4 text-xs font-semibold uppercase tracking-widest text-gray-500">
            Main Menu
          </p>

          <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto [scrollbar-width:thin] [scrollbar-color:#594166_#10051a]">
            {menuItems.map((item) => (
              <button
                key={item.name}
                onClick={() => {
                  setActiveMenu(item.name);
                  if (item.name === "Services") {
                    setServicesLoading(true);
                    setServicesError("");
                  }
                  setSidebarOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-sm transition ${
                  activeMenu === item.name
                    ? "bg-gradient-to-r from-pink-600/30 to-purple-600/20 text-pink-300"
                    : "text-gray-400 hover:bg-white/5 hover:text-white"
                }`}
              >
                <span className="text-lg">{item.icon}</span>
                {tr(item.name)}
              </button>
            ))}
          </nav>

          <div className="mt-auto shrink-0 pt-4">
            <div className="rounded-xl border border-pink-500/20 bg-pink-500/5 p-4">
              <p className="text-sm font-semibold">SalonSathi Pro</p>
              <p className="mt-1 text-xs text-gray-400">
                Manage your salon with ease.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="mt-3 min-h-11 w-full rounded-xl border border-pink-400/40 px-4 py-2.5 text-left text-sm font-medium text-pink-100 transition hover:bg-pink-500/10 disabled:opacity-50 lg:hidden"
            >
              {loggingOut ? tr("loggingOut") : tr("logout")}
            </button>
          </div>
        </aside>

        {/* Mobile overlay */}
        {sidebarOpen && (
          <button
            aria-label="Close sidebar"
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          />
        )}

        {/* Main Content */}
        <main className="min-w-0 flex-1 p-5 sm:p-8">

          {/* Top Bar */}
          <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm text-gray-400">
                {tr("dashboard")} / {tr(activeMenu)}
              </p>
              <h2 className="mt-2 text-2xl font-bold sm:text-3xl">
                {activeMenu === "Overview"
                  ? tr("welcome", { name: ownerDisplayName(user?.name) })
                  : tr(activeMenu)}
              </h2>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="hidden rounded-full border border-pink-400/60 px-5 py-3 text-sm transition hover:bg-pink-500/10 disabled:opacity-50 lg:inline-flex"
            >
              {loggingOut ? tr("loggingOut") : tr("logout")}
            </button>
          </div>

          {error && (
            <p role="alert" className="mb-6 text-sm text-red-300">
              {error}
            </p>
          )}

          {activeMenu === "Services" ? (
            <section className="space-y-6">
              <div>
                <p className="text-sm text-gray-400">Manage the services offered by your salon.</p>
              </div>

              {serviceFeedback && (
                <p role="status" className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-emerald-300">
                  {serviceFeedback}
                </p>
              )}

              <form onSubmit={handleServiceSubmit} className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#1a0d25] to-[#100718] p-5 sm:p-7">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold">{editingServiceId ? "Edit service" : "Add a service"}</h3>
                    <p className="mt-1 text-sm text-gray-400">Set the details customers will see when booking.</p>
                  </div>
                  {editingServiceId && (
                    <button type="button" onClick={resetServiceForm} className="text-sm text-gray-300 hover:text-white">
                      Cancel editing
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className="text-sm text-gray-300">
                    Service name
                    <input name="name" value={serviceForm.name} onChange={handleServiceFormChange} required minLength={2} maxLength={100} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
                  </label>
                  <label className="text-sm text-gray-300">
                    Category
                    <input name="category" list="owner-service-category-suggestions" value={serviceForm.category} onChange={handleServiceFormChange} required minLength={2} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
                    <datalist id="owner-service-category-suggestions">
                      {serviceCategories.map((category) => <option key={category} value={category} />)}
                    </datalist>
                  </label>
                  <label className="text-sm text-gray-300">
                    Price (NPR)
                    <input name="price" type="number" value={serviceForm.price} onChange={handleServiceFormChange} required min="1" step="1" className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
                  </label>
                  <label className="text-sm text-gray-300">
                    Duration (minutes)
                    <input name="duration" type="number" value={serviceForm.duration} onChange={handleServiceFormChange} required min="1" step="1" className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
                  </label>
                  <label className="text-sm text-gray-300 sm:col-span-2">
                    Description
                    <textarea name="description" value={serviceForm.description} onChange={handleServiceFormChange} maxLength={500} rows={3} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-white outline-none focus:border-pink-400/60" />
                  </label>
                  <label className="text-sm text-gray-300 sm:col-span-2">
                    Service image (optional)
                    <input type="file" accept="image/jpeg,image/jpg,image/png,image/webp" onChange={handleServiceImageChange} className="mt-2 block w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-gray-300 file:mr-4 file:rounded-lg file:border-0 file:bg-pink-500/15 file:px-4 file:py-2 file:text-pink-200" />
                    <span className="mt-2 block text-xs text-gray-500">JPG, PNG, or WebP · up to 5 MB</span>
                  </label>
                </div>
                {serviceImageError && <p role="alert" className="mt-3 text-sm text-red-300">{serviceImageError}</p>}

                {serviceImagePreview && (
                  <div className="mt-4 max-w-sm overflow-hidden rounded-xl border border-white/10">
                    <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-[#171020]">
                      {!serviceImagePreviewFailed ? (
                        <img
                          src={serviceImagePreview}
                          alt="Service image preview"
                          className="block h-full w-full object-contain object-center"
                          onError={() => setServiceImagePreviewFailed(true)}
                        />
                      ) : (
                        <div
                          className="flex h-full w-full items-center justify-center text-4xl text-pink-300/70"
                          role="img"
                          aria-label="Service image unavailable"
                        >
                          ✂
                        </div>
                      )}
                    </div>
                    <p className="bg-black/30 px-3 py-2 text-xs text-gray-400">
                      {serviceImageFile ? "Selected image preview" : "Current service image; choose a new file to replace it"}
                    </p>
                  </div>
                )}

                <label className="mt-4 inline-flex cursor-pointer items-center gap-3 text-sm text-gray-300">
                  <input type="checkbox" name="isAvailable" checked={serviceForm.isAvailable} onChange={handleServiceFormChange} className="h-4 w-4 accent-pink-500" />
                  Available for booking
                </label>

                {serviceFormError && <p role="alert" className="mt-4 text-sm text-red-300">{serviceFormError}</p>}

                <div className="mt-5 flex flex-wrap gap-3">
                  <button type="submit" disabled={serviceSaving} className="rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 px-5 py-3 text-sm font-semibold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
                    {serviceSaving ? (serviceImageFile ? "Uploading & saving..." : "Saving...") : editingServiceId ? "Save changes" : "Add service"}
                  </button>
                  {editingServiceId && <button type="button" onClick={resetServiceForm} disabled={serviceSaving} className="rounded-xl border border-white/10 px-5 py-3 text-sm text-gray-300 hover:bg-white/5">Cancel</button>}
                </div>
              </form>

              <div className="rounded-2xl border border-white/10 bg-[#13091d] p-5 sm:p-7">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-semibold">Your services</h3>
                    <p className="mt-1 text-sm text-gray-400">
                      {filteredServices.length === services.length
                        ? `${services.length} ${services.length === 1 ? "service" : "services"}`
                        : `Showing ${filteredServices.length} of ${services.length} ${services.length === 1 ? "service" : "services"}`}
                    </p>
                  </div>
                  <div className="grid w-full grid-cols-1 gap-3 sm:w-auto sm:grid-cols-3">
                    <input type="search" value={serviceSearch} onChange={(event) => setServiceSearch(event.target.value)} placeholder="Search name, category, or description" aria-label="Search services by name, category, or description" className="rounded-xl border border-white/10 bg-black/30 px-4 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus:border-pink-400/60" />
                    <CustomSelect value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="Filter by category" className="rounded-xl border border-white/10 bg-[#100718] px-4 py-2.5 text-sm text-white outline-none focus:border-pink-400/60">
                      <option value="all">All categories</option>
                      {serviceCategories.map((category) => <option key={category} value={category}>{category}</option>)}
                    </CustomSelect>
                    <CustomSelect value={availabilityFilter} onChange={(event) => setAvailabilityFilter(event.target.value)} aria-label="Filter by availability" className="rounded-xl border border-white/10 bg-[#100718] px-4 py-2.5 text-sm text-white outline-none focus:border-pink-400/60">
                      <option value="all">All availability</option>
                      <option value="available">Available</option>
                      <option value="unavailable">Unavailable</option>
                    </CustomSelect>
                  </div>
                </div>

                {servicesError && (
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/5 p-4">
                    <p role="alert" className="text-sm text-red-300">{servicesError}</p>
                    <button type="button" onClick={() => { setServicesLoading(true); setServicesError(""); loadServices(); }} disabled={servicesLoading} className="rounded-lg border border-pink-400/40 px-4 py-2 text-sm text-pink-200 hover:bg-pink-500/10 disabled:opacity-50">
                      {servicesLoading ? "Loading..." : "Retry"}
                    </button>
                  </div>
                )}

                {servicesLoading ? (
                  <p role="status" className="py-10 text-center text-sm text-gray-400">Loading services...</p>
                ) : servicesError && services.length === 0 ? null : filteredServices.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/10 px-5 py-10 text-center">
                    <p className="font-medium">{services.length ? "No services match these filters" : "No services yet"}</p>
                    <p className="mt-2 text-sm text-gray-400">{services.length ? "Try changing your search or filters." : "Add your first service using the form above."}</p>
                  </div>
                ) : (
                  <div className={`grid ${serviceGridColumns} gap-4`}>
                    {filteredServices.map((service) => (
                      <article key={service._id} className="flex h-full flex-col rounded-xl border border-white/10 bg-black/20 p-5 transition hover:border-pink-500/30">
                        <div className="relative mb-4 aspect-video w-full overflow-hidden rounded-lg bg-[#171020]">
                          {service.imageUrl && !failedServiceImages.has(service.imageUrl) ? (
                            <img
                              src={service.imageUrl}
                              alt={service.name}
                              className="block h-full w-full object-cover object-center"
                              loading="lazy"
                              onError={() => setFailedServiceImages((current) => new Set(current).add(service.imageUrl))}
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-4xl text-pink-300/70" role="img" aria-label="Service image unavailable">✂</div>
                          )}
                        </div>
                        <div className="flex flex-1 flex-col">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h4 className="break-words text-lg font-semibold">{service.name}</h4>
                              <p className="mt-1 text-sm text-pink-300">{service.category}</p>
                            </div>
                            <span className={`shrink-0 rounded-full px-3 py-1 text-xs ${service.isArchived ? "bg-amber-500/10 text-amber-300" : service.isAvailable ? "bg-emerald-500/10 text-emerald-300" : "bg-gray-500/10 text-gray-400"}`}>
                              {service.isArchived ? "Archived" : service.isAvailable ? "Available" : "Unavailable"}
                            </span>
                          </div>
                          <p className="mt-4 min-h-10 flex-1 whitespace-pre-wrap text-sm text-gray-400">{service.description || "No description provided."}</p>
                          <div className="mt-5 flex items-end justify-between gap-3">
                            <p className="text-lg font-semibold">NPR {typeof service.price === "number" ? service.price.toLocaleString("en-IN") : "—"}</p>
                            <p className="text-sm text-gray-400">{typeof service.duration === "number" ? `${service.duration} min` : "—"}</p>
                          </div>
                          <div className="mt-5 flex gap-3 border-t border-white/5 pt-4">
                            {service.isArchived ? (
                              <button type="button" onClick={() => handleRestoreService(service)} disabled={serviceSaving || Boolean(serviceDeleting)} className="flex-1 rounded-lg border border-emerald-500/20 px-4 py-2 text-sm text-emerald-300 transition hover:bg-emerald-500/10 disabled:opacity-50">
                                {serviceDeleting === service._id ? "Restoring..." : "Restore"}
                              </button>
                            ) : (
                              <>
                                <button type="button" onClick={() => startEditingService(service)} disabled={serviceSaving || Boolean(serviceDeleting)} className="flex-1 rounded-lg border border-white/10 px-4 py-2 text-sm text-gray-200 transition hover:bg-white/5 disabled:opacity-50">Edit</button>
                                <button type="button" onClick={() => { setServiceDeleteError(""); setPendingDeleteService(service); }} disabled={Boolean(serviceDeleting) || serviceSaving} className="flex-1 rounded-lg border border-amber-500/20 px-4 py-2 text-sm text-amber-200 transition hover:bg-amber-500/10 disabled:opacity-50">
                                  Archive
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : activeMenu === "Appointments" ? (
            <AppointmentManagement refreshSignal={realtimeRefresh} />
          ) : activeMenu === "Customers" ? (
            <CustomerManagement />
          ) : activeMenu === "Staff" ? (
            <StaffManagement />
          ) : activeMenu === "Inventory" ? (
            <InventoryManagement refreshSignal={realtimeRefresh} />
          ) : activeMenu === "Reports" ? (
            <ReportsSection />
          ) : activeMenu === "Subscription" ? (
            <SubscriptionSection />
          ) : activeMenu === "Settings" ? (
            <SettingsSection />
          ) : activeMenu !== "Overview" ? (
            <section className="rounded-2xl border border-white/10 bg-[#13091d] p-8">
              <h3 className="text-xl font-semibold">{activeMenu}</h3>
              <p className="mt-2 text-sm text-gray-400">
                This section is not implemented yet. We'll build it in a
                future step.
              </p>
              <button
                onClick={() => setActiveMenu("Overview")}
                className="mt-5 rounded-lg bg-pink-600 px-5 py-2 text-sm font-medium hover:bg-pink-500"
              >
                {tr("backOverview")}
              </button>
            </section>
          ) : (
            <>
              <OverviewReport key={user?.id} language={language} refreshSignal={realtimeRefresh} onInventory={() => { setActiveMenu("Inventory"); window.scrollTo(0, 0); }} />

              <footer className="mt-10 border-t border-white/10 py-5 text-center text-xs text-gray-600">
                © {new Date().getFullYear()} SalonSathi. All rights reserved.
              </footer>
            </>
          )}
        </main>

        {realtimeToast && (
          <div role="status" aria-live="polite" className="fixed bottom-[calc(1.25rem+env(safe-area-inset-bottom))] right-5 z-[65] flex max-w-[calc(100vw-2.5rem)] items-center gap-3 rounded-xl border border-fuchsia-400/25 bg-[#180d20]/95 px-4 py-3 text-sm text-slate-100 shadow-xl shadow-black/40 backdrop-blur-md">
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-fuchsia-400" />
            <span>{realtimeToast}</span>
            <button type="button" aria-label="Dismiss notification" onClick={() => { clearTimeout(realtimeToastTimer.current); setRealtimeToast(""); }} className="ml-2 rounded-md px-1 text-slate-400 transition hover:text-white">×</button>
          </div>
        )}

        {pendingDeleteService && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="archive-service-title"
              aria-describedby="archive-service-description"
              className="w-full max-w-md rounded-2xl border border-pink-500/30 bg-gradient-to-br from-[#1a0d25] to-[#100718] p-6 shadow-2xl shadow-black/60"
            >
              <div className="flex items-start gap-4">
                <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-400/20 bg-amber-400/10 text-xl text-amber-300">⌁</span>
                <div>
                  <h2 id="archive-service-title" className="text-lg font-semibold text-white">Archive this service?</h2>
                  <p id="archive-service-description" className="mt-2 text-sm leading-6 text-gray-300">
                    <span className="font-medium text-white">{pendingDeleteService.name}</span> will be hidden from customers and new bookings. Its appointment history and image will be preserved. You can restore it later.
                  </p>
                </div>
              </div>

              {serviceDeleteError && <p role="alert" className="mt-4 rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-300">{serviceDeleteError}</p>}

              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <button
                  type="button"
                  onClick={() => { setPendingDeleteService(null); setServiceDeleteError(""); }}
                  disabled={Boolean(serviceDeleting)}
                  className="rounded-xl border border-white/10 px-4 py-2.5 text-sm text-gray-300 transition hover:bg-white/5 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDeleteService}
                  disabled={Boolean(serviceDeleting)}
                  className="rounded-xl bg-gradient-to-r from-amber-600 to-pink-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {serviceDeleting === pendingDeleteService._id ? "Archiving..." : "Archive service"}
                </button>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

export default Dashboard;
