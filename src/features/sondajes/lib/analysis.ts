import type { AnalysisData, AnalysisHole, AnalysisInterval, MineralEntry } from "@/features/sondajes/api/analysisApi";

export const COPPER_CODES = ["cpy", "bn", "chc", "cov", "cup", "mch", "cu"];

const EPSILON = 0.01;
export const round = (value: number) => Math.round(value * 1000) / 1000;

// Porcentaje anotado a ojo. «<1» se dibuja como la mitad; lo que no es un número no se dibuja.
export function parsePct(value: MineralEntry["pct"]): number | null {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim().replace(",", ".");
  const below = text.startsWith("<");
  const number = Number(below ? text.slice(1) : text);
  return Number.isFinite(number) ? (below ? number / 2 : number) : null;
}

export function pctOf(interval: AnalysisInterval, codes: string[]): number {
  return (interval.minerals ?? []).reduce(
    (sum, item) => (codes.includes(String(item.mineral ?? "").toLowerCase()) ? sum + (parsePct(item.pct) ?? 0) : sum),
    0
  );
}

export function intervalsByHole(data: AnalysisData) {
  const map = new Map<string, AnalysisInterval[]>();
  for (const interval of data.intervals) {
    const list = map.get(interval.holeId);
    if (list) list.push(interval);
    else map.set(interval.holeId, [interval]);
  }
  return map;
}

export const loggedDepth = (intervals: AnalysisInterval[]) => intervals.reduce((max, item) => Math.max(max, item.toDepth), 0);

// Solo los pozos con algo perforado o logueado.
export function workedHoles(data: AnalysisData): AnalysisHole[] {
  const logged = intervalsByHole(data);
  return data.holes.filter((hole) => hole.drilledDepth > 0 || logged.has(hole.id));
}

// ─── Revisión antes de exportar ──────────────────────────────────────────────
// Avisa lo que hay que mirar. No corrige nada.
// Dónde se corrige cada cosa. «survey» todavía no tiene pantalla.
export type ReviewTarget =
  | { kind: "tramo"; holeId: string; from: number; to: number }
  | { kind: "logueo" | "reportes" | "perforacion" | "pozo"; holeId: string }
  | { kind: "survey" };
export type ReviewPlace = { code: string; hole: string; holeId: string; from: number; to: number };
export type ReviewIssue = { level: "error" | "aviso"; hole: string | null; text: string; target?: ReviewTarget; places?: ReviewPlace[] };

