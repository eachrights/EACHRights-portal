import { useEffect, useMemo, useRef, useState } from "react";
import SignDialog from "./SignDialog.jsx";
import SignedImg from "./SignedImg.jsx";
import { recordSignOff, withdrawReportSignOff, signerTitle, loadReportRules, flagReportChanged } from "../lib/signatures.js";
import { REPORT_STEPS, DEFAULT_RULES, stepStates, anyChanged, nextBox, rolesText } from "../lib/reportFlow.js";
import { rolesOf } from "../roles";

export { REPORT_STEPS };

// The sign-off block at the bottom of a report. Each box is signed by a different person, each in their own login, so nobody
// signs for someone else. The boxes are signed in order (prepared, reviewed, approved) and only by the roles chosen for each box.
// A signed box shows the signature, stamp, name, title and date; an unsigned one prints as blank lines for a hand signature.
// `signs` maps "<report key>|<step>" to the recorded signature. `info` ({ title, filters }) lets the report be opened again
// from the "Waiting for you" list.
export default function ReportSignOff({ profile, reportKey, hash, signs, info, onChanged }) {
  const [signing, setSigning] = useState(null);   // the step being signed
  const [error, setError] = useState("");
  const [rules, setRules] = useState(DEFAULT_RULES);
  const flagged = useRef("");

  useEffect(() => { let live = true; loadReportRules().then((r) => { if (live && r) setRules({ ...DEFAULT_RULES, ...r }); }); return () => { live = false; }; }, []);

  const states = useMemo(
    () => stepStates({ rules, signs, reportKey, hash, myId: profile.id, myRoles: rolesOf(profile) }),
    [rules, signs, reportKey, hash, profile]);
  const changed = anyChanged(states);
  const next = nextBox(states);

  // Figures that no longer match what was signed: tell the database once, so the report goes back to the preparer.
  useEffect(() => {
    if (!changed || !hash || flagged.current === reportKey + hash) return;
    flagged.current = reportKey + hash;
    flagReportChanged(reportKey, hash);
  }, [changed, hash, reportKey]);

  async function confirm(sig) {
    await recordSignOff({ type: "report", id: reportKey, step: signing, hash, title: info?.title, filters: info?.filters, ...sig });
    setSigning(null);
    onChanged();
  }
  async function withdraw(row) {
    if (!window.confirm("Withdraw your signature from this report?")) return;
    setError("");
    try { await withdrawReportSignOff(row.id); onChanged(); } catch (e) { setError(e.message); }
  }

  const role = REPORT_STEPS.find(([id]) => id === signing)?.[1] || "";
  return (
    <div className="report-sign">
      <h3>Sign-off</h3>
      <ol className="sign-flow no-print">
        {states.map((s, i) => (
          <li key={s.id} className={"sign-flow-" + (s.state === "signed" ? "done" : s.state === "changed" ? "changed" : next?.id === s.id ? "next" : "todo")}>
            <span>{i + 1}</span> {s.label.replace(" by", "")}
          </li>
        ))}
      </ol>
      {changed && (
        <p className="sign-changed-banner no-print">
          The figures in this report have changed since it was signed. The signatures below are out of date. The person who prepared it must sign again ({rolesText(rules.prepared)}); signing again clears the later signatures and sends the report on once more.
        </p>
      )}
      {!changed && next && <p className="sign-next no-print"><small>Next: <b>{next.label}</b> ({next.who}).</small></p>}
      {error && <p className="error no-print">{error}</p>}
      <div className="sign-grid">
        {states.map((s) => {
          const row = s.row;
          return (
            <div key={s.id} className={"sign-box" + (s.state === "changed" ? " is-changed" : "")}>
              <b>{s.label}</b>
              {row ? (
                <>
                  <div className="sign-art">
                    <SignedImg path={row.signature_path} alt={`Signature of ${row.signer_name}`} className="sign-art-sig" />
                    {row.stamp_path && <SignedImg path={row.stamp_path} alt={row.stamp_name || "Stamp"} className="sign-art-stamp" />}
                  </div>
                  <div className="sign-line"><span>Name: {row.signer_name}</span></div>
                  <div className="sign-line"><span>Title: {signerTitle(row)}</span></div>
                  <div className="sign-line"><span>Date: {new Date(row.signed_at).toLocaleDateString()}</span></div>
                  {s.state === "changed" && <p className="sign-changed"><small>Out of date: the figures changed after this was signed.</small></p>}
                  {s.canResign && <button type="button" className="no-print" style={{ marginTop: ".6rem" }} onClick={() => { setError(""); setSigning(s.id); }}>Sign again</button>}
                  {row.signer_id === profile.id && <button type="button" className="ghost no-print" onClick={() => withdraw(row)}>Withdraw my signature</button>}
                </>
              ) : (
                <>
                  <div className="sign-line"><span>Name{s.id === "prepared" ? `: ${profile.full_name}` : ""}</span></div>
                  <div className="sign-line"><span>Title</span></div>
                  <div className="sign-line tall"><span>Signature</span></div>
                  <div className="sign-line"><span>Date</span></div>
                  {s.state === "open" && <button type="button" className="no-print" style={{ marginTop: ".6rem" }} onClick={() => { setError(""); setSigning(s.id); }}>Sign here</button>}
                  {s.note && <p className="sign-state no-print"><small>{s.note}</small></p>}
                </>
              )}
            </div>
          );
        })}
      </div>
      {signing && (
        <SignDialog
          profile={profile}
          title={`Sign this report (${role.toLowerCase()})`}
          intro="Your signature is kept with this report as it stands now. If the figures change later, the report will say so and go back to the person who prepared it."
          confirmLabel="Sign report"
          onCancel={() => setSigning(null)}
          onConfirm={confirm}
        />
      )}
    </div>
  );
}
