import type { DrillingActivity } from "@/features/sondajes/api/activityApi";

const meters = (value: number) => `${Math.round(value * 10) / 10} m`;

const NAMES: Record<string, [string, string]> = {
  DrillingShiftReport: ["parte diario", "partes diarios"],
  DrillingGeologyReport: ["reporte geológico", "reportes geológicos"],
  DrillingPhoto: ["foto", "fotos"],
  DrillingCoreBox: ["caja de testigo", "cajas de testigo"],
  DrillingSurvey: ["medición de desviación", "mediciones de desviación"],
  DrillingRun: ["corrida", "corridas"],
  DrillingSample: ["muestra", "muestras"],
  DrillingHoleNote: ["nota en la bitácora", "notas en la bitácora"],
  DrillingSampleResult: ["resultado de laboratorio", "resultados de laboratorio"],
  DrillingSampleDispatch: ["despacho de muestras", "despachos de muestras"],
  DrillingCampaign: ["programa", "programas"],
  DrillingPersonnel: ["persona en Personal", "personas en Personal"],
  DrillingRig: ["equipo", "equipos"],
  DrillingContractor: ["contratista", "contratistas"],
  DrillingLaboratory: ["laboratorio", "laboratorios"]
};

// Frase de lo que se hizo, sin el nombre de la persona ni el del pozo.
export function describeActivity(item: DrillingActivity): string {
  if (item.table === "DrillingLogInterval") {
    if (item.inserted === 0) return "borró el logueo";
    const depth = item.depthAfter ?? 0;
    if (item.depthBefore === null) return `registró el logueo hasta ${meters(depth)}`;
    if (item.depthBefore === depth) return `editó el logueo (sigue en ${meters(depth)})`;
    return `actualizó el logueo hasta ${meters(depth)} (antes ${meters(item.depthBefore)})`;
  }
  if (item.table === "DrillingHole") {
    if (item.inserted > 0) return "creó el pozo";
    return item.deleted > 0 ? "eliminó el pozo" : "cambió datos del pozo";
  }
  const [one, many] = NAMES[item.table] ?? ["registro", "registros"];
  const part = (verb: string, count: number) => (count > 0 ? `${verb} ${count === 1 ? one : `${count} ${many}`}` : null);
  const text = [part("registró", item.inserted), part("corrigió", item.updated), part("eliminó", item.deleted)].filter(Boolean).join(", ");
  const reach = item.inserted > 0 && item.depthAfter ? ` (hasta ${meters(item.depthAfter)})` : "";
  return `${text}${reach}`;
}
