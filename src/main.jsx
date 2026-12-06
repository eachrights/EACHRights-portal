import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";
createRoot(document.getElementById("root")).render(<App />);

// Offline support: only in the built app (npm run build), not while developing with npm run dev.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}

// After a new release, a tab that was open before it may ask for a page file that no longer exists. Reload once to pick up the new version.
window.addEventListener("vite:preloadError", () => {
  if (!sessionStorage.getItem("reloaded-for-update")) { sessionStorage.setItem("reloaded-for-update", "1"); window.location.reload(); }
});
