import { useState } from "react";
import { CURRENCIES } from "../lib/currencies.js";

// A currency dropdown with "Other…" for a code that is not in the list. `blankLabel` adds an empty first option
// (for example "Project currency (USD)"); leave it out where a currency must always be chosen.
export default function CurrencySelect({ value, onChange, blankLabel, className = "", ...rest }) {
  const known = (c) => CURRENCIES.some(([code]) => code === c);
  const [other, setOther] = useState(false);
  const extra = value && !known(value) && !other ? [[value, ""]] : [];   // a saved currency that is not in the list stays selectable
  return (
    <>
      <select className={className} value={other ? "__other__" : value} {...rest}
        onChange={(e) => { if (e.target.value === "__other__") { setOther(true); onChange(""); } else { setOther(false); onChange(e.target.value); } }}>
        {blankLabel && <option value="">{blankLabel}</option>}
        {[...CURRENCIES, ...extra].map(([c, n]) => <option key={c} value={c}>{n ? `${c} · ${n}` : c}</option>)}
        <option value="__other__">Other…</option>
      </select>
      {other && <input className={className} style={{ marginTop: ".3rem" }} value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} placeholder="3-letter code, e.g. CAD" maxLength={3} aria-label="Currency code" />}
    </>
  );
}
