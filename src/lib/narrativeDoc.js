// Word (.docx) version of the narrative report: logo, title, every section with its tables, an optional sign-off block
// and page numbers. Built in the browser with the "docx" package, loaded only when someone clicks Download.
import { imageBytes, signerTitle } from "./signatures.js";

const show = (v, kind) => {
  if (v === "" || v == null) return "";
  if (kind === "pct") return `${v}%`;
  if (kind === "num" || kind === "money") return Number(v).toLocaleString("en-GB", { maximumFractionDigits: 2 });
  return String(v);
};

async function loadPng(src) {
  try {
    const buf = await (await fetch(src)).arrayBuffer();
    const ratio = await new Promise((ok) => { const im = new Image(); im.onload = () => ok(im.naturalWidth / im.naturalHeight || 3); im.onerror = () => ok(3); im.src = URL.createObjectURL(new Blob([buf])); });
    return { buf, ratio };
  } catch { return null; }
}

// signoffs: { prepared, reviewed, approved } rows from sign_offs; a box with no row keeps the blank lines for a hand signature.
export async function downloadWord(report, sections, { who, sign, orgName, logoSrc, signoffs }) {
  const d = await import("docx");
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ImageRun, AlignmentType, Footer, PageNumber, ShadingType } = d;
  const GREEN = "1F4E2A", MUTED = "65758A";

  const paragraphs = (text) => String(text).trim().split(/\n{2,}/).map((para) => new Paragraph({
    spacing: { after: 140, line: 276 },
    children: para.split("\n").map((line, i) => new TextRun({ text: line, break: i ? 1 : 0 })),
  }));
  const heading = (text, level) => new Paragraph({ text, heading: level });

  const makeTable = (cols, rows) => {
    const cell = (text, head, right) => new TableCell({
      shading: head ? { type: ShadingType.CLEAR, fill: "2A7D3F", color: "auto" } : undefined,
      margins: { top: 40, bottom: 40, left: 80, right: 80 },
      children: [new Paragraph({ alignment: right ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [new TextRun({ text: String(text ?? ""), bold: head, color: head ? "FFFFFF" : undefined, size: 17 })] })],
    });
    const isNum = (c) => c.kind === "num" || c.kind === "money" || c.kind === "pct";
    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ tableHeader: true, children: cols.map((c) => cell(c.h, true, isNum(c))) }),
        ...rows.map((r) => new TableRow({ cantSplit: true, children: r.map((v, i) => cell(show(v, cols[i].kind), false, isNum(cols[i]))) })),
      ],
    });
  };

  const body = [];
  const logo = await loadPng(logoSrc);
  if (logo) body.push(new Paragraph({ spacing: { after: 160 }, children: [new ImageRun({ type: "png", data: logo.buf, transformation: { width: 150, height: Math.round(150 / logo.ratio) }, altText: { title: orgName, description: orgName, name: "logo" } })] }));
  body.push(new Paragraph({ children: [new TextRun({ text: report.title, bold: true, size: 40, color: GREEN })], spacing: { after: 100 } }));
  body.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: report.filters.map(([k, v]) => `${k}: ${v}`).join("   ·   "), color: MUTED })] }));
  body.push(new Paragraph({ spacing: { after: 240 }, children: [new TextRun({ text: `${orgName}   ·   Generated ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} by ${who}`, color: MUTED, size: 18 })] }));

  for (const s of sections) {
    const blocks = s.blocks.filter((b) => b.text.trim());
    const tables = s.tables.filter((t) => t.rows.length);
    if (!blocks.length && !tables.length) continue;
    body.push(heading(s.title, HeadingLevel.HEADING_1));
    const cards = new Map();
    for (const b of blocks) {
      if (b.card) { const k = b.id.replace(/-[a-z]+$/, ""); cards.set(k, [...(cards.get(k) || []), b]); continue; }
      if (b.heading) body.push(heading(b.heading, HeadingLevel.HEADING_2));
      body.push(...paragraphs(b.text));
    }
    for (const rows of cards.values()) {
      const cell = (children, span, fill) => new TableCell({ columnSpan: span, shading: fill ? { type: ShadingType.CLEAR, fill, color: "auto" } : undefined, margins: { top: 60, bottom: 60, left: 100, right: 100 }, children });
      const text = (t, color) => [new Paragraph({ children: [new TextRun({ text: t, bold: true, size: 19, color })] })];
      body.push(new Table({ columnWidths: [2200, 7500], width: { size: 100, type: WidthType.PERCENTAGE }, rows: [
        new TableRow({ tableHeader: true, children: [cell(text(rows[0].card, "FFFFFF"), 2, "2A7D3F")] }),
        ...rows.map((b) => new TableRow({ children: [cell(text(b.heading), 1, "EDF5EE"), cell(paragraphs(b.text))] })),
      ] }));
      body.push(new Paragraph({ children: [] }));
    }
    for (const t of tables) {
      body.push(new Paragraph({ spacing: { before: 160, after: 80 }, children: [new TextRun({ text: t.name, bold: true })] }));
      body.push(makeTable(t.columns, t.rows));
      body.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
    }
  }

  if (sign) {
    body.push(heading("Sign-off", HeadingLevel.HEADING_1));
    const fit = (img, maxW, maxH) => {
      let h = maxH, w = h * img.ratio;
      if (w > maxW) { w = maxW; h = w / img.ratio; }
      return { width: Math.round(w), height: Math.round(h) };
    };
    const pic = (img, maxW, maxH, name) => new ImageRun({ type: img.type, data: img.buf, transformation: fit(img, maxW, maxH), altText: { title: name, description: name, name } });
    const margins = { top: 80, bottom: 80, left: 120, right: 120 };
    const line = (text, after = 200) => new Paragraph({ spacing: { after }, children: [new TextRun({ text })] });
    const head = (role) => new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: role, bold: true })] });

    const box = async (role, row, name) => {
      if (!row) {   // not signed on screen: blank lines to sign by hand
        return new TableCell({ margins, children: [
          head(role),
          line(`Name: ${name || "______________________"}`),
          line("Title: ______________________"),
          line("Signature: ____________________", 360),
          new Paragraph({ children: [new TextRun({ text: "Date: ______________________" })] }),
        ] });
      }
      const sig = await imageBytes(row.signature_path);
      const stamp = row.stamp_path ? await imageBytes(row.stamp_path) : null;
      const art = [];
      if (sig) art.push(pic(sig, 120, 44, `Signature of ${row.signer_name}`));
      if (sig && stamp) art.push(new TextRun({ text: "   " }));
      if (stamp) art.push(pic(stamp, 64, 64, row.stamp_name || "Stamp"));
      if (!art.length) art.push(new TextRun({ text: "(signed on the portal)", italics: true, color: MUTED }));
      return new TableCell({ margins, children: [
        head(role),
        line(`Name: ${row.signer_name}`),
        line(`Title: ${signerTitle(row) || ""}`),
        new Paragraph({ spacing: { after: 160 }, children: art }),
        new Paragraph({ children: [new TextRun({ text: `Date: ${new Date(row.signed_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` })] }),
      ] });
    };
    const cells = await Promise.all([
      box("Prepared by", signoffs?.prepared, who),
      box("Reviewed by", signoffs?.reviewed),
      box("Approved by", signoffs?.approved),
    ]);
    body.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [new TableRow({ cantSplit: true, children: cells })] }));
  }

  const doc = new Document({
    creator: who, title: report.title,
    styles: {
      default: { document: { run: { font: "Bookman Old Style", size: 22 } } },
      paragraphStyles: [
        { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 30, bold: true, color: GREEN }, paragraph: { spacing: { before: 320, after: 120 } } },
        { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 24, bold: true, color: "1F2D3D" }, paragraph: { spacing: { before: 200, after: 80 } } },
      ],
    },
    sections: [{
      properties: { page: { margin: { top: 1000, bottom: 1000, left: 1100, right: 1100 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [`${orgName}  ·  ${report.title}  ·  Page `, PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES], size: 16, color: MUTED })] })] }) },
      children: body,
    }],
  });

  const blob = await Packer.toBlob(doc);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${report.title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-")}-${new Date().toISOString().slice(0, 10)}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
