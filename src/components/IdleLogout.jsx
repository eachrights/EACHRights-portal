import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { IDLE_LOGOUT_MINUTES, IDLE_WARNING_SECONDS } from "../config";

const KEY = "portalLastActivity"; // shared between tabs, so activity in any tab keeps you signed in
const EVENTS = ["mousedown", "mousemove", "keydown", "scroll", "touchstart", "click", "wheel"];

// Signs the person out after a period without activity. Rendered only while signed in.
export default function IdleLogout() {
  const [left, setLeft] = useState(null); // seconds remaining once the warning is showing

  useEffect(() => {
    const limit = IDLE_LOGOUT_MINUTES * 60000;
    const warn = IDLE_WARNING_SECONDS * 1000;
    const read = () => { try { return Number(localStorage.getItem(KEY)) || Date.now(); } catch { return Date.now(); } };
    const touch = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* storage unavailable */ } };
    let done = false;

    function signOut() {
      if (done) return;
      done = true;
      try { sessionStorage.setItem("idleSignedOut", "1"); } catch { /* ignore */ }
      supabase.auth.signOut();
    }
    // Checks the clock, not a counter, so a laptop that slept past the limit is signed out when it wakes.
    function check() {
      const idle = Date.now() - read();
      if (idle >= limit) return signOut();
      setLeft(idle >= limit - warn ? Math.ceil((limit - idle) / 1000) : null);
    }
    let lastTouch = 0;
    function onActivity() {
      if (Date.now() - read() >= limit) return check(); // too late: expired while away
      const now = Date.now();
      if (now - lastTouch < 1000) return;
      lastTouch = now; touch(); setLeft(null);
    }
    const onVisible = () => { if (document.visibilityState === "visible") check(); };

    touch(); check();
    EVENTS.forEach((e) => window.addEventListener(e, onActivity, { passive: true, capture: true }));
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(check, 1000);
    return () => {
      clearInterval(timer);
      EVENTS.forEach((e) => window.removeEventListener(e, onActivity, { capture: true }));
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (left == null) return null;
  const m = Math.floor(left / 60), s = String(left % 60).padStart(2, "0");
  return (
    <div className="idle-warn" role="alertdialog" aria-live="assertive" aria-label="Inactivity warning">
      <div>
        <strong>Still there?</strong>
        <span>You will be signed out in {m}:{s} because of inactivity.</span>
      </div>
      <button onClick={() => { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* ignore */ } setLeft(null); }}>Stay signed in</button>
    </div>
  );
}