export function reviewData(data: AnalysisData): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  const logged = intervalsByHole(data);
  const surveyed = new Set(data.surveys.map((survey) => survey.holeId));
  const spellings = new Map<string, ReviewPlace[]>();
  const note = (kind: string, code: string | null | undefined, hole: AnalysisHole, item: AnalysisInterval) => {
    if (!code) return;
    const key = `${kind}|${code.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    const list = spellings.get(key) ?? [];
    list.push({ code, hole: hole.code, holeId: hole.id, from: item.fromDepth, to: item.toDepth });
    spellings.set(key, list);
  };

  for (const hole of workedHoles(data)) {
    const add = (level: ReviewIssue["level"], text: string, target: ReviewTarget) => issues.push({ level, hole: hole.code, text, target });
    const holeId = hole.id;
    const intervals = logged.get(hole.id) ?? [];

    if (hole.east === null || hole.north === null) add("error", "No tiene coordenadas: no se puede ubicar en el mapa ni en Leapfrog.", { kind: "pozo", holeId });
    else if (hole.collarSource === "programada") add("aviso", "Se exportan las coordenadas programadas; falta la ubicación real.", { kind: "reportes", holeId });
    if (hole.elevation === null) add("aviso", "No tiene cota (altura).", { kind: "pozo", holeId });
    if (hole.azimuth === null || hole.dip === null) add("error", "No tiene azimut o inclinación.", { kind: "pozo", holeId });
    if (!surveyed.has(hole.id)) add("aviso", "Sin mediciones de desvío: se exporta como una recta.", { kind: "survey" });
    if (hole.collarSource === "reporte" && hole.plannedEast !== null && hole.plannedNorth !== null && hole.east !== null && hole.north !== null) {
      const distance = Math.hypot(hole.east - hole.plannedEast, hole.north - hole.plannedNorth);
      if (distance > 50) add("aviso", `La ubicación real está a ${Math.round(distance)} m de la programada: confirmar.`, { kind: "reportes", holeId });
    }

    let previous = 0;
    for (const item of intervals) {
      const range = `${round(item.fromDepth)}–${round(item.toDepth)} m`;
      const here: ReviewTarget = { kind: "tramo", holeId, from: item.fromDepth, to: item.toDepth };
      if (item.toDepth - item.fromDepth < EPSILON) add("error", `Tramo ${range}: el final no es mayor que el inicio.`, here);
      if (item.fromDepth < previous - EPSILON) add("error", `Tramo ${range}: se encima con el anterior.`, here);
      else if (item.fromDepth > previous + EPSILON && previous > 0) add("aviso", `Falta loguear de ${round(previous)} a ${round(item.fromDepth)} m.`, here);
      previous = Math.max(previous, item.toDepth);
      if (!item.lithology) add("aviso", `Tramo ${range}: sin tipo de roca.`, here);
      note("roca", item.lithology, hole, item);
      note("alteración", item.alteration1, hole, item);
      note("alteración", item.alteration2, hole, item);
      const seen = new Set<string>();
      for (const mineral of item.minerals ?? []) {
        const code = mineral.mineral ?? "";
        note("mineral", code, hole, item);
        // El mismo mineral puede ir dos veces si está de dos formas; con la misma forma parece repetido.
        const key = `${code}|${mineral.style ?? ""}`;
        if (code && seen.has(key)) add("aviso", `Tramo ${range}: el mineral ${code} está anotado dos veces con la misma forma.`, here);
        seen.add(key);
        if (mineral.pct !== null && mineral.pct !== undefined && mineral.pct !== "" && parsePct(mineral.pct) === null) {
          add("aviso", `Tramo ${range}: porcentaje «${mineral.pct}» de ${code} no es un número.`, here);
        }
      }
    }

    const depth = loggedDepth(intervals);
    if (hole.drilledDepth > 0 && depth > hole.drilledDepth + 0.5) add("aviso", `El logueo llega a ${round(depth)} m, más que lo perforado (${round(hole.drilledDepth)} m).`, { kind: "perforacion", holeId });
    if (hole.drilledDepth - depth >= 1) add("aviso", `Perforado ${round(hole.drilledDepth)} m, logueado ${round(depth)} m.`, { kind: "logueo", holeId });
  }

  for (const [key, places] of spellings) {
    const codes = [...new Set(places.map((place) => place.code))];
    if (codes.length > 1) issues.push({ level: "aviso", hole: null, text: `Código de ${key.split("|")[0]} escrito de varias formas: ${codes.join(" / ")}.`, places });
  }
  return issues.sort((a, b) => Number(a.level === "aviso") - Number(b.level === "aviso") || (a.hole ?? "").localeCompare(b.hole ?? ""));
}

// ─── Archivos para Leapfrog ──────────────────────────────────────────────────
type Cell = string | number | null | undefined;

export function toCsv(rows: Cell[][]): string {
  const cell = (value: Cell) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

const number = (value: number | null) => (value === null ? null : round(value));

export function leapfrogFiles(data: AnalysisData, generatedAt: Date): Record<string, string> {
  const logged = intervalsByHole(data);
  const holes = workedHoles(data);
  const rows = holes.flatMap((hole) => (logged.get(hole.id) ?? []).map((item) => ({ hole: hole.code, item })));
  // Una columna por mineral, con el código tal como se escribió: así los tramos no se repiten.
  // Si un mineral está anotado dos veces en un tramo (dos formas), la segunda va en sus propias columnas.
  const times = new Map<string, number>();
  for (const { item } of rows) {
    const count = new Map<string, number>();
    for (const entry of item.minerals ?? []) {
      if (!entry.mineral) continue;
      count.set(entry.mineral, (count.get(entry.mineral) ?? 0) + 1);
      times.set(entry.mineral, Math.max(times.get(entry.mineral) ?? 0, count.get(entry.mineral)!));
    }
  }
  const slots = [...times.keys()].sort().flatMap((code) =>
    Array.from({ length: times.get(code)! }, (_, index) => ({ code, index, name: index ? `${code}_${index + 1}` : code }))
  );
  const span = (hole: string, item: AnalysisInterval) => [hole, round(item.fromDepth), round(item.toDepth)];
  const entryOf = (item: AnalysisInterval, slot: { code: string; index: number }) => (item.minerals ?? []).filter((entry) => entry.mineral === slot.code)[slot.index];

  const survey = holes.flatMap((hole) => {
    const measured = data.surveys.filter((item) => item.holeId === hole.id);
    const planned: Cell[][] = hole.azimuth === null || hole.dip === null ? [] : [[hole.code, 0, hole.dip, hole.azimuth]];
    const real: Cell[][] = measured.map((item) => [hole.code, round(item.depth), item.dip, item.azimuth]);
    // Si las mediciones no empiezan en la boca, la orientación del pozo cubre el inicio.
    return measured.length && measured[0].depth === 0 ? real : [...planned, ...real];
  });

  return {
    "collar.csv": toCsv([
      ["HoleID", "East", "North", "Elevation", "MaxDepth", "CoordinateSource"],
      ...holes.map((hole) => [hole.code, number(hole.east), number(hole.north), number(hole.elevation), round(Math.max(hole.drilledDepth, loggedDepth(logged.get(hole.id) ?? []))), hole.collarSource])
    ]),
    "survey.csv": toCsv([["HoleID", "Depth", "Dip", "Azimuth"], ...survey]),
    "lithology.csv": toCsv([["HoleID", "From", "To", "Lithology"], ...rows.map(({ hole, item }) => [...span(hole, item), item.lithology])]),
    "alteration.csv": toCsv([
      ["HoleID", "From", "To", "Alteration1", "Intensity1", "Alteration2", "Intensity2"],
      ...rows.map(({ hole, item }) => [...span(hole, item), item.alteration1, item.alteration1Int, item.alteration2, item.alteration2Int])
    ]),
    "minerals.csv": toCsv([
      ["HoleID", "From", "To", ...slots.flatMap((slot) => [`${slot.name}_pct`, `${slot.name}_style`])],
      ...rows.map(({ hole, item }) => [...span(hole, item), ...slots.flatMap((slot) => [entryOf(item, slot)?.pct, entryOf(item, slot)?.style])])
    ]),
    "LEEME.txt": [
      `Exportación de sondajes (beta) - ${generatedAt.toLocaleString("es-BO")}`,
      "",
      "Importar en Leapfrog como datos de perforación: collar.csv, survey.csv y las tablas de intervalos",
      "lithology.csv, alteration.csv y minerals.csv.",
      "",
      "Antes de usar, confirmar con geología:",
      "- Dip: se exporta positivo hacia abajo.",
      "- CoordinateSource: 'programada' significa que no hay ubicación real registrada.",
      "- Los pozos sin mediciones de desvío se exportan con una sola orientación (recta).",
      "- Los porcentajes de minerales son estimación visual del logueo, no análisis de laboratorio.",
      "- Los códigos van tal como se escribieron.",
      ""
    ].join("\r\n")
  };
}
