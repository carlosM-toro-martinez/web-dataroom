import { useQuery } from "@tanstack/react-query";
import { getGeologyObservations, type GeologyObservation } from "@/features/sondajes/api/geologyApi";
import type { HoleNoteCategory, HoleNotePayload } from "@/features/sondajes/api/holeNotesApi";

export const SEVERITY_LABEL = { error: "Error", warning: "Revisar", info: "Aviso" } as const;
export const STATUS_LABEL = { pending: "Pendiente", justified: "Justificada", changed: "Volver a revisar" } as const;

// «changed» (justificada, pero el dato cambió) vuelve a contar como pendiente.
export const isJustified = (item: GeologyObservation) => item.status === "justified";

export function useObservationsQuery(holeId?: string, enabled = true) {
  return useQuery({
    queryKey: ["sondajes", "geology-observations", holeId ?? "all"],
    queryFn: () => getGeologyObservations(holeId),
    enabled,
    staleTime: 30_000
  });
}

export type ObservationCount = { pending: number; justified: number };

export function countByHole(items: GeologyObservation[]) {
  const counts = new Map<string, ObservationCount>();
  for (const item of items) {
    const count = counts.get(item.holeId) ?? { pending: 0, justified: 0 };
    count[isJustified(item) ? "justified" : "pending"] += 1;
    counts.set(item.holeId, count);
  }
  return counts;
}

function categoryFor(item: GeologyObservation): HoleNoteCategory {
  if (item.id.endsWith(":hole-deeper")) return "DEPTH";
  if (item.id.endsWith(":hole-header")) return "LOCATION";
  if (item.id.endsWith(":hole-dates")) return "SCHEDULE";
  if (item.category === "Mensuras") return "TRAJECTORY";
  if (item.category === "Logueo" || item.category === "Reportes" || item.category === "Fotos") return "GEOLOGY";
  return "OTHER";
}

// Nota de bitácora que justifica una observación: lo que pasó lo describe el sistema; el porqué lo escribe la persona.
export function justificationNote(item: GeologyObservation, reason: string, decidedBy: string): HoleNotePayload & { observationKey: string } {
  const evidence = item.evidence.map((row) => `${row.label}: ${row.value}`).join("\n");
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  return {
    observationKey: item.key ?? "",
    date: today.toISOString(),
    category: categoryFor(item),
    title: item.title.slice(0, 160),
    change: [item.detail, evidence].filter(Boolean).join("\n").slice(0, 8000),
    reason: reason.trim(),
    previousValue: null,
    newValue: null,
    atDepth: null,
    decidedBy: decidedBy.trim() || null
  };
}

const dateTime = (value?: string | null) => (value ? new Date(value).toLocaleString("es-BO") : "");

export async function downloadObservationsExcel(items: GeologyObservation[]) {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Observaciones", { views: [{ state: "frozen", ySplit: 1 }] });
  const columns: Array<[string, number]> = [
    ["Estado", 17],
    ["Gravedad", 11],
    ["Pozo", 13],
    ["Tipo", 14],
    ["Observación", 55],
    ["Detalle", 60],
    ["Evidencia", 55],
    ["Qué hacer", 45],
    ["Justificación", 55],
    ["Decidido por", 20],
    ["Registrado por", 26],
    ["Fecha de registro", 20]
  ];
  sheet.columns = columns.map(([header, width]) => ({ header, width }));
  for (const item of items) {
    sheet.addRow([
      STATUS_LABEL[item.status ?? "pending"],
      SEVERITY_LABEL[item.severity],
      item.hole,
      item.category,
      item.title,
      item.detail,
      item.evidence.map((row) => `${row.label}: ${row.value}`).join("\n"),
      item.suggestion,
      item.justification?.reason ?? "",
      item.justification?.decidedBy ?? "",
      item.justification?.createdByName ?? "",
      dateTime(item.justification?.createdAt)
    ]);
  }
  sheet.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
  });
  sheet.eachRow((row) => row.eachCell({ includeEmpty: true }, (cell) => (cell.alignment = { vertical: "top", wrapText: true })));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  const buffer = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `observaciones_sondajes_${new Date().toISOString().slice(0, 10)}.xlsx`;
  link.click();
  URL.revokeObjectURL(url);
}
