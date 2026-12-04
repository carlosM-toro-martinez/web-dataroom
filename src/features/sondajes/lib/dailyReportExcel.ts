import type { Workbook, Worksheet } from "exceljs";
import type { LogInterval } from "@/features/sondajes/model/geology.schema";
import templateUrl from "@/assets/reporte_diario_plantilla.xlsx?url";
import logoUrl from "@/assets/reporte-logo-excel.jpeg?url";

// Arma el «Reporte diario de perforación diamantina» con el mismo formato del Excel que usa geología.
// Se parte de una copia vacía de ese archivo (plantilla), así los colores, tipos de letra, celdas combinadas y anchos quedan idénticos:
//   01_RESUMEN · 02_QUICK_LOG (logueo del pozo) · 03_FOTOGRAFIAS · 04_SECCION_GEOLOGICA.

export type DailyReportPhoto = { buffer: ArrayBuffer; width: number; height: number };

export type DailyReportInput = {
  holeCode: string;
  date: string; // AAAA-MM-DD
  previousDepth: number | null;
  currentDepth: number | null;
  plannedEast: number | null;
  plannedNorth: number | null;
  plannedElevation: number | null;
  executedEast: number | null;
  executedNorth: number | null;
  executedElevation: number | null;
  rigName: string;
  diameter: string;
  casing: string;
  azimuth: string;
  dip: string;
  programmedDepth: string;
  startDate: string | null;
  endDate: string | null;
  geologists: string;
  geologySummary: string;
  operationalNotes: string;
  log: LogInterval[];
  photos: DailyReportPhoto[];
  section: DailyReportPhoto | null;
};

const dayToDate = (day: string | null) => {
  if (!day) return null;
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return y && m && d ? new Date(Date.UTC(y, m - 1, d)) : null;
};

export const dailyReportFileName = (code: string, date: string) => {
  const [y, m, d] = date.split("-");
  return `Reporte_diario_${code}_${d}${m}${(y ?? "").slice(2)}.xlsx`;
};

// Un número escrito como «0,5» o «-45» pasa a número; si no es número se deja el texto tal cual.
const numberOrText = (value: string) => {
  const clean = value.trim().replace(",", ".");
  return clean !== "" && Number.isFinite(Number(clean)) ? Number(clean) : value.trim() || null;
};

// Ancho aproximado de una columna de Excel en píxeles.
const colPx = (width: number | undefined) => Math.round((width ?? 8.58) * 7 + 5);

function fit(photo: DailyReportPhoto, maxWidth: number, maxHeight: number) {
  const scale = Math.min(maxWidth / photo.width, maxHeight / photo.height);
  return { width: Math.round(photo.width * scale), height: Math.round(photo.height * scale) };
}

function sumCols(ws: Worksheet, from: number, to: number) {
  let total = 0;
  for (let col = from; col <= to; col += 1) total += colPx(ws.getColumn(col).width);
  return total;
}

