import { useEffect, useState } from "react";
import SignaturePad from "./SignaturePad.jsx";
import SignedImg from "./SignedImg.jsx";
import { getMySignature, saveMySignature, uploadDrawn, listStamps, stampsFor } from "../lib/signatures.js";
import { rolesOf } from "../roles";

// Asks the person to sign (and stamp) before a decision is recorded. Two ways to sign:
//   1. use the signature they saved on the "Signature & stamps" page, or
//   2. draw one now, optionally keeping it as their saved signature.
// onConfirm({ method, path, stampId }) does the real work; if it throws, the message is shown here and the dialog stays open.
export default function SignDialog({ profile, title, intro, confirmLabel = "Sign", onCancel, onConfirm }) {
  const [mine, setMine] = useState(undefined);   // undefined while loading, null when they have none, otherwise { path }
  const [stamps, setStamps] = useState([]);
  const [mode, setMode] = useState("saved");
  const [blob, setBlob] = useState(null);
  const [keep, setKeep] = useState(false);
  const [stampId, setStampId] = useState(null);  // null = not chosen yet, "" = no stamp, otherwise a stamp id
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    getMySignature(profile.id)
      .then((m) => { if (live) { setMine(m); setMode(m ? "saved" : "draw"); } })
      .catch((e) => { if (live) { setMine(null); setMode("draw"); setError(e.message); } });
    listStamps()
      .then((all) => {
        if (!live) return;
        const ok = stampsFor(all, rolesOf(profile));
        setStamps(ok);
        if (ok.length === 1) setStampId(ok[0].id); // a single stamp is chosen for them; with several they must choose
      })
      .catch(() => { /* no stamps available: signing still works without one */ });
    return () => { live = false; };
  }, [profile.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const haveSignature = mode === "saved" ? !!mine : !!blob;
  const stampOk = stamps.length < 2 || stampId !== null;
  const ready = !busy && mine !== undefined && haveSignature && stampOk;

  async function go() {
    setBusy(true); setError("");
    try {
      let method = "saved", path = mine?.path;
      if (mode === "draw") {
        method = "drawn";
        path = keep ? await saveMySignature(profile.id, blob) : await uploadDrawn(profile.id, blob);
      }
      await onConfirm({ method, path, stampId: stampId || null });
    } catch (e) {
      setError(e.message || String(e));
      setBusy(false);
    }
  }

  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div className="modal sign-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div><h2>{title}</h2>{intro && <p className="muted" style={{ margin: 0 }}>{intro}</p>}</div>
          <button type="button" className="ghost" onClick={onCancel} disabled={busy}>Close</button>
        </div>
        <div className="modal-body">
          <div className="sig-modes">
            <label className="inline"><input type="radio" name="sigmode" checked={mode === "saved"} disabled={!mine || busy} onChange={() => setMode("saved")} /> Use my saved signature</label>
            <label className="inline"><input type="radio" name="sigmode" checked={mode === "draw"} disabled={busy} onChange={() => { setMode("draw"); setBlob(null); }} /> Draw a new signature</label>
          </div>

          {mode === "saved" && (mine
            ? <div className="sig-preview"><SignedImg path={mine.path} alt="Your saved signature" /></div>
            : <p className="empty">{mine === undefined ? "Loading…" : "You have no saved signature yet. Draw one instead."}</p>)}

          {mode === "draw" && (
            <>
              <SignaturePad onChange={setBlob} />
              <label className="inline" style={{ marginTop: ".5rem" }}><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep this as my saved signature</label>
            </>
          )}

          {stamps.length > 0 && (
            <fieldset className="sig-stamps">
              <legend>Stamp</legend>
              {stamps.map((s) => (
                <label key={s.id} className={"sig-stamp" + (stampId === s.id ? " on" : "")}>
                  <input type="radio" name="stamp" checked={stampId === s.id} disabled={busy} onChange={() => setStampId(s.id)} />
                  <SignedImg path={s.path} alt="" className="sig-stamp-img" />
                  <span>{s.name}</span>
                </label>
              ))}
              <label className={"sig-stamp none" + (stampId === "" ? " on" : "")}>
                <input type="radio" name="stamp" checked={stampId === ""} disabled={busy} onChange={() => setStampId("")} />
                <span>No stamp</span>
              </label>
              {stamps.length > 1 && stampId === null && <small>Choose which stamp to apply, or "No stamp".</small>}
            </fieldset>
          )}

          <p className="sig-declare"><small>Your name, role, signature and the time are recorded with this decision. They cannot be changed afterwards.</small></p>
          {error && <p className="error">{error}</p>}
        </div>
        <div className="modal-foot">
          <button type="button" className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" onClick={go} disabled={!ready}>{busy ? "Saving…" : confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
