import { INTENSITY, TERMS, type Term } from "@/features/sondajes/voice/glossary";
import { fold, numbersToDigits } from "@/features/sondajes/voice/text";

// Convierte lo dictado en filas del logueo (mismo formato que el quick log). Funciona por reglas, sin internet:
// siempre dice qué entendió y nunca inventa un dato que no se dijo. El geólogo revisa antes de guardar.

export type DraftMineral = { mineral: string; pct: string; style: string };
export type DraftStructure = { type: string; angle: string; fracCount: string };
export type LogRowDraft = {
  fromDepth: string;
  toDepth: string;
  lithology: string;
  texture: string;
  support: string;
  alteration1: string;
  alteration1Int: string;
  alteration2: string;
  alteration2Int: string;
  minerals: DraftMineral[]; // hasta 4, como el quick log
  structures: DraftStructure[]; // hasta 2
  description: string; // observaciones del tramo
  raw: string; // lo que se dictó para este tramo (para revisar)
  notes: string[]; // avisos de este tramo
};
export type Preview = { rows: LogRowDraft[]; warnings: string[]; normalized: string };

export const MAX_MINERALS = 4;
export const MAX_STRUCTURES = 2;

type Hit = { term: Term; start: number; end: number };

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Códigos que son palabras comunes del español: «por» (textura POR) se confundiría con «por ciento».
const COMMON_WORDS = new Set(["por", "na"]);

// Todas las frases del glosario (más el código mismo, dicho tal cual), de la más larga a la más corta.
const PHRASES = (() => {
  const codeSeen = new Map<string, number>();
  for (const term of TERMS) codeSeen.set(term.code.toLowerCase(), (codeSeen.get(term.code.toLowerCase()) ?? 0) + 1);
  const list: Array<{ term: Term; phrase: string }> = [];
  for (const term of TERMS) {
    for (const phrase of term.say) list.push({ term, phrase });
    const code = term.code.toLowerCase();
    // El código dicho tal cual («qttbx», «ckb»), salvo que sea ambiguo entre dos tipos.
    if (code.length >= 2 && codeSeen.get(code) === 1 && !term.say.includes(code) && !COMMON_WORDS.has(code)) list.push({ term, phrase: code });
  }
  return list.sort((a, b) => b.phrase.length - a.phrase.length);
})();

