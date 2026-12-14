import { useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import CurrencySelect from "../components/CurrencySelect.jsx";

const blank = { name: "", kind: "donor", starts_on: "", ends_on: "", amount: "", currency: "KES", report_due: "", owner_id: "", notes: "" };
const FIELDS = [["name", "Name", "text"], ["starts_on", "Agreement starts", "date"], ["ends_on", "Agreement ends", "date"], ["report_due", "Next report due", "date"], ["amount", "Funding amount", "number"], ["notes", "Contact and notes", "text"]];

export default function Partners({ profile }) {
  const [rows, setRows] = useState([]);
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState(null);
  const [message, setMessage] = useState("");
  async function load() {
    const { data, error } = await supabase.from("partnerships").select("*").order("name");
    if (error) setMessage("Run supabase/schema_v61.sql in Supabase first."); else setRows(data);
  }
  useEffect(() => { load(); supabase.from("profiles").select("id, full_name").order("full_name").then(({ data }) => setPeople(data || [])); }, []);
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  async function save() {
    if (!form.name.trim()) return setMessage("Enter a name.");
    const { id, created_at, ...rest } = form;
    const row = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v === "" && k !== "notes" ? null : v ?? ""]));
    row.currency = row.currency || "KES";
    const { error } = id ? await supabase.from("partnerships").update(row).eq("id", id) : await supabase.from("partnerships").insert(row);
    if (error) return setMessage(error.message);
    setForm(null); setMessage("Saved."); load();
  }

  return (
    <section>
      <h1>Partners and donors</h1>
      {message && <p className="notice">{message}</p>}
      {!form && <button type="button" onClick={() => { setMessage(""); setForm({ ...blank, owner_id: profile.id }); }}>Add partner or donor</button>}
      {form && (
        <div className="card">
          <label>Type<select value={form.kind} onChange={(e) => set("kind", e.target.value)}><option value="donor">Donor</option><option value="partner">Partner</option></select></label>
          {FIELDS.map(([key, label, type]) => <label key={key}>{label}<input type={type} value={form[key] ?? ""} onChange={(e) => set(key, e.target.value)} /></label>)}
          <label>Currency<CurrencySelect value={form.currency} onChange={(v) => set("currency", v)} /></label>
          <label>Person responsible (gets reminders)<select value={form.owner_id || ""} onChange={(e) => set("owner_id", e.target.value)}><option value="">Nobody</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></label>
          <button type="button" onClick={save}>Save</button> <button type="button" className="ghost" onClick={() => setForm(null)}>Cancel</button>
        </div>
      )}
      {rows.map((r) => (
        <div className="card" key={r.id}>
          <strong>{r.name}</strong> <small>{r.kind}</small>
          <p>Report due: {r.report_due || "none"} · Agreement ends: {r.ends_on || "not set"}{r.amount != null ? ` · ${r.currency} ${Number(r.amount).toLocaleString("en-GB")}` : ""}</p>
          <button type="button" className="ghost" onClick={() => { setMessage(""); setForm(r); }}>Edit</button>
        </div>
      ))}
    </section>
  );
}
