import { Fragment, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { explain } from "../lib/crud";
import { diffSnapshots } from "../lib/frameworkFiles";

const when = (t) => (t ? new Date(t).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "");
const STATUS = { pending: "Waiting for sign-off", approved: "Signed off", rejected: "Rejected", superseded: "Replaced" };
const TAG = { pending: "pending", approved: "approved", rejected: "rejected", superseded: "" };

function DiffList({ changes }) {
  if (!changes.length) return <p><small>No differences.</small></p>;
  return (
    <ul className="diff">
      {changes.map((c, i) => (
        <li key={i} className={c.type}>
          <span className="diff-type">{{ added: "Added", removed: "Removed", changed: "Changed" }[c.type]}</span> {c.label}
          {c.fields.map((f) => (
            <div className="diff-field" key={f.label}>
              <small>{f.label}:</small> {f.from !== "" && f.from != null ? <del>{String(f.from)}</del> : <small>(empty)</small>} → {f.to !== "" && f.to != null ? <ins>{String(f.to)}</ins> : <small>(empty)</small>}
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}

export default function FrameworkVersions({ projectId, canEdit, canSignoff, myId, onChanged }) {
  const [versions, setVersions] = useState(null);
  const [live, setLive] = useState(null);
  const [names, setNames] = useState({});
  const [summary, setSummary] = useState("");
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const [v, s, p] = await Promise.all([
      supabase.from("framework_versions").select("*").eq("project_id", projectId).order("version_no", { ascending: false }),
      supabase.rpc("framework_snapshot", { p_project: projectId }),
      supabase.from("profiles").select("id, full_name"),
    ]);
    setVersions(v.data || []); setLive(s.data || { nodes: [], indicators: [] });
    setNames(Object.fromEntries((p.data || []).map((x) => [x.id, x.full_name || "Unnamed"])));
  }
  useEffect(() => { setVersions(null); setMsg(null); load(); }, [projectId]);

  if (!versions || !live) return <p className="loading">Loading versions…</p>;

  const approved = versions.find((v) => v.status === "approved");
  const pending = versions.find((v) => v.status === "pending");
  const baseline = pending || approved;               // what the live framework is compared with
  const unsigned = diffSnapshots(baseline?.snapshot, live);
  const empty = live.nodes.length === 0 && live.indicators.length === 0;

  async function run(fn, ok) {
    setBusy(true); setMsg(null);
    const { error } = await fn();
    setBusy(false);
    if (error) return setMsg({ type: "error", text: explain(error) });
    setMsg({ type: "ok", text: ok }); setSummary(""); setNote(""); await load(); onChanged?.();
  }
  const submit = () => run(() => supabase.rpc("submit_framework_version", { p_project: projectId, p_summary: summary }), "Submitted for sign-off");
  const decide = (v, approve) => run(() => supabase.rpc("decide_framework_version", { p_version: v.id, p_approve: approve, p_note: note }), approve ? `Version ${v.version_no} signed off` : `Version ${v.version_no} rejected`);
  const withdraw = (v) => window.confirm(`Withdraw version ${v.version_no}? It will be removed from the history.`) && run(() => supabase.rpc("withdraw_framework_version", { p_version: v.id }), "Version withdrawn");

  const diffFor = (v) => {
    const older = versions.filter((x) => x.version_no < v.version_no && x.status !== "rejected").sort((a, b) => b.version_no - a.version_no)[0];
    return diffSnapshots(older?.snapshot, v.snapshot);
  };

  return (
    <div>
      {msg && <p className={msg.type === "ok" ? "notice" : "error"}>{msg.text}</p>}

      <div className="card">
        {approved ? (
          <p style={{ margin: 0 }}><span className="tag approved">Signed off</span> <strong>Version {approved.version_no}</strong> is the approved framework, signed off by {names[approved.decided_by] || "unknown"} on {when(approved.decided_at)}.</p>
        ) : (
          <p style={{ margin: 0 }}><span className="tag pending">Not signed off</span> {pending ? "The first version is waiting for sign-off." : "This framework has no signed-off version yet."}</p>
        )}
        {pending && (
          <div className="pending-box">
            <p><strong>Version {pending.version_no}</strong> is waiting for sign-off. Submitted by {names[pending.submitted_by] || "unknown"} on {when(pending.submitted_at)}.</p>
            <p>{pending.change_summary}</p>
            <h4>What changed</h4>
            <DiffList changes={diffFor(pending)} />
            {canSignoff && pending.submitted_by !== myId && (
              <>
                <label>Reason (required if you reject)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
                <p className="row">
                  <button disabled={busy} onClick={() => decide(pending, true)}>Sign off</button>
                  <button className="danger" disabled={busy || !note.trim()} onClick={() => decide(pending, false)}>Reject</button>
                </p>
              </>
            )}
            {pending.submitted_by === myId && <p className="row"><small>You submitted this version, so someone else has to sign it off.</small><button className="ghost" disabled={busy} onClick={() => withdraw(pending)}>Withdraw</button></p>}
            {!canSignoff && pending.submitted_by !== myId && <p><small>Signing off is done by the M&E manager or the executive director.</small></p>}
          </div>
        )}
      </div>

      {!empty && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Changes since the {pending ? "submitted" : approved ? "signed-off" : "first"} version</h3>
          {baseline ? <DiffList changes={unsigned} /> : <p><small>The framework has {live.nodes.length} items and {live.indicators.length} indicators. Nothing has been submitted yet.</small></p>}
          {canEdit && !pending && (baseline ? unsigned.length > 0 : true) && (
            <>
              <label>What changed, and why?<textarea rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="For example: donor approved a revised outcome 2; target for PL1.2 lowered after baseline." /></label>
              <p><button disabled={busy || !summary.trim()} onClick={submit}>{approved ? "Submit changes for sign-off" : "Submit for sign-off"}</button></p>
            </>
          )}
          {baseline && !unsigned.length && !pending && <p><small>The live framework matches the signed-off version.</small></p>}
        </div>
      )}

      <h3>History</h3>
      {versions.length === 0 ? <p className="empty">No versions yet. The first one is created when the framework is submitted for sign-off.</p> : (
        <table>
          <thead><tr><th>Version</th><th>Status</th><th>Submitted</th><th>Decision</th><th></th></tr></thead>
          <tbody>
            {versions.map((v) => (
              <Fragment key={v.id}>
                <tr>
                  <td><strong>{v.version_no}</strong></td>
                  <td><span className={"tag " + TAG[v.status]}>{STATUS[v.status]}</span></td>
                  <td>{names[v.submitted_by] || "unknown"}<br /><small>{when(v.submitted_at)}</small></td>
                  <td>{v.decided_at ? <>{names[v.decided_by] || "unknown"}<br /><small>{when(v.decided_at)}</small></> : <small>Waiting</small>}</td>
                  <td><button className="ghost" onClick={() => setOpen(open === v.id ? null : v.id)}>{open === v.id ? "Hide" : "Details"}</button></td>
                </tr>
                {open === v.id && (
                  <tr><td colSpan={5}>
                    <p><strong>Why:</strong> {v.change_summary}</p>
                    {v.decision_note && <p><strong>Decision note:</strong> {v.decision_note}</p>}
                    <p><small>{v.snapshot.nodes.length} items, {v.snapshot.indicators.length} indicators in this version.</small></p>
                    <h4>Changes from the previous version</h4>
                    <DiffList changes={diffFor(v)} />
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
