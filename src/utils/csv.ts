function normalizeCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

/** Prefix cells that spreadsheets would evaluate as formulas (CSV injection). */
function hardenFormulaInjection(value: string): string {
  return /^[=+\-@]/.test(value) ? `'${value}` : value;
}

function escapeCsv(value: unknown): string {
  const normalized = hardenFormulaInjection(normalizeCell(value));
  return `"${normalized.replace(/"/g, "\"\"")}"`;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map((row) => row.map((cell) => escapeCsv(cell)).join(",")).join("\n");
}

/** Converts a Firestore Timestamp (or similar) to an ISO string; "" if not a timestamp. */
export function toIsoString(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const maybeTimestamp = value as {
    toDate?: () => Date;
    toMillis?: () => number;
    seconds?: number;
  };
  if (typeof maybeTimestamp.toDate === "function") {
    return maybeTimestamp.toDate().toISOString();
  }
  if (typeof maybeTimestamp.toMillis === "function") {
    return new Date(maybeTimestamp.toMillis()).toISOString();
  }
  if (typeof maybeTimestamp.seconds === "number") {
    return new Date(maybeTimestamp.seconds * 1000).toISOString();
  }
  return "";
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/** Downloads CSV with a UTF-8 BOM so Excel shows accented names correctly. */
export function downloadCsv(rows: unknown[][], fileName: string): void {
  const blob = new Blob(["﻿", toCsv(rows)], { type: "text/csv;charset=utf-8" });
  downloadBlob(blob, fileName);
}
