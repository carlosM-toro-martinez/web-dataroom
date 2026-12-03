import type { LogInterval } from "@/features/sondajes/model/geology.schema";
import { TERMS } from "@/features/sondajes/voice/glossary";

// Arma un borrador del reporte geológico del día con lo que el sistema ya sabe: los partes de perforación y el logueo.
// Es un punto de partida: el geólogo lo revisa y lo corrige. No inventa nada que no esté en los datos.

type Shift = {
  date: string;
  toDepth: number;
  fromDepth: number;
  rigName?: string | null;
  diameter?: string | null;
  casing?: string | null;
  observations?: string | null;
};

export type ReportDraft = {
  fromDepth: number | null;
  toDepth: number | null;
  rigName: string | null;
  diameter: string | null;
  casing: string | null;
  startDate: string | null;
  endStatus: string | null;
  operationalNotes: string;
  geologySummary: string;
  sources: string[];
};

const day = (iso: string) => String(iso).slice(0, 10);
const dmy = (iso: string) => day(iso).split("-").reverse().join("/");
const m2 = (value: number) => value.toFixed(2);

const label = (kind: string, code: string) => TERMS.find((term) => term.kind === kind && term.code === code)?.label ?? code;
const WORD = ["", "débil", "débil a moderada", "moderada", "fuerte", "intensa"];
const intensityWord = (min: number, max: number) => (min === max ? WORD[min] : `${["", "débil", "débil", "moderada", "fuerte", "intensa"][min]} a ${["", "débil", "moderada", "moderada", "fuerte", "intensa"][max]}`);
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const join = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`);

const styleWord: Record<string, string> = { DISS: "diseminado", VNLET: "en vetillas", CAV: "en cavidades", VEIN: "en vetas", STKW: "en stockwork", MASS: "masivo" };

// Describe un tramo logueado como lo escriben en el reporte:
// «268.00–272.00 m. Brechas (QTB–QTBx), de textura fragmental, con argilización moderada a fuerte. Presentan Hematita diseminada (hasta 5 %)».
function describe(rows: LogInterval[]): string {
  const from = Math.min(...rows.map((row) => row.fromDepth));
  const to = Math.max(...rows.map((row) => row.toDepth));
  const lith = [...new Set(rows.map((row) => row.lithology).filter((code): code is string => Boolean(code)))];
  const textures = [...new Set(rows.map((row) => row.texture).filter((code): code is string => Boolean(code)))].map((code) => lower(label("texture", code)));

  const alterations = new Map<string, number[]>();
  for (const row of rows) {
    for (const [code, level] of [[row.alteration1, row.alteration1Int], [row.alteration2, row.alteration2Int]] as const) {
      if (code) alterations.set(code, [...(alterations.get(code) ?? []), level ?? 0]);
    }
  }
  const alts = [...alterations.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 3)
    .map(([code, levels]) => {
      const known = levels.filter((level) => level >= 1 && level <= 5);
      const text = lower(label("alteration", code));
      return known.length ? `${text} ${intensityWord(Math.min(...known), Math.max(...known))}` : text;
    });

  const minerals = new Map<string, { max: number; styles: Set<string>; trace: boolean }>();
  for (const row of rows) {
    for (const item of row.minerals ?? []) {
      const entry = minerals.get(item.mineral) ?? { max: 0, styles: new Set<string>(), trace: false };
      const pct = String(item.pct ?? "");
      if (pct.startsWith("<")) entry.trace = true;
      else if (Number(pct) > 0) entry.max = Math.max(entry.max, Number(pct));
      if (item.style) entry.styles.add(item.style);
      minerals.set(item.mineral, entry);
    }
  }
  const mins = [...minerals.entries()]
    .sort((a, b) => b[1].max - a[1].max)
    .slice(0, 5)
    .map(([code, info]) => {
      const styles = [...info.styles].map((style) => styleWord[style] ?? style.toLowerCase());
      const amount = info.max > 0 ? ` (hasta ${info.max} %)` : info.trace ? " (<1 %)" : "";
      return `${label("mineral", code)}${styles.length ? ` ${join(styles)}` : ""}${amount}`;
    });

  const parts = [`${m2(from)}–${m2(to)} m. ${lith.length ? lith.map((code) => label("lithology", code)).join(" y ") : "Litología sin registrar"}`];
  if (textures.length) parts[0] += `, de textura ${join(textures)}`;
  if (alts.length) parts[0] += `, con ${join(alts)}`;
  parts[0] += ".";
  if (mins.length) parts.push(`Presentan ${join(mins)}.`);
  return parts.join(" ");
}

// Junta los tramos seguidos con la misma litología en un solo párrafo, como se redacta un resumen.
export function summarizeLog(rows: LogInterval[], from: number, to: number): string {
  const inside = rows.filter((row) => row.toDepth > from + 0.001 && row.fromDepth < to - 0.001).sort((a, b) => a.fromDepth - b.fromDepth);
  const groups: LogInterval[][] = [];
  for (const row of inside) {
    const last = groups[groups.length - 1];
    if (last && last[last.length - 1]!.lithology === row.lithology && row.fromDepth - last[last.length - 1]!.toDepth < 0.01) last.push(row);
    else groups.push([row]);
  }
  return groups.map(describe).join(" ");
}

export function buildReportDraft(input: { date: string; previousTo: number | null; previousDate: string | null; holeStatus: string; shifts: Shift[]; log: LogInterval[]; startedAt: string | null }): ReportDraft {
  const sources: string[] = [];
  const upTo = input.shifts.filter((shift) => day(shift.date) <= day(input.date));
  const since = upTo.filter((shift) => !input.previousDate || day(shift.date) > day(input.previousDate));
  const ordered = [...since].sort((a, b) => day(a.date).localeCompare(day(b.date)));

  const fromDepth = input.previousTo ?? (ordered.length ? Math.min(...ordered.map((shift) => shift.fromDepth)) : null);
  const partesTo = upTo.length ? Math.max(...upTo.map((shift) => shift.toDepth)) : null;
  const logTo = input.log.length ? Math.max(...input.log.map((row) => row.toDepth)) : null;
  const toDepth = partesTo !== null && partesTo > (fromDepth ?? 0) ? partesTo : null;
  if (toDepth !== null) sources.push("Profundidad actual: último parte de perforación.");
  if (fromDepth !== null) sources.push(input.previousTo !== null ? "Profundidad anterior: el reporte anterior." : "Profundidad anterior: el primer parte de perforación.");

  const latest = [...since].reverse().find((shift) => shift.rigName) ?? [...upTo].reverse().find((shift) => shift.rigName);
  const diameter = [...since].reverse().find((shift) => shift.diameter)?.diameter ?? null;
  const casing = [...since].reverse().find((shift) => shift.casing)?.casing ?? null;

  // Observaciones operativas: lo que los operadores anotaron en sus partes, día por día.
  const notes = ordered
    .filter((shift) => shift.observations?.trim())
    .map((shift) => `${dmy(shift.date)}: ${shift.observations!.replace(/\s*\n\s*/g, " ").trim()}`);
  const operationalNotes = [...new Set(notes)].join("\n");
  if (operationalNotes) sources.push("Observaciones operativas: las anotadas en los partes de perforación.");

  const summaryTo = toDepth ?? logTo;
  const geologySummary = fromDepth !== null && summaryTo !== null ? summarizeLog(input.log, fromDepth, summaryTo) : "";
  if (geologySummary) sources.push("Resumen geológico: armado desde el logueo del intervalo.");
  else if (input.log.length === 0) sources.push("Sin logueo en el pozo: el resumen geológico queda vacío.");

  const first = [...upTo].sort((a, b) => day(a.date).localeCompare(day(b.date)))[0];
  return {
    fromDepth, toDepth,
    rigName: latest?.rigName ?? null,
    diameter, casing,
    startDate: input.startedAt ?? (first ? day(first.date) : null),
    endStatus: input.holeStatus === "COMPLETED" ? "Finalizado" : input.holeStatus === "DRILLING" ? "En Progreso" : null,
    operationalNotes, geologySummary, sources
  };
}
