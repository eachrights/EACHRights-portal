import { createClient } from "@supabase/supabase-js";

// The sign-in is kept per browser tab (sessionStorage), not shared between tabs (localStorage).
// A link opened in a new tab asks for login, closing the tab signs you out, and a refresh keeps you signed in.
try {
  Object.keys(window.localStorage)
    .filter((k) => k.startsWith("sb-") && k.endsWith("-auth-token"))
    .forEach((k) => window.localStorage.removeItem(k)); // remove sessions saved by earlier versions
} catch { /* storage unavailable */ }

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
  { auth: { storage: window.sessionStorage, persistSession: true } }
);
