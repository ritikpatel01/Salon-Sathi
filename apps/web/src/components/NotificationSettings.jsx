import { useCallback, useState } from "react";
import api from "../api/axios.js";
import { useInventoryResource } from "./workflowResource.js";
import { SettingsLoadState } from "./SettingsStatus.jsx";
import { dashboardMessage as t } from "../i18n/dashboardMessages.js";
import NotificationPreferences from "./NotificationPreferences.jsx";

const button = "rounded-lg border border-white/15 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-50";

export function NotificationList({ notifications, unreadCount, language = "en" }) {
  const message = (key, values) => t(language, key, values);
  const date = new Intl.DateTimeFormat(language === "ne" ? "ne-NP" : language === "hi" ? "hi-IN" : "en-NP", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kathmandu" });
  if (!notifications.length) return <p role="status" className="text-sm text-gray-400">{message("noNotifications")}</p>;
  return (
    <>
      <p role="status" className="text-sm text-gray-400">{message("unreadCount", { count: unreadCount })}</p>
      <ul className="space-y-3">
        {notifications.map((item) => (
          <li key={item._id} className={`min-w-0 rounded-xl border p-4 ${item.readAt ? "border-white/10" : "border-pink-400/25 bg-pink-500/5"}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h4 className="break-words font-medium text-white">{item.title}</h4>
              {!item.readAt && <span className="text-xs text-pink-200">{message("unread")}</span>}
            </div>
            <p className="mt-1 break-words text-sm text-gray-300">{item.message}</p>
            <time className="mt-2 block text-xs text-gray-400" dateTime={item.createdAt}>{date.format(new Date(item.createdAt))} (Kathmandu)</time>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function NotificationSettings({ language = "en" }) {
  const message = (key, values) => t(language, key, values);
  const [page, setPage] = useState(1);
  const load = useCallback((signal) => api.get("/inventory/notifications", { signal, params: { page, limit: 10 } }), [page]);
  const resource = useInventoryResource(load);
  const loaded = resource.status === "success" && resource.data;
  const pages = loaded ? resource.data.pagination.pages : 0;

  return (
    <section aria-labelledby="notification-settings-title" className="min-w-0 space-y-4 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="notification-settings-title" className="text-xl font-semibold text-white">{message("notifications")}</h3>
          <p className="mt-1 text-sm text-gray-400">{message("notificationDescription")}</p>
        </div>
        {loaded && <button type="button" className={button} onClick={resource.refresh}>{message("refreshNotifications")}</button>}
      </div>
      <NotificationPreferences language={language} />
      <p className="text-sm text-gray-400">{message("notificationReadOnly")}</p>
      {loaded ? (
        <>
          <NotificationList notifications={resource.data.notifications} unreadCount={resource.data.unreadCount} language={language} />
          {(page > 1 || pages > 1) && (
            <nav aria-label={message("notificationPages")} className="flex flex-wrap items-center justify-end gap-2 text-sm text-gray-300">
              <button type="button" className={button} disabled={page <= 1} onClick={() => setPage(Math.max(1, Math.min(page - 1, pages)))}>{message("previous")}</button>
              <span>{message("pageOf", { page, pages: pages || 1 })}</span>
              <button type="button" className={button} disabled={page >= pages || page >= 100000} onClick={() => setPage(page + 1)}>{message("next")}</button>
            </nav>
          )}
        </>
      ) : <SettingsLoadState status={resource.status} error={resource.error} retry={resource.refresh} loadingText={message("loadingNotifications")} />}
    </section>
  );
}
