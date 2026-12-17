interface ExportElementToPdfInput {
  element: HTMLElement;
  fileName: string;
}

// Elements a page break must never run through.
const KEEP_TOGETHER_SELECTOR =
  "tr, svg, canvas, img, p, li, h1, h2, h3, h4, h5, h6, .section-header, .endgame-chart-card";
const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6, .section-header";
// A heading stays with what follows it: no break within this distance below one (CSS px).
const HEADING_KEEP_WITH_NEXT_PX = 32;

interface Span {
  top: number;
  bottom: number;
}

/** Vertical extents, in canvas pixels, of everything that has to stay on one page. */
function measureKeepTogetherSpans(root: HTMLElement, scale: number): Span[] {
  const rootTop = root.getBoundingClientRect().top;
  const spans: Span[] = [];
  root.querySelectorAll<HTMLElement>(KEEP_TOGETHER_SELECTOR).forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0 || rect.width <= 0) return;
    const extra = el.matches(HEADING_SELECTOR) ? HEADING_KEEP_WITH_NEXT_PX : 0;
    spans.push({
      top: Math.floor((rect.top - rootTop) * scale),
      bottom: Math.ceil((rect.bottom - rootTop + extra) * scale),
    });
  });
  return spans;
}

/**
 * Picks where each page ends: the lowest point that still fits on the page and
 * lies between blocks (below a table row, chart or paragraph) rather than
 * inside one. Falls back to a plain cut only when a single block is taller
 * than a page.
 */
function computePageCuts(totalHeight: number, pageHeight: number, spans: Span[]): number[] {
  const edges = Array.from(new Set(spans.flatMap((s) => [s.top, s.bottom]))).sort((a, b) => a - b);
  const cutsThroughBlock = (y: number) => spans.some((s) => y > s.top && y < s.bottom);

  const cuts: number[] = [];
  let start = 0;
  while (totalHeight - start > pageHeight) {
    const limit = start + pageHeight;
    let cut = limit;
    if (cutsThroughBlock(limit)) {
      for (let i = edges.length - 1; i >= 0; i -= 1) {
        const y = edges[i];
        if (y > limit) continue;
        if (y <= start) break;
        if (!cutsThroughBlock(y)) {
          cut = y;
          break;
        }
      }
    }
    cuts.push(cut);
    start = cut;
  }
  cuts.push(totalHeight);
  return cuts;
}

export async function exportElementToPdf(input: ExportElementToPdfInput): Promise<void> {
  // Loaded on demand: these libraries are large and only needed when exporting.
  const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);

  const canvas = await html2canvas(input.element, {
    scale: 2,
    useCORS: true,
    backgroundColor: "#ffffff",
  });

  const pdf = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const printableWidth = pageWidth - margin * 2;
  const printableHeight = pageHeight - margin * 2;

  const sourcePageHeightPx = Math.floor((printableHeight * canvas.width) / printableWidth);
  const elementWidth = input.element.getBoundingClientRect().width;
  const spans =
    elementWidth > 0 ? measureKeepTogetherSpans(input.element, canvas.width / elementWidth) : [];
  const cuts = computePageCuts(canvas.height, sourcePageHeightPx, spans);

  let sourceY = 0;
  cuts.forEach((cut, pageIndex) => {
    const sliceHeight = Math.max(1, cut - sourceY);

    // Each page gets a canvas exactly as tall as its slice, so a short last
    // page is placed at its true size instead of being scaled.
    const pageCanvas = document.createElement("canvas");
    pageCanvas.width = canvas.width;
    pageCanvas.height = sliceHeight;
    const pageCtx = pageCanvas.getContext("2d");
    if (!pageCtx) {
      throw new Error("Unable to initialize canvas context for PDF export.");
    }
    pageCtx.fillStyle = "#ffffff";
    pageCtx.fillRect(0, 0, pageCanvas.width, sliceHeight);
    pageCtx.drawImage(canvas, 0, sourceY, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);

    const renderHeight = (sliceHeight * printableWidth) / canvas.width;
    if (pageIndex > 0) {
      pdf.addPage();
    }
    pdf.addImage(
      pageCanvas.toDataURL("image/png"),
      "PNG",
      margin,
      margin,
      printableWidth,
      renderHeight,
      undefined,
      "FAST"
    );
    sourceY = cut;
  });

  pdf.save(input.fileName);
}
