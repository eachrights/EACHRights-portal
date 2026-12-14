import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { supabase } from "../../supabaseClient";
import { ORG_NAME, LOGO_SRC } from "../../config";

export default function QrPoster() {
  const [token, setToken] = useState(null);
  const [img, setImg] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { document.body.dataset.print = "poster"; return () => { delete document.body.dataset.print; }; }, []);
  useEffect(() => {
    supabase.from("attendance_security").select("qr_token").maybeSingle()
      .then(({ data, error }) => (error || !data ? setMsg({ ok: false, text: error?.message || "No permission to read the QR code." }) : setToken(data.qr_token)));
  }, []);

  // The code opens the portal with ?clock=<secret>; the app keeps it through sign-in (see App.jsx)
  useEffect(() => {
    if (!token) return;
    QRCode.toDataURL(`${window.location.origin}/?clock=${encodeURIComponent(token)}`, { width: 900, margin: 1, errorCorrectionLevel: "M", color: { dark: "#053f22", light: "#ffffff" } })
      .then(setImg).catch(() => setMsg({ ok: false, text: "Could not draw the QR code." }));
  }, [token]);

  async function rotate() {
    if (!window.confirm("Make a new QR code? The one already printed stops working, so you will need to print and put up the new one.")) return;
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc("rotate_qr_token");
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setToken(data); setMsg({ ok: true, text: "New QR code made. Print it and replace the old one." });
  }

  return (
    <>
      <style>{"@media print { @page { size: A4 portrait; margin: 0; } }"}</style>
      <div className="card att-noprint">
        <div className="row att-head">
          <div>
            <h3>QR poster</h3>
            <small>Print this A4 poster and put it up at the office. Staff scan it with their phone camera, sign in the first time only, then confirm. It only works on the office network, so a photo of it is useless away from the office. If a photo is ever shared around, make a new code.</small>
          </div>
          <div className="row">
            <button className="ghost" onClick={rotate} disabled={busy || !token}>Make a new code</button>
            <button onClick={() => window.print()} disabled={!img}>Print poster</button>
          </div>
        </div>
        {msg && <p className={msg.ok ? "att-banner ok" : "att-banner bad"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
        <small>In the print window choose A4, margins None, and turn on background graphics.</small>
      </div>
      <div id="att-poster" className="att-poster">
        <div className="att-poster-head"><div className="att-poster-logo"><img src={LOGO_SRC} alt={ORG_NAME} /></div><p>Staff attendance</p></div>
        <h2>Clock in &amp; out</h2>
        <p className="att-poster-sub">Scan with your phone camera</p>
        <div className="att-poster-qr">{img ? <img src={img} alt="QR code for clocking in" /> : <span className="muted">{msg ? "" : "Loading…"}</span>}</div>
        <ol className="att-poster-steps">
          <li><b>1</b>Connect to the office Wi-Fi</li>
          <li><b>2</b>Scan this code with your camera</li>
          <li><b>3</b>Tap confirm to clock in or out</li>
        </ol>
        <p className="att-poster-foot">Works on the office network only</p>
      </div>
    </>
  );
}