function findTerms(folded: string): Hit[] {
  const hits: Hit[] = [];
  const taken: Array<[number, number]> = [];
  for (const { term, phrase } of PHRASES) {
    const pattern = new RegExp(`(?<![a-z0-9])${escape(phrase).replace(/ /g, "\\s+")}(?![a-z0-9])`, "g");
    for (const match of folded.matchAll(pattern)) {
      const start = match.index!;
      const end = start + match[0].length;
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      taken.push([start, end]);
      hits.push({ term, start, end });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

const NUMBER = "(\\d+(?:\\.\\d+)?)";

// Intensidad de 1 a 5: un número («argilización 3», «intensidad 4») o una palabra («moderada»).
function intensityAfter(folded: string, from: number, to: number): { value: number; end: number } | null {
  const window = folded.slice(from, to);
  const numeric = window.match(/^\s*(?:de\s+)?(?:intensidad\s+|int\.?\s*)?([1-5])(?![\d.]|\s*(?:%|por\s*ciento|grados|°|m\b|metros))/);
  if (numeric) return { value: Number(numeric[1]), end: from + numeric[0].length };
  for (const { say, value } of INTENSITY) {
    const word = new RegExp(`(?<![a-z])${escape(say).replace(/ /g, "\\s+")}(?![a-z])`).exec(window);
    if (word) return { value, end: from + word.index + word[0].length };
  }
  return null;
}

// «de 3 a 6 metros», «desde 12 hasta 15», «3 a 6 m». Evita confundir «2 a 3 por ciento» con un tramo.
function findRanges(folded: string) {
  const ranges: Array<{ from: number; to: number; start: number; end: number }> = [];
  const pattern = new RegExp(`(?:(de(?:sde)?)\\s+)?(?:los\\s+)?${NUMBER}\\s*(m(?:etros?)?\\b)?\\s*(?:a|hasta|al)\\s+(?:los\\s+)?${NUMBER}\\s*(m(?:etros?)?\\b)?`, "g");
  for (const match of folded.matchAll(pattern)) {
    const start = match.index!;
    const end = start + match[0].length;
    const from = Number(match[2]);
    const to = Number(match[4]);
    const after = folded.slice(end, end + 14);
    if (/^\s*(%|por\s*ciento|grados|°)/.test(after)) continue;
    const startsSentence = start === 0 || /[.;\n]\s*$/.test(folded.slice(0, start));
    const hasHint = Boolean(match[1] || match[3] || match[5]) || startsSentence;
    if (!hasHint || !(to > from) || to - from > 80) continue;
    ranges.push({ from, to, start, end });
  }
  return ranges;
}

// «hasta 15 metros …»: el tramo sigue donde terminó el anterior.
function findUntil(folded: string, taken: Array<{ start: number; end: number }>) {
  const found: Array<{ to: number; start: number; end: number }> = [];
  for (const match of folded.matchAll(new RegExp(`(?<![a-z])hasta\\s+(?:los\\s+)?${NUMBER}\\s*(?:m(?:etros?)?\\b)?`, "g"))) {
    const start = match.index!;
    const end = start + match[0].length;
    if (taken.some((range) => start < range.end && end > range.start)) continue;
    if (/^\s*(%|por\s*ciento|grados)/.test(folded.slice(end, end + 14))) continue;
    found.push({ to: Number(match[1]), start, end });
  }
  return found;
}

function emptyRow(from: string, to: string, raw: string): LogRowDraft {
  return {
    fromDepth: from, toDepth: to, lithology: "", texture: "", support: "", alteration1: "", alteration1Int: "", alteration2: "", alteration2Int: "",
    minerals: [], structures: [], description: "", raw, notes: []
  };
}

function parseSegment(raw: string, from: string, to: string): LogRowDraft {
  const row = emptyRow(from, to, raw);
  // Las observaciones («observación: roca muy fracturada») son texto libre: no se buscan términos en ellas.
  const obs = /(?<![a-z])observaci[oó]n(?:es)?\s*:?\s*/i.exec(raw.normalize("NFC"));
  const body = obs ? raw.slice(0, obs.index) : raw;
  if (obs) row.description = raw.slice(obs.index + obs[0].length).trim();
  const folded = fold(body);
  const hits = findTerms(folded);
  const alterations: Hit[] = [];
  for (const [index, hit] of hits.entries()) {
    switch (hit.term.kind) {
      case "lithology":
        if (!row.lithology) row.lithology = hit.term.code;
        else if (row.lithology !== hit.term.code) row.notes.push(`Se mencionó otra litología (${hit.term.code}); se dejó ${row.lithology}.`);
        break;
      case "alteration":
        alterations.push(hit);
        break;
      case "texture":
        if (!row.texture) row.texture = hit.term.code;
        break;
      case "support":
        if (!row.support) row.support = hit.term.code;
        break;
      case "mineral": {
        // El estilo («diseminada») no corta la búsqueda: «pirita diseminada 2 por ciento».
        const boundary = hits.slice(index + 1).find((other) => other.term.kind !== "style")?.start ?? folded.length;
        const after = folded.slice(hit.end, Math.min(boundary, hit.end + 44));
        const before = folded.slice(Math.max(0, hit.start - 26), hit.start);
        const pctAfter = after.match(new RegExp(`(?:(menos\\s+de)\\s+)?${NUMBER}\\s*(?:%|por\\s*ciento)`));
        const pctBefore = before.match(new RegExp(`(?:(menos\\s+de)\\s+)?${NUMBER}\\s*(?:%|por\\s*ciento)\\s*(?:de|en)?\\s*$`));
        const found = pctAfter ?? pctBefore;
        // «trazas de pirita» / «pirita en trazas» / «menos de 1 %»: en el quick log se anota «<1».
        const trace = !found && (/trazas?\s+(?:de\s+)?(?:la\s+)?$/.test(before) || /^\s*(?:\w+\s+)?(?:en\s+)?trazas?(?![a-z])/.test(after));
        const pct = found ? `${found[1] ? "<" : ""}${found[2]}` : trace ? "<1" : "";
        const style = hits.find((other) => other.term.kind === "style" && other.start >= hit.end && other.start - hit.end <= 22 && other.start <= boundary)?.term
          ?? hits.find((other) => other.term.kind === "style" && other.end <= hit.start && hit.start - other.end <= 6)?.term;
        if (row.minerals.length < MAX_MINERALS) row.minerals.push({ mineral: hit.term.code, pct, style: style ? style.code : "" });
        else row.notes.push(`Más de ${MAX_MINERALS} minerales: se omitió ${hit.term.label}.`);
        break;
      }
      case "structure": {
        const angle = folded.slice(hit.end, hit.end + 30).match(new RegExp(`${NUMBER}\\s*(?:grados|°)`));
        const fractures = folded.slice(hit.end, hit.end + 40).match(/(\d+)\s*fracturas/);
        if (row.structures.length < MAX_STRUCTURES) row.structures.push({ type: hit.term.code, angle: angle ? angle[1]! : "", fracCount: fractures ? fractures[1]! : "" });
        break;
      }
      default:
        break;
    }
  }
  alterations.forEach((hit, index) => {
    const nextStart = alterations[index + 1]?.start ?? folded.length;
    const intensity = intensityAfter(folded, hit.end, Math.min(nextStart, hit.end + 36));
    const value = intensity ? String(intensity.value) : "";
    if (index === 0) {
      row.alteration1 = hit.term.code;
      row.alteration1Int = value;
    } else if (index === 1) {
      row.alteration2 = hit.term.code;
      row.alteration2Int = value;
    } else {
      row.notes.push(`Más de dos alteraciones: se omitió ${hit.term.label}.`);
    }
  });
  return row;
}

// startDepth: hasta dónde está logueado el pozo (el primer «hasta 15 metros» empieza ahí).
export function parseLog(input: string, startDepth: number | null = null): Preview {
  const normalized = numbersToDigits(input).replace(/\s+/g, " ").trim();
  const folded = fold(normalized);
  const warnings: string[] = [];
  if (!normalized) return { rows: [], warnings, normalized };

  type Mark = { from: number | null; to: number; start: number; end: number };
  const ranges: Mark[] = findRanges(folded);
  const untils = findUntil(folded, ranges).map((mark): Mark => ({ from: null, to: mark.to, start: mark.start, end: mark.end }));
  const marks = [...ranges, ...untils].sort((a, b) => a.start - b.start);

  const rows: LogRowDraft[] = [];
  if (marks.length === 0) {
    warnings.push("No se entendió ningún tramo («de 3 a 6 metros» o «hasta 6 metros»). Se muestra lo dictado como una sola fila sin profundidades.");
    rows.push(parseSegment(normalized, "", ""));
  } else {
    let cursor = startDepth;
    marks.forEach((mark, index) => {
      const nextStart = marks[index + 1]?.start ?? folded.length;
      const raw = normalized.slice(mark.end, nextStart).replace(/^[\s,.:;-]+|[\s,;-]+$/g, "");
      const from = mark.from ?? cursor;
      if (from === null) warnings.push(`«Hasta ${mark.to}» no tiene desde dónde empezar: indique «de X a ${mark.to}».`);
      rows.push(parseSegment(raw, from === null ? "" : String(from), String(mark.to)));
      cursor = mark.to;
    });
    const before = normalized.slice(0, marks[0]!.start).trim();
    if (before) warnings.push(`Se dijo algo antes del primer tramo y no se asignó a ninguna fila: «${before}».`);
  }
  rows.forEach((row, index) => {
    const prev = rows[index - 1];
    const from = Number(row.fromDepth);
    if (prev && prev.toDepth !== "" && row.fromDepth !== "" && Math.abs(from - Number(prev.toDepth)) > 0.001) {
      warnings.push(`El tramo que empieza en ${row.fromDepth} m no continúa donde terminó el anterior (${prev.toDepth} m).`);
    }
    if (!row.lithology && row.raw) warnings.push(`El tramo ${row.fromDepth || "?"}–${row.toDepth || "?"} m no tiene litología reconocida.`);
  });
  return { rows, warnings, normalized };
}

// Revisión de lo que se va a guardar: lo que el logueo no aceptaría o parece un error.
export function validateRows(rows: LogRowDraft[], loggedTo: number | null): string[] {
  const problems: string[] = [];
  rows.forEach((row, index) => {
    const label = `Fila ${index + 1}`;
    const from = Number(row.fromDepth);
    const to = Number(row.toDepth);
    if (row.fromDepth === "" || row.toDepth === "" || Number.isNaN(from) || Number.isNaN(to)) problems.push(`${label}: faltan las profundidades.`);
    else if (to <= from) problems.push(`${label}: «hasta» debe ser mayor que «desde».`);
    else if (loggedTo !== null && from < loggedTo - 0.001) problems.push(`${label}: empieza en ${from} m, pero el pozo ya está logueado hasta ${loggedTo} m (se pisaría lo existente).`);
    if (!row.lithology) problems.push(`${label}: falta la litología.`);
    const prev = rows[index - 1];
    if (prev && prev.toDepth !== "" && row.fromDepth !== "" && Math.abs(from - Number(prev.toDepth)) > 0.001) problems.push(`${label}: no continúa donde terminó la anterior (${prev.toDepth} m).`);
    for (const key of ["alteration1Int", "alteration2Int"] as const) {
      if (row[key] !== "" && !(Number(row[key]) >= 1 && Number(row[key]) <= 5)) problems.push(`${label}: la intensidad debe estar entre 1 y 5.`);
    }
  });
  return problems;
}
