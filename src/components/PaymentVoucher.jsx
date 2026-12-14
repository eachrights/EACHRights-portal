import SignedImg from "./SignedImg.jsx";
import CurrencySelect from "./CurrencySelect.jsx";
import { FileInput, FileLinks } from "./Evidence.jsx";

// The EACHRights payment voucher, laid out exactly like the paper form: logo top right, "PAYMENT VOUCHER", then
//   1. Generation of cheque   2. Approval of payment (account signatories)   3. Closure of voucher   4. Cheque collection
// plus one addition, the supporting documents box. The same sheet is the form (editable) and the printout (read only).

const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function below1000(n) {
  const h = Math.floor(n / 100), rest = n % 100;
  const t = rest < 20 ? ONES[rest] : TENS[Math.floor(rest / 10)] + (rest % 10 ? "-" + ONES[rest % 10] : "");
  return [h ? ONES[h] + " hundred" : "", h && t ? "and" : "", t].filter(Boolean).join(" ");
}
export function amountInWords(amount, cur) {
  const abs = Math.abs(Number(amount) || 0), whole = Math.floor(abs), cents = Math.round((abs - whole) * 100);
  let n = whole; const out = [];
  for (const [v, name] of [[1e9, "billion"], [1e6, "million"], [1e3, "thousand"]]) if (n >= v) { out.push(below1000(Math.floor(n / v)) + " " + name); n %= v; }
  if (n > 0 || !out.length) out.push(below1000(n) || "zero");
  const w = out.join(", ");
  return `${w.charAt(0).toUpperCase() + w.slice(1)}${cents ? ` and ${cents}/100` : ""} ${cur || ""} only`.replace(/\s+/g, " ").trim();
}

const money = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : "");
const KINDS = [["transport", "Transport"], ["accommodation", "Accommodation"], ["per_diem", "Per diem"], ["meals", "Meals"], ["supplies", "Supplies"], ["other", "Other"]];
const kindLabel = (k) => KINDS.find(([v]) => v === k)?.[1] || k;
const lineTotal = (l) => (Number(l.quantity) || 0) * (Number(l.unit_cost) || 0);

function SignCell({ s }) {
  if (!s?.signature_path && !s?.stamp_path) return <td className="pv-sigcell" />;
  return (
    <td className="pv-sigcell">
      {s.signature_path && <SignedImg path={s.signature_path} alt={`Signature of ${s.signer_name}`} className="pv-sig" />}
      {s.stamp_path && <SignedImg path={s.stamp_path} alt="Stamp" className="pv-stamp" />}
    </td>
  );
}
const shortDate = (s) => (s ? new Date(s.signed_at).toLocaleDateString(undefined, { day: "numeric", month: "numeric", year: "numeric" }) : "");

