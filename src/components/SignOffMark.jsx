import SignedImg from "./SignedImg.jsx";
import { signerTitle, signedWhen, decisionWord } from "../lib/signatures.js";

// One recorded signature: the signature image, the stamp if one was applied, and who signed, in what role and when.
export default function SignOffMark({ s, label }) {
  if (!s) return null;
  const title = signerTitle(s);
  return (
    <div className="sign-mark">
      <div className="sign-mark-art">
        <SignedImg path={s.signature_path} alt={`Signature of ${s.signer_name}`} className="sign-mark-sig" />
        {s.stamp_path && <SignedImg path={s.stamp_path} alt={s.stamp_name || "Stamp"} className="sign-mark-stamp" />}
      </div>
      <div className="sign-mark-text">
        <b>{label ? `${label}: ` : ""}{s.signer_name}</b>{title ? `, ${title}` : ""}
        <small>{decisionWord(s.decision)} {signedWhen(s.signed_at)}{s.stamp_name ? ` · ${s.stamp_name}` : ""}</small>
      </div>
    </div>
  );
}

// The Finance and executive director signatures on a requisition.
export function ReqSignOffs({ r, signs }) {
  const f = signs?.[`${r.id}|finance`], e = signs?.[`${r.id}|executive_director`];
  if (!f && !e) return null;
  return (
    <div className="sign-marks">
      {f && <SignOffMark s={f} label="Finance" />}
      {e && <SignOffMark s={e} label="Executive director" />}
    </div>
  );
}
