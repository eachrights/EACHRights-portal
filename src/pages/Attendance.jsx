import { useState } from "react";
import MyAttendance from "./attendance/MyAttendance.jsx";
import TeamTab from "./attendance/TeamTab.jsx";
import SettingsTab from "./attendance/SettingsTab.jsx";
import QrPoster from "./attendance/QrPoster.jsx";
import ReportsTab from "./attendance/ReportsTab.jsx";
import ScannerTab from "./attendance/ScannerTab.jsx";
import PhonesTab from "./attendance/PhonesTab.jsx";
import Calendar from "./Calendar.jsx";

export default function Attendance({ profile, reviewer, corrector, manager, approver }) {
  const [tab, setTab] = useState("mine");
  const tabs = [
    ["mine", "My attendance", true],
    ["calendar", "Calendar", true],
    ["team", "Team", reviewer || corrector],
    ["reports", "Reports", reviewer || corrector || manager],
    ["phones", "Phones", manager],
    ["settings", "Settings", manager],
    ["qr", "QR poster", manager],
    ["scanner", "Scanner import", manager],
  ].filter((t) => t[2]);
  const current = tabs.find((t) => t[0] === tab) ? tab : "mine";
  return (
    <section>
      <h1 className="att-noprint">Attendance</h1>
      {tabs.length > 1 && (
        <div className="att-tabs att-noprint" role="tablist">
          {tabs.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={current === k} className={current === k ? "on" : ""} onClick={() => setTab(k)}>{label}</button>
          ))}
        </div>
      )}
      {current === "mine" && <MyAttendance profile={profile} />}
      {current === "calendar" && <Calendar profile={profile} reviewer={approver} />}
      {current === "team" && <TeamTab />}
      {current === "reports" && <ReportsTab />}
      {current === "phones" && <PhonesTab />}
      {current === "settings" && <SettingsTab />}
      {current === "qr" && <QrPoster />}
      {current === "scanner" && <ScannerTab />}
    </section>
  );
}
