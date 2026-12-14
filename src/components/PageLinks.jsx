import { useEffect } from "react";
import { PORTAL_NAME } from "../config";

// The order M&E work happens in: plan, collect, check, report.
const CHAIN = ["frameworks", "workplan", "indicators", "forms", "data", "approvals", "reports"];

// Where people usually go next from each page. Pages the person may not open are left out.
const RELATED = {
  dashboard: ["notifications", "projects", "approvals", "reports"],
  notifications: ["dashboard", "approvals", "requisitions", "calendar"],
  attendance: ["leave", "calendar", "appraisals"],
  leave: ["calendar", "attendance", "signatures"],
  requisitions: ["finance", "finance-history", "signatures", "projects"],
  finance: ["finance-history", "requisitions"],
  "finance-history": ["finance", "requisitions", "audit"],
  signatures: ["requisitions", "leave", "reports"],
  appraisals: ["attendance", "workplan", "signatures"],
  calendar: ["leave", "workplan", "attendance"],
  complaints: ["register", "risks", "projects"],
  register: ["complaints", "forms", "data"],
  myprogramme: ["projects", "frameworks", "reports"],
  projects: ["myprogramme", "frameworks", "workplan", "risks"],
  risks: ["projects", "workplan", "reports"],
  admin: ["audit", "projects", "signatures"],
  audit: ["admin", "approvals"],
  frameworks: ["projects"],
  workplan: ["calendar", "risks"],
  indicators: ["projects"],
  forms: ["register"],
  data: ["register"],
  approvals: ["notifications"],
  reports: ["dashboard"],
};

export default function PageLinks({ page, pages, onFollow }) {
  const label = (id) => pages.get(id);
  const chain = CHAIN.includes(page) ? CHAIN.filter(label) : [];
  const related = (RELATED[page] || []).filter((id) => label(id) && !chain.includes(id));

  useEffect(() => {
    document.title = `${label(page)} · ${PORTAL_NAME}`;
    window.scrollTo(0, 0);
    // Keep the current step in view when the chain scrolls sideways on a phone.
    const on = document.querySelector(".chain [aria-current]");
    if (on) on.parentElement.parentElement.scrollLeft = on.offsetLeft - 16;
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  const link = (id) => (
    <a href={"#/" + id} onClick={onFollow} aria-current={id === page ? "page" : undefined}>{label(id)}</a>
  );
  if (!chain.length && !related.length) return null;
  return (
    <nav className="page-links" aria-label="Related pages">
      {chain.length > 1 && <ol className="chain">{chain.map((id) => <li key={id}>{link(id)}</li>)}</ol>}
      {related.length > 0 && <p className="related"><span>Go to</span>{related.map((id) => <span key={id}>{link(id)}</span>)}</p>}
    </nav>
  );
}
