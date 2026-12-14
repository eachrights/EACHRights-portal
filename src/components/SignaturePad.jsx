import { useEffect, useRef, useState } from "react";

const INK = "#10264a";

// Crop to the ink and hand back a transparent PNG, or null if nothing was drawn.
function exportPng(c) {
  const { width: w, height: h } = c;
  const d = c.getContext("2d").getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  if (x1 < 0) return Promise.resolve(null);
  const pad = 8;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const scale = Math.min(1, 800 / cw);
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(cw * scale)); out.height = Math.max(1, Math.round(ch * scale));
  out.getContext("2d").drawImage(c, x0, y0, cw, ch, 0, 0, out.width, out.height);
  return new Promise((res) => out.toBlob(res, "image/png"));
}

// A drawing pad for a finger, pen or mouse. onChange receives the signature as a PNG (or null when the pad is empty).
export default function SignaturePad({ onChange, height = 170 }) {
  const canvas = useRef(null);
  const pen = useRef({ down: false, last: null, mid: null });
  const [inked, setInked] = useState(false);

  useEffect(() => {
    const c = canvas.current;
    const ratio = window.devicePixelRatio || 1;
    c.width = Math.round(c.clientWidth * ratio);
    c.height = Math.round(height * ratio);
    const ctx = c.getContext("2d");
    ctx.scale(ratio, ratio);
    ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = INK; ctx.fillStyle = INK; ctx.lineWidth = 2.6;
  }, [height]);

  const at = (e) => { const r = canvas.current.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  function down(e) {
    e.preventDefault();
    try { canvas.current.setPointerCapture(e.pointerId); } catch { /* not supported: drawing still works inside the box */ }
    const p = at(e);
    pen.current = { down: true, last: p, mid: p };
    const ctx = canvas.current.getContext("2d");
    ctx.beginPath(); ctx.arc(p.x, p.y, 1.3, 0, Math.PI * 2); ctx.fill(); // a tap leaves a dot
    setInked(true);
  }
  function move(e) {
    if (!pen.current.down) return;
    e.preventDefault();
    const ctx = canvas.current.getContext("2d");
    const p = at(e), { last, mid } = pen.current;
    const next = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 };
    ctx.beginPath(); ctx.moveTo(mid.x, mid.y); ctx.quadraticCurveTo(last.x, last.y, next.x, next.y); ctx.stroke(); // smooth curves, not jagged lines
    pen.current = { down: true, last: p, mid: next };
  }
  function up() {
    if (!pen.current.down) return;
    pen.current.down = false;
    exportPng(canvas.current).then((b) => onChange(b)).catch(() => onChange(null));
  }
  function clear() {
    const c = canvas.current, ctx = c.getContext("2d");
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height); ctx.restore();
    setInked(false);
    onChange(null);
  }

  return (
    <div className="sig-pad">
      <canvas ref={canvas} style={{ height }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-label="Signature drawing area" />
      <div className="sig-pad-foot">
        <small>{inked ? "Keep going, or press Clear to start again." : "Sign here with your finger, a pen or the mouse."}</small>
        <button type="button" className="ghost" onClick={clear} disabled={!inked}>Clear</button>
      </div>
    </div>
  );
}
