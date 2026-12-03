import { gcalUrl } from "../lib/gcal";
import { useGoogle } from "../lib/googleSync";

// Opens Google Calendar in a new tab with the event filled in. Renders nothing if there is no date to use.
export default function AddToCalendar({ event, label = "Add to Google Calendar" }) {
  const { connected } = useGoogle();
  const href = gcalUrl(event);
  if (!href || connected) return null;   // connected people get these events through sync
  return (
    <a className="cal-btn" href={href} target="_blank" rel="noopener noreferrer"
       title="Opens Google Calendar with this event filled in. Press Save there to add it.">
      {label}
    </a>
  );
}
