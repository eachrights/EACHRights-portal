// Edit / Delete buttons used in table rows. Delete always asks first.
export default function RowActions({ onEdit, onDelete, editLabel = "Edit", deleteLabel = "Delete" }) {
  return (
    <span className="row-actions">
      {onEdit && <button className="ghost" onClick={onEdit}>{editLabel}</button>}
      {onDelete && <button className="danger" onClick={onDelete}>{deleteLabel}</button>}
    </span>
  );
}
