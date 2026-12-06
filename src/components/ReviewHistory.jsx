import { ACTION_LABEL } from "../lib/review.js";

// The steps an item has been through: submitted, returned (with the comment), sent again (with what changed), approved.
const when = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) + " " + new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export default function ReviewHistory({ events = [], title = "Review history" }) {
  if (!events.length) return null;
  return (
    <details className="rv-history">
      <summary>{title} ({events.length})</summary>
      <ol>
        {events.map((e) => (
          <li key={e.id} className={"rv-" + e.action}>
            <span className="rv-what"><b>{ACTION_LABEL[e.action] || e.action}</b>{e.actor_name ? ` by ${e.actor_name}` : ""}</span>
            <small>{when(e.at)}</small>
            {e.comment && <p>{e.comment}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}

// A highlighted box with the reviewer's latest comment, shown to the person who has to fix the item.
export function ReturnedNote({ by, text, rejected }) {
  if (!text) return null;
  return (
    <div className={"rv-note " + (rejected ? "bad" : "warn")}>
      <b>{rejected ? "Rejected" : "Returned for correction"}{by ? ` by ${by}` : ""}</b>
      <p>{text}</p>
    </div>
  );
}
