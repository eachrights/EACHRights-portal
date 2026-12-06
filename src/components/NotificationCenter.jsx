import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "../supabaseClient";

// Notifications for the signed-in person (table: notifications, schema_v29.sql).
// - Loads the latest 100 and keeps them fresh: instantly through Supabase Realtime, and by checking every minute
//   (and when the tab is opened again or the phone is back online) in case Realtime is blocked.
// - A notification that arrives while the portal is open pops up as a small alert in the corner.
// - The number of unread ones shows on the sidebar item and in the browser tab title.
// Everything fails quietly (offline, or schema_v29.sql not run yet): the portal itself keeps working.

const Ctx = createContext({
  items: [], unread: 0, loaded: false, toasts: [],
  markRead: async () => {}, markAllRead: async () => {}, reload: async () => {}, dismissToast: () => {},
});
export const useNotifications = () => useContext(Ctx);

const TOAST_MS = 9000;

export function NotificationsProvider({ userId, children }) {
  const [items, setItems] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [toasts, setToasts] = useState([]);
  const seen = useRef(null); // ids already known; null until the first load so old items never pop up as alerts
  const baseTitle = useRef(document.title.replace(/^\(\d+\+?\)\s*/, ""));

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("notifications")
      .select("id, kind, title, body, link, created_at, read_at")
      .order("created_at", { ascending: false }).limit(100);
    if (error) return; // offline or not set up yet: keep what we have
    const list = data || [];
    if (seen.current === null) {
      seen.current = new Set(list.map((n) => n.id));
    } else {
      const fresh = list.filter((n) => !seen.current.has(n.id) && !n.read_at);
      list.forEach((n) => seen.current.add(n.id));
      if (fresh.length) setToasts((t) => [...fresh.slice(0, 3), ...t].slice(0, 3));
    }
    setItems(list);
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!userId) return undefined;
    seen.current = null;
    load();
    let channel;
    try {
      channel = supabase.channel("notifications-" + userId)
        .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, () => load())
        .subscribe();
    } catch { /* Realtime unavailable: the minute check below still works */ }
    const poll = setInterval(() => { if (!document.hidden && navigator.onLine) load(); }, 60000);
    const wake = () => { if (!document.hidden && navigator.onLine) load(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      if (channel) supabase.removeChannel(channel);
    };
  }, [userId, load]);

  const unread = items.filter((n) => !n.read_at).length;
  useEffect(() => {
    document.title = unread ? `(${unread > 99 ? "99+" : unread}) ${baseTitle.current}` : baseTitle.current;
    return () => { document.title = baseTitle.current; };
  }, [unread]);

  const markRead = useCallback(async (ids) => {
    const list = [].concat(ids).filter(Boolean);
    if (!list.length) return;
    const now = new Date().toISOString();
    setItems((cur) => cur.map((n) => (list.includes(n.id) && !n.read_at ? { ...n, read_at: now } : n)));
    await supabase.from("notifications").update({ read_at: now }).in("id", list).is("read_at", null);
  }, []);

  const markAllRead = useCallback(async () => {
    const now = new Date().toISOString();
    setItems((cur) => cur.map((n) => (n.read_at ? n : { ...n, read_at: now })));
    await supabase.from("notifications").update({ read_at: now }).is("read_at", null);
  }, []);

  const dismissToast = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  return (
    <Ctx.Provider value={{ items, unread, loaded, toasts, markRead, markAllRead, reload: load, dismissToast }}>
      {children}
    </Ctx.Provider>
  );
}

// Unread count on the sidebar item.
export function UnreadBadge() {
  const { unread } = useNotifications();
  if (!unread) return null;
  return <span className="nav-badge" aria-label={`${unread} unread`}>{unread > 99 ? "99+" : unread}</span>;
}

function Toast({ n, go }) {
  const { dismissToast, markRead } = useNotifications();
  useEffect(() => {
    const t = setTimeout(() => dismissToast(n.id), TOAST_MS);
    return () => clearTimeout(t);
  }, [n.id, dismissToast]);
  const open = () => { markRead(n.id); dismissToast(n.id); go(n.link || "notifications"); };
  return (
    <div className="toast">
      <button type="button" className="toast-main" onClick={open}>
        <strong>{n.title}</strong>
        {n.body && <span>{n.body}</span>}
      </button>
      <button type="button" className="toast-x" aria-label="Dismiss" onClick={() => dismissToast(n.id)}>×</button>
    </div>
  );
}

// Pop-up alerts for notifications that arrive while the portal is open.
export function NotificationToasts({ go }) {
  const { toasts } = useNotifications();
  if (!toasts.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((n) => <Toast key={n.id} n={n} go={go} />)}
    </div>
  );
}
