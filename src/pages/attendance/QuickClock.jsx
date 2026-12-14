import { useEffect, useState } from "react";
import { supabase } from "../../supabaseClient";
import { LOGO_SRC, ORG_NAME } from "../../config";
import { getDeviceId, guessPhoneName } from "../../lib/device.js";

const KEY = "quickClock"; // { key, userId }, kept by this phone's browser
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
const forget = () => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } };
const token = () => { try { return sessionStorage.getItem("clockToken") || ""; } catch { return ""; } };

export const canQuickClock = () => !!(token() && read()?.key);

// Shown instead of the sign-in page when a phone that has been set up scans the office QR code.
export default function QuickClock({ onExit }) {
  const [who, setWho] = useState(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);

  async function call(confirm) {
    setBusy(true); setError("");
    const { data, error } = await supabase.rpc("quick_clock", { p_token: token(), p_key: read()?.key, p_confirm: confirm });
    setBusy(false);
    if (error) {
      if (/not recognised/.test(error.message)) forget();
      return setError(error.message);
    }
    if (!confirm) return setWho(data);
    try { sessionStorage.removeItem("clockToken"); } catch { /* ignore */ }
    const at = new Date(data.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    setDone(`${data.action === "clocked_out" ? "Clocked out" : "Clocked in"} at ${at}.`);
  }
  useEffect(() => { call(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <main className="qc">
      <img src={LOGO_SRC} alt={ORG_NAME} />
      {who && <h1>{who.name}</h1>}
      {done ? <p className="notice" role="status">{done} You can close this page.</p>
        : who ? <button className="qc-btn" onClick={() => call(true)} disabled={busy}>{busy ? "Checking…" : who.clocked_in ? "Clock out" : "Clock in"}</button>
        : !error && <p>Checking this phone…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {!done && <button className="ghost" onClick={onExit}>Sign in instead</button>}
    </main>
  );
}

export const quickClockIsOn = (userId) => read()?.userId === userId;

// Sets this phone up (used by the switch below, and automatically after a first clock-in from the QR code).
export async function enableQuickClockHere(userId) {
  const { data, error } = await supabase.rpc("enable_quick_clock", { p_device: getDeviceId(), p_label: guessPhoneName() });
  if (error) throw new Error(error.message);
  try { localStorage.setItem(KEY, JSON.stringify({ key: data, userId })); }
  catch { throw new Error("This browser cannot remember the setting. Turn off private browsing and try again."); }
}

// The switch on My attendance that sets this phone up.
export function QuickClockSetup({ userId, onChange }) {
  const [on, setOn] = useState(() => read()?.userId === userId);
  const [error, setError] = useState("");
  async function toggle() {
    setError("");
    if (on) {
      const { error } = await supabase.rpc("disable_quick_clock", { p_device: getDeviceId() });
      if (error) return setError(error.message);
      forget(); setOn(false);
    } else {
      try { await enableQuickClockHere(userId); setOn(true); }
      catch (e) { return setError(e.message); }
    }
    onChange?.();
  }
  return (
    <div className="card qc-setup">
      <p>{on ? "This phone can clock you in and out without signing in. Just scan the office QR code."
        : "On your own phone? Turn this on once, and scanning the office QR code will not ask you to sign in."}</p>
      <button className={on ? "ghost" : ""} onClick={toggle}>{on ? "Turn off" : "Clock without signing in"}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
