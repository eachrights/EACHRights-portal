import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import Portfolio from "./Portfolio.jsx";

export default function Approvals({ approver, canSeeCosts }) {
  const [values, setValues] = useState([]);
  const [subs, setSubs] = useState([]);
  const [inds, setInds] = useState({});

  async function load() {
    if (!approver) return;
    const [v, s, i] = await Promise.all([
      supabase.from("indicator_values").select("*, indicators(name, unit, projects(code))").eq("status", "submitted").order("period"),
      supabase.from("form_submissions").select("*, forms(*, projects(code)), profiles(full_name)").eq("status", "submitted").order("created_at"),
      supabase.from("indicators").select("id, code, name"),
    ]);
    setValues(v.data || []); setSubs(s.data || []);
    setInds(Object.fromEntries((i.data || []).map((x) => [x.id, x])));
  }
  useEffect(() => { load(); }, [approver]);

  async function decide(table, id, status) {
    await supabase.from(table).update({ status }).eq("id", id);
    load();
  }
  const buttons = (table, id) => (
    <>
      <button onClick={() => decide(table, id, "approved")}>Approve</button>{" "}
      <button className="ghost" onClick={() => decide(table, id, "rejected")}>Reject</button>
    </>
  );

  return (
    <section>
      <h1>Approvals and portfolio</h1>
      {!approver && !canSeeCosts && <p className="empty">Approvals and the portfolio view are available to managers, the executive director, and finance.</p>}

      {approver && (
        <>
          <h3 style={{ marginTop: 0 }}>Waiting for review</h3>
          <p><small>Approving a submission from a form that feeds an indicator adds its value to that indicator automatically.</small></p>
          {values.length === 0 && subs.length === 0 && <p className="empty">Nothing is waiting for review.</p>}
          {values.length > 0 && (
            <table>
              <thead><tr><th>Project</th><th>Indicator</th><th>Period</th><th>Value</th><th></th></tr></thead>
              <tbody>
                {values.map((v) => (
                  <tr key={v.id}>
                    <td>{v.indicators?.projects?.code}</td><td>{v.indicators?.name}</td>
                    <td>{v.period}</td><td>{v.value} <small>{v.indicators?.unit}</small></td>
                    <td>{buttons("indicator_values", v.id)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {subs.length > 0 && (
            <>
              <h3>Form submissions</h3>
              {subs.map((s) => {
                const form = s.forms || {};
                const ind = inds[form.indicator_id];
                const d = new Date(s.created_at);
                const period = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
                const fed = ind && form.value_field_id ? s.answers?.[form.value_field_id] : null;
                return (
                  <div className="card" key={s.id}>
                    <p>
                      <strong>{form.title}</strong>{form.projects?.code ? ` (${form.projects.code})` : ""}<br />
                      <small>Submitted by {s.profiles?.full_name || "unknown"} on {d.toLocaleDateString()}</small>
                    </p>
                    <table>
                      <thead><tr><th>Question</th><th>Answer</th></tr></thead>
                      <tbody>
                        {(form.fields || []).map((f) => {
                          const a = s.answers?.[f.id];
                          const empty = a === undefined || a === null || a === "";
                          return <tr key={f.id}><td>{f.label}</td><td>{empty ? <small>No answer</small> : String(a)}</td></tr>;
                        })}
                      </tbody>
                    </table>
                    {ind && (
                      <p className="notice warn-note">
                        Approving adds {fed ?? "no value"} to {ind.code ? `${ind.code}: ` : ""}{ind.name} for the period starting {period}.
                      </p>
                    )}
                    <p>{buttons("form_submissions", s.id)}</p>
                  </div>
                );
              })}
            </>
          )}
        </>
      )}

      {canSeeCosts && (
        <>
          <h3>Portfolio</h3>
          <Portfolio />
        </>
      )}
    </section>
  );
}