// v: what to show. ed: the editor (form state and handlers), only when editable.
// fin: the cells Finance fills in, { values, set(key) => onChange }, shown only while Finance reviews.
export default function PaymentVoucher({ v, ed, fin, docs = [], onDocs }) {
  const editable = !!ed;
  const cur = v.currency;
  const lines = v.lines;
  const total = lines.reduce((s, l) => s + lineTotal(l), 0);
  const project = ed ? ed.projects.find((p) => p.id === ed.form.project_id) : null;
  const code = ed ? project?.code : v.projectCode;
  const donor = ed ? project?.donor : v.donor;

  return (
    <article id="req-voucher" className="pv">
      <header className="pv-head">
        <img src="/logo.png" alt="EACHRights" className="pv-logo" />
      </header>
      <h2 className="pv-title">PAYMENT VOUCHER</h2>
      <h3 className="pv-sec">1. GENERATION OF CHEQUE</h3>

      <table className="pv-t">
        <colgroup><col style={{ width: "17%" }} /><col style={{ width: "24%" }} /><col style={{ width: "12%" }} /><col style={{ width: "15%" }} /><col style={{ width: "10%" }} /><col style={{ width: "22%" }} /></colgroup>
        <thead>
          <tr><th>DATE OF REQUEST</th><th>PAYEE</th><th>CHEQUE NO.</th><th>DATE OF CHEQUE</th><th>DONOR</th><th>ACCOUNT NO</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>{v.dateOfRequest}</td>
            <td>{editable ? <input className="pv-in" value={ed.form.payee} onChange={ed.set("payee")} placeholder={v.preparedName} aria-label="Payee" /> : fin ? <input className="pv-in" value={fin.values.payee} onChange={fin.set("payee")} placeholder={v.preparedName} aria-label="Payee" /> : v.payee}</td>
            <td className="pv-fill">{fin ? <input className="pv-in" value={fin.values.chequeNo} onChange={fin.set("chequeNo")} aria-label="Cheque number" /> : v.chequeNo}</td>
            <td className="pv-fill">{fin ? <input type="date" className="pv-in pv-date" value={fin.values.chequeDate} onChange={fin.set("chequeDate")} aria-label="Date of cheque" /> : v.chequeDate ? day(v.chequeDate) : ""}</td>
            <td>{donor}</td>
            <td className="pv-fill">{fin ? <input className="pv-in" value={fin.values.accountNo} onChange={fin.set("accountNo")} aria-label="Account number" /> : v.accountNo}</td>
          </tr>
          <tr className="pv-h"><th>CODE</th><th colSpan="4">DESCRIPTION OF REQUISITION/ACTIVITY</th><th>TOTAL</th></tr>

          <tr>
            <td rowSpan={lines.length + 1 + (editable ? 1 : 0)} className="pv-code">
              {editable ? (
                <select className="pv-in" value={ed.form.project_id} onChange={ed.set("project_id")} aria-label="Project">
                  <option value="">No project</option>
                  {ed.projects.map((p) => <option key={p.id} value={p.id}>{p.code}: {p.name}</option>)}
                </select>
              ) : fin ? <input className="pv-in" value={fin.values.code} onChange={fin.set("code")} placeholder={code || "Code"} aria-label="Code" /> : (v.voucherCode || code)}
            </td>
            <td colSpan="4" className="pv-desc">
              {editable
                ? <textarea className="pv-in" rows="3" value={ed.form.purpose} onChange={ed.set("purpose")} placeholder="Describe the requisition or activity, e.g. Community training in Kisumu *" aria-label="Description" />
                : v.purpose}
              {(editable || v.destination) && (
                <div className="pv-trip">
                  {editable ? (
                    <>
                      <label>Destination <input className="pv-in" value={ed.form.destination} onChange={ed.set("destination")} placeholder="for a trip" /></label>
                      <label>Departure <input type="date" className="pv-in" value={ed.form.depart_date} onChange={ed.set("depart_date")} disabled={!ed.trip} /></label>
                      <label>Return <input type="date" className="pv-in" value={ed.form.return_date} min={ed.form.depart_date || undefined} onChange={ed.set("return_date")} disabled={!ed.trip} /></label>
                    </>
                  ) : <span>Trip: {v.destination}, {day(v.depart_date)} to {day(v.return_date)}</span>}
                </div>
              )}
            </td>
            <td className="pv-num" />
          </tr>
          {lines.map((l, i) => (
            <tr key={l.id || i} className="pv-line">
              <td colSpan="4">
                {editable ? (
                  <div className="pv-lineedit">
                    <select className="pv-in" value={l.kind} onChange={(e) => ed.setLine(i, "kind", e.target.value)} aria-label="Type">{KINDS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
                    <input className="pv-in grow" value={l.description} onChange={(e) => ed.setLine(i, "description", e.target.value)} placeholder="Details (optional), e.g. Return bus fare Nairobi to Kilifi" aria-label="Item" />
                    <span className="pv-qty">
                      <input className="pv-in pv-n" type="number" min="0" step="any" value={l.quantity} onChange={(e) => ed.setLine(i, "quantity", e.target.value)} aria-label="Quantity" title="Quantity" />
                      <span>×</span>
                      <input className="pv-in pv-n wide" type="number" min="0" step="any" value={l.unit_cost} onChange={(e) => ed.setLine(i, "unit_cost", e.target.value)} placeholder={cur ? `Unit cost ${cur}` : "Unit cost"} aria-label="Unit cost" title="Unit cost" />
                    </span>
                    <button type="button" className="pv-x no-print" onClick={() => ed.removeLine(i)} disabled={lines.length === 1} aria-label="Remove line">×</button>
                  </div>
                ) : <span>{l.description || kindLabel(l.kind)} <small>({money(l.quantity)} × {money(l.unit_cost)})</small></span>}
              </td>
              <td className="pv-num">{money(editable ? lineTotal(l) : l.amount)}</td>
            </tr>
          ))}
          {editable && (
            <tr className="no-print"><td colSpan="5"><button type="button" className="pv-add" onClick={ed.addLine}>+ Add line</button></td></tr>
          )}
          <tr className="pv-h"><th colSpan="5">OVERALL TOTAL {cur ? `(${cur})` : ""}</th><th className="pv-num">{money(total)}</th></tr>
          <tr><td colSpan="6" className="pv-words"><b>AMOUNT IN WORDS IN {cur || "KES"}: </b>{amountInWords(total, cur)}</td></tr>
        </tbody>
      </table>

      {editable && (
        <div className="pv-money no-print">
          <label>Currency <small>{ed.projCur ? `(the project budget is in ${ed.projCur})` : ""}</small>
            <CurrencySelect className="pv-in boxed" value={ed.form.currency} onChange={(v) => ed.setForm({ ...ed.form, currency: v })}
              blankLabel={ed.projCur ? `Project currency (${ed.projCur})` : "Choose a currency"} aria-label="Currency" />
          </label>
          {ed.needsRate && (
            <label>Exchange rate <small>(1 {cur} = how many {ed.projCur}?)</small>
              <input className="pv-in boxed" type="number" min="0" step="any" value={ed.form.rate} onChange={ed.set("rate")} />
            </label>
          )}
        </div>
      )}
      {v.exchangeNote && <p className="pv-fine">{v.exchangeNote}</p>}

      <table className="pv-t pv-sign3">
        <colgroup><col style={{ width: "13%" }} /><col style={{ width: "21%" }} /><col style={{ width: "13%" }} /><col style={{ width: "21%" }} /><col style={{ width: "13%" }} /><col style={{ width: "19%" }} /></colgroup>
        <tbody>
          <tr><th>PREPARED BY:</th><td>{v.preparedName}</td><th>CHECKED BY:</th><td>{v.checked?.signer_name}</td><th>AUTHORIZED BY</th><td>{v.authorized?.signer_name}</td></tr>
          <tr><th>TITLE</th><td>{v.preparedTitle}</td><th>TITLE</th><td>Finance Officer</td><th>TITLE</th><td>Executive Director</td></tr>
          <tr><th>SIGNATURE</th><td className="pv-sigcell" /><th>SIGNATURE</th><SignCell s={v.checked} /><th>SIGNATURE</th><SignCell s={v.authorized} /></tr>
          <tr><th>DATE</th><td>{v.preparedDate}</td><th>DATE</th><td>{shortDate(v.checked)}</td><th>DATE</th><td>{shortDate(v.authorized)}</td></tr>
        </tbody>
      </table>

      <h3 className="pv-sec">2. APPROVAL OF PAYMENT (ACCOUNT SIGNATORIES)</h3>
      <table className="pv-t pv-sign2">
        <colgroup><col style={{ width: "13%" }} /><col style={{ width: "37%" }} /><col style={{ width: "13%" }} /><col style={{ width: "37%" }} /></colgroup>
        <tbody>
          <tr><th>NAME</th><td>{fin ? <input className="pv-in" value={fin.values.sig1} onChange={fin.set("sig1")} aria-label="First signatory" /> : v.sig1}</td><th>NAME</th><td>{fin ? <input className="pv-in" value={fin.values.sig2} onChange={fin.set("sig2")} aria-label="Second signatory" /> : v.sig2}</td></tr>
          <tr><th>SIGNATURE</th><td className="pv-sigcell" /><th>SIGNATURE</th><td className="pv-sigcell" /></tr>
          <tr><th>DATE</th><td /><th>DATE</th><td /></tr>
        </tbody>
      </table>

      <h3 className="pv-sec">3. CLOSURE OF VOUCHER (OFFICER, FINANCE DEPARTMENT, EXECUTIVE DIRECTOR)</h3>
      <table className="pv-t pv-sign3">
        <colgroup><col style={{ width: "13%" }} /><col style={{ width: "21%" }} /><col style={{ width: "13%" }} /><col style={{ width: "21%" }} /><col style={{ width: "13%" }} /><col style={{ width: "19%" }} /></colgroup>
        <tbody>
          <tr><th>PREPARED BY</th><td>{v.preparedName}</td><th>CHECKED BY</th><td>{v.checked?.signer_name}</td><th>CHECKED BY</th><td>{v.authorized?.signer_name}</td></tr>
          <tr><th>TITLE</th><td>{v.preparedTitle}</td><th>TITLE</th><td>Finance Officer</td><th>TITLE</th><td>Executive Director</td></tr>
          <tr className="pv-tall"><th>END OF ACTIVITY</th><td /><th>DATE</th><td /><th>DATE</th><td /></tr>
          <tr className="pv-tall"><th>SPENT</th><td /><th>COMMENT</th><td /><th>COMMENT</th><td /></tr>
          <tr className="pv-tall"><th>REFUNDED</th><td /><th>SIGNATURE</th><td /><th>SIGNATURE</th><td /></tr>
          <tr><th>SIGNATURE</th><td /><td colSpan="4" className="pv-blank" /></tr>
          <tr><th>DATE</th><td /><td colSpan="4" className="pv-blank" /></tr>
        </tbody>
      </table>

      <h3 className="pv-sec">4. CHEQUE COLLECTION</h3>
      <table className="pv-t pv-sign2">
        <colgroup><col style={{ width: "13%" }} /><col style={{ width: "37%" }} /><col style={{ width: "13%" }} /><col style={{ width: "37%" }} /></colgroup>
        <tbody>
          <tr><th>NAME</th><td /><th>I.D. NUMBER</th><td /></tr>
          <tr><th>SIGNATURE</th><td className="pv-sigcell" /><th>DATE</th><td /></tr>
        </tbody>
      </table>

      <h3 className="pv-sec">SUPPORTING DOCUMENTS</h3>
      <div className="pv-docs">
        {editable ? (
          <>
            <p className="pv-docs-hint no-print">Attach the quotation, invoice, contract or approval email that backs up this request. Photos, PDF, Word, Excel or CSV, up to 10 MB each.</p>
            <FileInput files={docs} onChange={onDocs} max={8} />
          </>
        ) : docs.length === 0 ? (
          <span className="pv-fine">No supporting document attached.</span>
        ) : (
          <FileLinks files={docs} />
        )}
      </div>

      <footer className="pv-foot">EACHRights Payment Voucher{v.ref ? ` · ${v.ref}` : ""}</footer>
    </article>
  );
}

// Prints only the voucher sheet on the page (see the print rules in styles.css).
export function printVoucher() {
  document.body.dataset.print = "voucher";
  const clear = () => { delete document.body.dataset.print; window.removeEventListener("afterprint", clear); };
  window.addEventListener("afterprint", clear);
  window.print();
}
