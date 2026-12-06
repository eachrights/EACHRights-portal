// Builds a PowerPoint file from the deck model. Charts are native PowerPoint charts, so they stay editable.
// `Pptx` is passed in so the (large) library is only downloaded when someone clicks Download.
const NAVY = "053F22", ACCENT = "066F38", MUTED = "65758A", FONT = "Calibri";
const hex = (c) => c.replace("#", "");

// Reads the logo file once so it can be placed on the title slide. Returns { data, ratio } or null.
export async function loadLogo(src) {
  try {
    const blob = await (await fetch(src)).blob();
    const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
    const ratio = await new Promise((ok) => { const im = new Image(); im.onload = () => ok(im.naturalWidth / im.naturalHeight || 3); im.onerror = () => ok(3); im.src = url; });
    return { data: String(url).replace(/^data:/, ""), ratio };
  } catch { return null; }
}

export function buildPptx(Pptx, slides, fileTitle, logo) {
  const pptx = new Pptx();
  pptx.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 in
  pptx.title = fileTitle;

  slides.forEach((s) => {
    const sl = pptx.addSlide();
    if (s.type === "title") {
      sl.background = { color: NAVY };
      if (logo) { // white plate so the logo shows on the dark background
        const h = 0.9, w = h * logo.ratio;
        sl.addShape(pptx.ShapeType.roundRect, { x: 0.6, y: 0.5, w: w + 0.4, h: h + 0.3, fill: { color: "FFFFFF" }, line: { color: "FFFFFF" }, rectRadius: 0.08 });
        sl.addImage({ data: logo.data, x: 0.8, y: 0.65, w, h });
      }
      sl.addText(s.title, { x: 0.8, y: 2.4, w: 11.5, h: 1.4, fontFace: FONT, fontSize: 44, bold: true, color: "FFFFFF" });
      sl.addText(s.subtitle || "", { x: 0.8, y: 3.9, w: 11.5, h: 0.6, fontFace: FONT, fontSize: 18, color: "C3DCCB" });
      return;
    }
    sl.background = { color: "FFFFFF" };
    sl.addText(s.title, { x: 0.6, y: 0.4, w: 12.1, h: 0.8, fontFace: FONT, fontSize: 30, bold: true, color: NAVY });
    if (s.subtitle) sl.addText(s.subtitle, { x: 0.6, y: 1.15, w: 12.1, h: 0.4, fontFace: FONT, fontSize: 14, color: MUTED });
    if (s.note) sl.addText(s.note, { x: 0.6, y: 6.85, w: 12.1, h: 0.4, fontFace: FONT, fontSize: 12, color: MUTED });

    if (s.type === "summary") {
      s.kpis.forEach((k, i) => {
        const x = 0.6 + i * 3.05;
        sl.addShape(pptx.ShapeType.roundRect, { x, y: 1.7, w: 2.85, h: 1.5, fill: { color: "F3F5F8" }, line: { color: "DDE3EA" }, rectRadius: 0.08 });
        sl.addText(k.value, { x, y: 1.85, w: 2.85, h: 0.8, align: "center", fontFace: FONT, fontSize: 36, bold: true, color: NAVY });
        sl.addText(k.label, { x, y: 2.65, w: 2.85, h: 0.4, align: "center", fontFace: FONT, fontSize: 13, color: MUTED });
      });
      const live = s.bands.filter((b) => b.value > 0);
      if (live.length) {
        sl.addChart(pptx.charts.DOUGHNUT, [{ name: "Indicators", labels: live.map((b) => b.label), values: live.map((b) => b.value) }],
          { x: 0.6, y: 3.4, w: 6, h: 3.4, holeSize: 60, chartColors: live.map((b) => hex(b.color)), showLegend: true, legendPos: "r", legendFontSize: 12, showPercent: false, showValue: true, dataLabelColor: "FFFFFF", dataLabelFontSize: 12 });
      } else sl.addText("No indicator data yet.", { x: 0.6, y: 3.6, w: 6, h: 0.5, fontFace: FONT, fontSize: 16, color: MUTED });
    }

    if (s.type === "bars") {
      const rows = s.rows.map((r) => ({ ...r, value: r.value ?? 0 }));
      sl.addChart(pptx.charts.BAR, [{ name: s.title, labels: rows.map((r) => r.label), values: rows.map((r) => r.value) }],
        { x: 0.6, y: 1.7, w: 12.1, h: 5, barDir: "bar", catAxisOrientation: "maxMin", chartColors: rows.map((r) => hex(r.color || ACCENT)), valAxisMaxVal: s.max || 100, valAxisMinVal: 0, showValue: true, dataLabelFontSize: 12, dataLabelFormatCode: s.unit === "" ? "#,##0" : '0"%"', catAxisLabelFontSize: 12, valAxisLabelFontSize: 11, valGridLine: { color: "E4E9EF", size: 0.5 }, showLegend: false, barGapWidthPct: 40 });
    }

    if (s.type === "columns") {
      sl.addChart(pptx.charts.BAR, s.series.map((x) => ({ name: x.name, labels: s.labels, values: x.values })),
        { x: 0.6, y: 1.7, w: 12.1, h: 5, barDir: "col", chartColors: s.series.map((x) => hex(x.color)), showLegend: s.series.length > 1, legendPos: "b", legendFontSize: 12, catAxisLabelFontSize: 12, valAxisLabelFontSize: 11, valAxisLabelFormatCode: "#,##0", valGridLine: { color: "E4E9EF", size: 0.5 }, barGapWidthPct: 50 });
    }

    if (s.type === "breakdown") {
      const n = s.panels.length, gap = 0.25, w = (12.1 - gap * (n - 1)) / n;
      s.panels.forEach((pn, i) => {
        const x = 0.6 + i * (w + gap);
        sl.addText(pn.label, { x, y: 1.65, w, h: 0.4, fontFace: FONT, fontSize: 16, bold: true, color: NAVY });
        sl.addChart(pptx.charts.BAR, [{ name: pn.label, labels: pn.labels, values: pn.values }],
          { x, y: 2.05, w, h: 4.7, barDir: "col", chartColors: [ACCENT], showValue: true, dataLabelFontSize: 11, dataLabelFormatCode: "#,##0", catAxisLabelFontSize: 11, valAxisLabelFontSize: 10, valAxisLabelFormatCode: "#,##0", valGridLine: { color: "E4E9EF", size: 0.5 }, showLegend: false, barGapWidthPct: 40 });
      });
    }

    if (s.type === "grid") {
      const last = s.rows.length - 1;
      const head = s.head.map((h, ci) => ({ text: String(h), options: { bold: true, color: "FFFFFF", fill: { color: ACCENT }, align: ci === 0 ? "left" : "center" } }));
      const body = s.rows.map((r, ri) => r.map((c, ci) => ({ text: String(c), options: { bold: ci === 0 || ri === last || ci === r.length - 1, color: NAVY, align: ci === 0 ? "left" : "center", ...(ri === last ? { fill: { color: "E8F3EC" } } : {}) } })));
      const cw = (12.1 - 3) / Math.max(1, s.head.length - 1);
      sl.addTable([head, ...body], { x: 0.6, y: 1.8, w: 12.1, colW: [3, ...Array(s.head.length - 1).fill(cw)], rowH: 0.5, fontFace: FONT, fontSize: 14, border: { type: "solid", color: "DDE3EA", pt: 0.75 } });
    }

    if (s.type === "closing") {
      sl.addText(s.items.map((t) => ({ text: t, options: { bullet: true, breakLine: true } })), { x: 0.8, y: 1.7, w: 11.7, h: 4.9, fontFace: FONT, fontSize: 18, color: NAVY, valign: "top", paraSpaceAfter: 8 });
    }
  });
  return pptx;
}

export async function downloadPptx(slides, fileTitle, logo) {
  const mod = await import("pptxgenjs");
  const pptx = buildPptx(mod.default || mod, slides, fileTitle, logo);
  await pptx.writeFile({ fileName: fileTitle.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") + ".pptx" });
}
