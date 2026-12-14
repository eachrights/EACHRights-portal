import { useEffect, useState } from "react";
import SignaturePad from "../components/SignaturePad.jsx";
import SignedImg from "../components/SignedImg.jsx";
import { getMySignature, saveMySignature, removeMySignature, listStamps, addStamp, updateStamp, toPng, stampsFor } from "../lib/signatures.js";
import { ROLES, ROLE_LABELS, rolesOf } from "../roles";

const who = (roles) => (roles?.length ? roles.map((r) => ROLE_LABELS[r] || r).join(", ") : "Any staff member");

function RolePicker({ value, onChange, disabled }) {
  const toggle = (r) => onChange(value.includes(r) ? value.filter((x) => x !== r) : [...value, r]);
  return (
    <div className="sig-roles">
      {ROLES.map((r) => <label key={r} className="inline"><input type="checkbox" checked={value.includes(r)} disabled={disabled} onChange={() => toggle(r)} /> {ROLE_LABELS[r]}</label>)}
    </div>
  );
}

// Your own signature (used when you approve leave, requisitions and report sign-offs) and the official stamps.
export default function Signatures({ profile, canManage }) {
  const [mine, setMine] = useState(undefined);
  const [mode, setMode] = useState("view");     // view | draw | upload
  const [blob, setBlob] = useState(null);       // the signature waiting to be saved
  const [raw, setRaw] = useState(null);         // a chosen file, kept so "clear the paper" can be switched on and off
  const [clean, setClean] = useState(true);
  const [preview, setPreview] = useState("");
  const [stamps, setStamps] = useState([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);       // { type: "ok" | "error", text }
  const ok = (text) => setNote({ type: "ok", text });
  const bad = (e) => setNote({ type: "error", text: e.message || String(e) });

  // new stamp
  const [sName, setSName] = useState("");
  const [sFile, setSFile] = useState(null);
  const [sClean, setSClean] = useState(true);
  const [sBlob, setSBlob] = useState(null);
  const [sPreview, setSPreview] = useState("");
  const [sRoles, setSRoles] = useState([]);
  const [editing, setEditing] = useState(null); // { id, roles }

  async function load() {
    try { setMine(await getMySignature(profile.id)); } catch (e) { setMine(null); bad(e); }
    try { setStamps(await listStamps()); } catch (e) { setStamps([]); if (!/not set up/.test(e.message)) bad(e); }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Turn a chosen photo or scan into a clean PNG, and show it.
  useEffect(() => {
    if (!raw) return undefined;
    let live = true;
    toPng(raw, { maxWidth: 900, maxHeight: 360, removeWhite: clean })
      .then((b) => { if (live) { setBlob(b); setNote(null); } })
      .catch((e) => { if (live) { setBlob(null); bad(e); } });
    return () => { live = false; };
  }, [raw, clean]);
  useEffect(() => {
    if (!blob) { setPreview(""); return undefined; }
    const u = URL.createObjectURL(blob);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);

  useEffect(() => {
    if (!sFile) { setSBlob(null); return undefined; }
    let live = true;
    toPng(sFile, { maxWidth: 600, maxHeight: 600, removeWhite: sClean })
      .then((b) => { if (live) { setSBlob(b); setNote(null); } })
      .catch((e) => { if (live) { setSBlob(null); bad(e); } });
    return () => { live = false; };
  }, [sFile, sClean]);
  useEffect(() => {
    if (!sBlob) { setSPreview(""); return undefined; }
    const u = URL.createObjectURL(sBlob);
    setSPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [sBlob]);

  const stopEditing = () => { setMode("view"); setBlob(null); setRaw(null); };

  async function saveSignature() {
    setBusy(true); setNote(null);
    try { await saveMySignature(profile.id, blob); stopEditing(); ok("Your signature is saved. It will be offered whenever you approve something."); await load(); }
    catch (e) { bad(e); }
    setBusy(false);
  }
  async function removeSignature() {
    if (!window.confirm("Remove your saved signature? Signatures you have already given stay on the records they were given on.")) return;
    setBusy(true); setNote(null);
    try { await removeMySignature(profile.id); ok("Your saved signature was removed."); await load(); } catch (e) { bad(e); }
    setBusy(false);
  }
  async function saveStamp() {
    setBusy(true); setNote(null);
    try {
      await addStamp({ name: sName, blob: sBlob, roles: sRoles });
      setSName(""); setSFile(null); setSRoles([]); setSBlob(null);
      ok("Stamp added.");
      await load();
    } catch (e) { bad(e); }
    setBusy(false);
  }
  async function change(id, patch, done) {
    setBusy(true); setNote(null);
    try { await updateStamp(id, patch); setEditing(null); ok(done); await load(); } catch (e) { bad(e); }
    setBusy(false);
  }

  const usable = stampsFor(stamps, rolesOf(profile));

  return (
    <section>
      <h1>Signature and stamps</h1>
      <p className="data-sub">Your signature goes on the things you approve: leave requests, requisitions (Finance and executive director) and the sign-off block on reports. Save it once here, or draw it each time you approve.</p>
      {note && <p className={note.type === "ok" ? "notice" : "error"}>{note.text}</p>}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>My signature</h3>
        {mine === undefined && <p className="empty">Loading…</p>}
        {mine && mode === "view" && <div className="sig-preview"><SignedImg path={mine.path} alt="Your saved signature" /></div>}
        {mine === null && mode === "view" && <p className="empty">You have not saved a signature yet.</p>}

        {mode === "view" && mine !== undefined && (
          <div className="row">
            <button onClick={() => { setMode("draw"); setBlob(null); setNote(null); }}>{mine ? "Draw a new one" : "Draw my signature"}</button>
            <button className="ghost" onClick={() => { setMode("upload"); setBlob(null); setRaw(null); setNote(null); }}>Upload a picture of it</button>
            {mine && <button className="ghost" onClick={removeSignature} disabled={busy}>Remove</button>}
          </div>
        )}

        {mode === "draw" && (
          <>
            <SignaturePad onChange={setBlob} />
            <div className="row" style={{ marginTop: ".6rem" }}>
              <button onClick={saveSignature} disabled={!blob || busy}>{busy ? "Saving…" : "Save signature"}</button>
              <button className="ghost" onClick={stopEditing} disabled={busy}>Cancel</button>
            </div>
          </>
        )}

        {mode === "upload" && (
          <>
            <label>Photo or scan of your signature on white paper
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { setRaw(e.target.files?.[0] || null); setBlob(null); }} />
            </label>
            <label className="inline" style={{ margin: ".5rem 0" }}><input type="checkbox" checked={clean} onChange={(e) => setClean(e.target.checked)} /> Remove the white paper and trim around it</label>
            {preview && <div className="sig-preview"><img src={preview} alt="Preview of your signature" /></div>}
            <div className="row" style={{ marginTop: ".6rem" }}>
              <button onClick={saveSignature} disabled={!blob || busy}>{busy ? "Saving…" : "Save signature"}</button>
              <button className="ghost" onClick={stopEditing} disabled={busy}>Cancel</button>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Official stamps</h3>
        <p><small>A stamp can be added beside your signature when you approve. Each stamp is limited to the roles it was set up for.</small></p>
        {usable.length === 0 && <p className="empty">No stamp is set up for your role.</p>}
        {usable.length > 0 && (
          <div className="sig-stamp-grid">
            {usable.map((s) => <figure key={s.id}><SignedImg path={s.path} alt={s.name} className="sig-stamp-img big" /><figcaption>{s.name}</figcaption></figure>)}
          </div>
        )}
      </div>

      {canManage && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Manage stamps</h3>
          <p><small>Upload each official stamp as a picture (a scan or a photo on white paper works). Choose who may use it. A stamp that is no longer in use is retired, not deleted, so records that already carry it keep showing it.</small></p>

          <div className="grid">
            <label>Stamp name<input value={sName} onChange={(e) => setSName(e.target.value)} placeholder="e.g. Finance: Paid" /></label>
            <label>Picture<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setSFile(e.target.files?.[0] || null)} /></label>
          </div>
          <label className="inline" style={{ margin: ".5rem 0" }}><input type="checkbox" checked={sClean} onChange={(e) => setSClean(e.target.checked)} /> Remove the white paper and trim around it</label>
          {sPreview && <div className="sig-preview"><img src={sPreview} alt="Preview of the stamp" style={{ maxHeight: 140 }} /></div>}
          <p style={{ margin: ".6rem 0 .3rem" }}><b>Who may use it</b> <small>(leave all unticked for any staff member)</small></p>
          <RolePicker value={sRoles} onChange={setSRoles} disabled={busy} />
          <div className="row" style={{ marginTop: ".6rem" }}>
            <button onClick={saveStamp} disabled={!sName.trim() || !sBlob || busy}>{busy ? "Saving…" : "Add stamp"}</button>
          </div>

          <div className="scroll" style={{ marginTop: "1rem" }}>
            <table>
              <thead><tr><th>Stamp</th><th>Who may use it</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {stamps.length === 0 && <tr><td colSpan="4" className="empty">No stamps yet.</td></tr>}
                {stamps.map((s) => (
                  <tr key={s.id}>
                    <td><SignedImg path={s.path} alt="" className="sig-stamp-img" /> {s.name}</td>
                    <td>
                      {editing?.id === s.id
                        ? <><RolePicker value={editing.roles} onChange={(roles) => setEditing({ id: s.id, roles })} disabled={busy} /><div className="row" style={{ marginTop: ".4rem" }}><button onClick={() => change(s.id, { roles: editing.roles }, "Saved.")} disabled={busy}>Save</button><button className="ghost" onClick={() => setEditing(null)}>Cancel</button></div></>
                        : who(s.roles)}
                    </td>
                    <td><span className={"tag " + (s.active ? "approved" : "")}>{s.active ? "In use" : "Retired"}</span></td>
                    <td>
                      {editing?.id !== s.id && <button className="ghost" onClick={() => setEditing({ id: s.id, roles: s.roles || [] })} disabled={busy}>Change who</button>}{" "}
                      <button className="ghost" onClick={() => change(s.id, { active: !s.active }, s.active ? "Stamp retired." : "Stamp restored.")} disabled={busy}>{s.active ? "Retire" : "Restore"}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
