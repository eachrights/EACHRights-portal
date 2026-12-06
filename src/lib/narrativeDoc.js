// Word (.docx) version of the narrative report: logo, title, every section with its tables, an optional sign-off block
// and page numbers. Built in the browser with the "docx" package, loaded only when someone clicks Download.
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

export async function downloadWord(report, sections, { who, sign, orgName, logoSrc }) {
  const d = await import("docx");
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ImageRun, AlignmentType, Footer, PageNumber, ShadingType } = d;
  const GREEN = "053F22", MUTED = "65758A";

  const paragraphs = (text) => String(text).trim().split(/\n{2,}/).map((para) => new Paragraph({
    spacing: { after: 140, line: 276 },
    children: para.split("\n").map((line, i) => new TextRun({ text: line, break: i ? 1 : 0 })),
  }));
  const heading = (text, level) => new Paragraph({ text, heading: level });

  const makeTable = (cols, rows) => {
    const cell = (text, head, right) => new TableCell({
      shading: head ? { type: ShadingType.CLEAR, fill: "E6EFE9", color: "auto" } : undefined,
      margins: { top: 40, bottom: 40, left: 80, right: 80 },
      children: [new Paragraph({ alignment: right ? AlignmentType.RIGHT : AlignmentType.LEFT, children: [new TextRun({ text: String(text ?? ""), bold: head, size: 17 })] })],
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
    for (const b of blocks) {
      if (b.heading) body.push(heading(b.heading, HeadingLevel.HEADING_2));
      body.push(...paragraphs(b.text));
    }
    for (const t of tables) {
      body.push(new Paragraph({ spacing: { before: 160, after: 80 }, children: [new TextRun({ text: t.name, bold: true })] }));
      body.push(makeTable(t.columns, t.rows));
      body.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
    }
  }

  if (sign) {
    body.push(heading("Sign-off", HeadingLevel.HEADING_1));
    const box = (role, name) => new TableCell({
      margins: { top: 80, bottom: 80, left: 120, right: 120 },
      children: [
        new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: role, bold: true })] }),
        new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: `Name: ${name || "______________________"}` })] }),
        new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: "Title: ______________________" })] }),
        new Paragraph({ spacing: { after: 360 }, children: [new TextRun({ text: "Signature: ____________________" })] }),
        new Paragraph({ children: [new TextRun({ text: "Date: ______________________" })] }),
      ],
    });
    body.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [new TableRow({ cantSplit: true, children: [box("Prepared by", who), box("Reviewed by"), box("Approved by")] })] }));
  }

  const doc = new Document({
    creator: who, title: report.title,
    styles: {
      default: { document: { run: { font: "Calibri", size: 22 } } },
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
