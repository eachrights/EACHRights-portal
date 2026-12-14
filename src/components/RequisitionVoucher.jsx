import { useEffect } from "react";
import PaymentVoucher, { day } from "./PaymentVoucher.jsx";
import { reqCurrency } from "../lib/requisitionStatus.jsx";
import { rolesOf, labelsFor } from "../roles";

export { amountInWords } from "./PaymentVoucher.jsx";


// What the voucher sheet shows for a saved requisition.
export function buildVoucher(r, signs) {
  return {
    ref: "REQ-" + String(r.id).slice(0, 8).toUpperCase(),
    dateOfRequest: day(r.created_at),
    payee: r.payee || r.profiles?.full_name,
    preparedName: r.profiles?.full_name, preparedTitle: labelsFor(rolesOf(r.profiles)), preparedDate: day(r.created_at),
    donor: r.projects?.donor, projectCode: r.projects?.code,
    purpose: r.purpose, destination: r.destination, depart_date: r.depart_date, return_date: r.return_date,
    currency: reqCurrency(r), lines: r.requisition_lines,
    voucherCode: r.voucher_code, sig1: r.signatory_1, sig2: r.signatory_2, chequeNo: r.cheque_no, chequeDate: r.cheque_date, accountNo: r.account_no,
    checked: signs?.[`${r.id}|finance`], authorized: signs?.[`${r.id}|executive_director`],
    exchangeNote: r.exchange_rate ? `Entered in ${r.currency}; counted in ${r.projects?.currency} at 1 ${r.currency} = ${Number(r.exchange_rate)} ${r.projects?.currency}.` : "",
  };
}

// A saved requisition shown as the printable voucher (the same sheet as the form, read only).
export default function RequisitionVoucher({ r, signs, docs = [], onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function print() {
    document.body.dataset.print = "voucher";
    const clear = () => { delete document.body.dataset.print; window.removeEventListener("afterprint", clear); };
    window.addEventListener("afterprint", clear);
    window.print();
  }

  const v = buildVoucher(r, signs);

  return (
    <div className="vch-overlay" role="dialog" aria-modal="true" aria-label="Payment voucher">
      <div className="vch-bar no-print">
        <strong>Payment voucher</strong>
        <span className="grow" />
        <button onClick={print}>Print / Save as PDF</button>
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
      <div className="vch-scroll"><PaymentVoucher v={v} docs={docs} /></div>
    </div>
  );
}