export async function buildDailyReport(input: DailyReportInput): Promise<Blob> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook: Workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await (await fetch(templateUrl)).arrayBuffer());
  const logo = workbook.addImage({ buffer: await (await fetch(logoUrl)).arrayBuffer(), extension: "jpeg" });

  const resumen = workbook.getWorksheet("01_RESUMEN")!;
  const quick = workbook.getWorksheet("02_QUICK_LOG")!;
  const photosSheet = workbook.getWorksheet("03_FOTOGRAFIAS")!;
  const sectionSheet = workbook.getWorksheet("04_SECCION_GEOLOGICA")!;

  // ─── 01_RESUMEN ────────────────────────────────────────────────────────────
  const set = (ws: Worksheet, address: string, value: unknown) => {
    ws.getCell(address).value = (value === undefined || value === "" ? null : value) as never;
  };
  const advance = input.previousDepth !== null && input.currentDepth !== null ? input.currentDepth - input.previousDepth : null;
  set(resumen, "A6", input.holeCode);
  set(resumen, "I6", dayToDate(input.date));
  set(resumen, "A10", input.previousDepth);
  set(resumen, "E10", input.currentDepth);
  resumen.getCell("I10").value = { formula: "E10-A10", result: advance ?? undefined } as never;
  set(resumen, "F17", input.plannedEast);
  set(resumen, "G17", input.plannedNorth);
  set(resumen, "H17", input.plannedElevation);
  set(resumen, "J17", input.executedEast);
  set(resumen, "K17", input.executedNorth);
  set(resumen, "L17", input.executedElevation);
  set(resumen, "F18", input.rigName);
  set(resumen, "F19", input.diameter);
  set(resumen, "F20", input.casing);
  set(resumen, "F21", input.azimuth);
  set(resumen, "F22", numberOrText(input.dip));
  set(resumen, "F23", input.programmedDepth);
  set(resumen, "F24", dayToDate(input.startDate));
  set(resumen, "J24", dayToDate(input.endDate));
  set(resumen, "F25", input.geologists);
  resumen.getCell("F32").value = { formula: "A10", result: input.previousDepth ?? undefined } as never;
  resumen.getCell("H32").value = { formula: "E10", result: input.currentDepth ?? undefined } as never;
  set(resumen, "A33", input.geologySummary);

  // Observaciones operativas: una línea por renglón (la plantilla trae dos; el resto se agrega con el mismo estilo).
  const lines = input.operationalNotes.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const room = 9; // filas 39 a 47
  const shown = lines.length > room ? [...lines.slice(0, room - 1), lines.slice(room - 1).join(" ")] : lines;
  const base = resumen.getCell("A39");
  for (let index = 0; index < room; index += 1) {
    const row = 39 + index;
    const cell = resumen.getCell(`A${row}`);
    if (index >= 2) {
      try { resumen.mergeCells(row, 1, row, 12); } catch { /* ya estaba combinada */ }
      cell.style = { ...base.style };
    }
    cell.value = (shown[index] ?? null) as never;
    if (index >= 2 && shown[index]) resumen.getRow(row).height = 30;
  }
  set(resumen, "A77", `Geólogos: ${input.geologists}`);

  // Logos como en el original (arriba y al pie de cada bloque).
  for (const row of [0, 27, 45]) {
    resumen.addImage(logo, { tl: { col: 0, row } as never, ext: { width: 150, height: 58 }, editAs: "oneCell" });
  }
  // Fotografía representativa del testigo: las dos últimas cajas del día, en los dos recuadros de la hoja.
  const areas = [{ col: 0, last: 5, row: 50 }, { col: 6, last: 11, row: 50 }];
  const featured = input.photos.slice(-2);
  featured.forEach((photo, index) => {
    const area = areas[index]!;
    const size = fit(photo, sumCols(resumen, area.col + 1, area.last + 1) - 6, 500);
    const id = workbook.addImage({ buffer: photo.buffer, extension: "jpeg" });
    resumen.addImage(id, { tl: { col: area.col + 0.03, row: area.row + 0.2 } as never, ext: size, editAs: "oneCell" });
  });

  // ─── 02_QUICK_LOG ──────────────────────────────────────────────────────────
  const rows = [...input.log].sort((a, b) => a.fromDepth - b.fromDepth || a.toDepth - b.toDepth);
  const pct = (value?: string | null) => {
    if (value === undefined || value === null || value === "") return null;
    return /^\d+(\.\d+)?$/.test(value) ? Number(value) : value;
  };
  rows.forEach((row, index) => {
    const minerals = row.minerals ?? [];
    const structures = row.structures ?? [];
    const values: unknown[] = [
      row.dataSet || "LIP", input.holeCode, row.fromDepth, row.toDepth, row.lithology, row.texture, row.support,
      row.alteration1, row.alteration1Int, row.alteration2, row.alteration2Int
    ];
    for (let n = 0; n < 4; n += 1) values.push(minerals[n]?.mineral, pct(minerals[n]?.pct), minerals[n]?.style);
    for (let n = 0; n < 2; n += 1) values.push(structures[n]?.type, structures[n]?.angle, structures[n]?.fracCount);
    values.push(row.description, row.loggedBy, row.loggedAt);
    const excelRow = quick.getRow(index + 2);
    values.forEach((value, col) => {
      const cell = excelRow.getCell(col + 1);
      cell.value = (value === undefined || value === "" ? null : value) as never;
      cell.font = { name: "Arial", size: 10 };
    });
    excelRow.commit();
  });

  // ─── 03_FOTOGRAFIAS ────────────────────────────────────────────────────────
  set(photosSheet, "A1", `MEMORIA FOTOGRÁFICA DE TESTIGOS | ${input.holeCode}`);
  const width = sumCols(photosSheet, 1, 12) - 8;
  let nextRow = 6;
  if (input.photos.length) {
    for (const range of ["A6:L32", "A34:L34"]) {
      try { photosSheet.unMergeCells(range); } catch { /* sin combinar */ }
    }
    const clear = { type: "pattern", pattern: "none" } as const;
    for (let row = 6; row <= 34; row += 1) for (let col = 1; col <= 12; col += 1) photosSheet.getCell(row, col).fill = clear;
    for (const photo of input.photos) {
      const size = fit(photo, width, 620);
      const id = workbook.addImage({ buffer: photo.buffer, extension: "jpeg" });
      photosSheet.addImage(id, { tl: { col: 0.02, row: nextRow - 1 } as never, ext: size, editAs: "oneCell" });
      const rowsUsed = Math.ceil(size.height / 20) + 1;
      for (let row = nextRow; row < nextRow + rowsUsed; row += 1) photosSheet.getRow(row).height = 15;
      nextRow += rowsUsed;
    }
    // El pie de página baja si las fotos ocupan más que el espacio original.
    if (nextRow + 1 > 77) {
      const footer = photosSheet.getCell("A77");
      const text = footer.value;
      const style = { ...footer.style };
      try { photosSheet.unMergeCells("A77:L77"); } catch { /* sin combinar */ }
      footer.value = null;
      const target = nextRow + 1;
      photosSheet.mergeCells(target, 1, target, 12);
      const moved = photosSheet.getCell(target, 1);
      moved.value = text as never;
      moved.style = style;
    }
  }

  // ─── 04_SECCION_GEOLOGICA ──────────────────────────────────────────────────
  set(sectionSheet, "A1", `SECCIÓN GEOLÓGICA ACUMULADA | ${input.holeCode}`);
  if (input.section) {
    const size = fit(input.section, sumCols(sectionSheet, 2, 8) - 6, 23 * 20);
    sectionSheet.getCell("A6").value = null;
    const id = workbook.addImage({ buffer: input.section.buffer, extension: "jpeg" });
    sectionSheet.addImage(id, { tl: { col: 1.02, row: 5.1 } as never, ext: size, editAs: "oneCell" });
  } else {
    sectionSheet.getCell("A6").value = "EN ACTUALIZACION";
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
