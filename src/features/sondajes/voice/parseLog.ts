import { INTENSITY, TERMS, type Term } from "@/features/sondajes/voice/glossary";
import { fold, numbersToDigits } from "@/features/sondajes/voice/text";

// Convierte lo dictado en filas del logueo. Es una vista previa por reglas, sin internet y sin inteligencia artificial:
// siempre dice qué entendió y de dónde, y nunca inventa un dato que no se dijo.

export type PreviewMineral = { code: string; label: string; pct: string | null; style: string | null };
export type PreviewRow = {
  fromDepth: number | null;
  toDepth: number | null;
  lithology: Term | null;
  alteration1: { term: Term; intensity: number | null } | null;
  alteration2: { term: Term; intensity: number | null } | null;
  minerals: PreviewMineral[];
  texture: Term | null;
  support: Term | null;
  structures: Array<{ code: string; label: string; angle: number | null; fracCount: number | null }>;
  description: string;
};
export type Preview = { rows: PreviewRow[]; warnings: string[]; normalized: string };

type Hit = { term: Term; start: number; end: number };

// Todas las frases del glosario ordenadas de la más larga a la más corta (la más específica gana).
const PHRASES = TERMS.flatMap((term) => term.say.map((phrase) => ({ term, phrase }))).sort((a, b) => b.phrase.length - a.phrase.length);

function findTerms(folded: string): Hit[] {
  const hits: Hit[] = [];
  const taken: Array<[number, number]> = [];
  for (const { term, phrase } of PHRASES) {
    const pattern = new RegExp(`(?<![a-z0-9])${phrase.replace(/ /g, "\\s+")}(?![a-z0-9])`, "g");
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

function intensityNear(folded: string, from: number, to: number): number | null {
  const window = folded.slice(from, to);
  for (const { say, value } of INTENSITY) {
    if (new RegExp(`(?<![a-z])${say.replace(/ /g, "\\s+")}(?![a-z])`).test(window)) return value;
  }
  return null;
}

const NUMBER = "(\\d+(?:\\.\\d+)?)";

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
    const before = folded.slice(Math.max(0, start - 2), start);
    const startsSentence = start === 0 || /[.;\n]\s*$/.test(folded.slice(0, start)) || /^\s*$/.test(before);
    const hasHint = Boolean(match[1] || match[3] || match[5]) || startsSentence;
    if (!hasHint || !(to > from) || to - from > 80) continue;
    ranges.push({ from, to, start, end });
  }
  return ranges;
}

function parseSegment(raw: string, folded: string, from: number | null, to: number | null): PreviewRow {
  const hits = findTerms(folded);
  const row: PreviewRow = {
    fromDepth: from, toDepth: to, lithology: null, alteration1: null, alteration2: null, minerals: [], texture: null, support: null, structures: [], description: raw.trim()
  };
  const alterations: Hit[] = [];
  for (const [index, hit] of hits.entries()) {
    const next = hits[index + 1]?.start ?? folded.length;
    switch (hit.term.kind) {
      case "lithology":
        row.lithology ??= hit.term;
        break;
      case "alteration":
        alterations.push(hit);
        break;
      case "texture":
        row.texture ??= hit.term;
        break;
      case "support":
        row.support ??= hit.term;
        break;
      case "mineral": {
        // Estilo y porcentaje: lo que se dice justo después del mineral (o «2 por ciento de pirita» justo antes).
        // El estilo («diseminada») no corta la búsqueda: «pirita diseminada 2 por ciento».
        const boundary = hits.slice(index + 1).find((other) => other.term.kind !== "style")?.start ?? folded.length;
        const after = folded.slice(hit.end, Math.min(boundary, hit.end + 40));
        const before = folded.slice(Math.max(0, hit.start - 22), hit.start);
        const pct = after.match(new RegExp(`${NUMBER}\\s*(?:%|por\\s*ciento)`)) ?? before.match(new RegExp(`${NUMBER}\\s*(?:%|por\\s*ciento)\\s*(?:de|en)?\\s*$`));
        const style = hits.find((other) => other.term.kind === "style" && other.start >= hit.end && other.start - hit.end <= 22 && other.start <= next)?.term
          ?? hits.find((other) => other.term.kind === "style" && other.end <= hit.start && hit.start - other.end <= 6)?.term;
        // «trazas de pirita» / «pirita en trazas»: cantidad mínima, se anota como «tr».
        const trace = !pct && (/trazas?\s+(?:de\s+)?(?:la\s+)?$/.test(before) || /^\s*(?:\w+\s+)?(?:en\s+)?trazas?(?![a-z])/.test(after));
        row.minerals.push({ code: hit.term.code, label: hit.term.label, pct: pct ? pct[1]! : trace ? "tr" : null, style: style ? style.code : null });
        break;
      }
      case "structure": {
        // «zona de falla» ya es una litología.
        const angle = folded.slice(hit.end, hit.end + 30).match(new RegExp(`${NUMBER}\\s*(?:grados|°)`));
        const fractures = folded.slice(hit.end, hit.end + 40).match(/(\d+)\s*fracturas/);
        row.structures.push({ code: hit.term.code, label: hit.term.label, angle: angle ? Number(angle[1]) : null, fracCount: fractures ? Number(fractures[1]) : null });
        break;
      }
      default:
        break;
    }
  }
  alterations.forEach((hit, index) => {
    const nextStart = alterations[index + 1]?.start ?? folded.length;
    const intensity = intensityNear(folded, hit.end, Math.min(nextStart, hit.end + 36));
    if (index === 0) row.alteration1 = { term: hit.term, intensity };
    else if (index === 1) row.alteration2 = { term: hit.term, intensity };
  });
  return row;
}

export function parseLog(input: string): Preview {
  const normalized = numbersToDigits(input).replace(/\s+/g, " ").trim();
  const folded = fold(normalized);
  const warnings: string[] = [];
  if (!normalized) return { rows: [], warnings, normalized };
  const ranges = findRanges(folded);
  const rows: PreviewRow[] = [];
  if (ranges.length === 0) {
    warnings.push("No se entendió ningún tramo («de 3 a 6 metros»). Se muestra lo dictado como una sola fila sin profundidades.");
    rows.push(parseSegment(normalized, folded, null, null));
  } else {
    ranges.forEach((range, index) => {
      const nextStart = ranges[index + 1]?.start ?? folded.length;
      const raw = normalized.slice(range.end, nextStart).replace(/^[\s,.:;-]+|[\s,;-]+$/g, "");
      rows.push(parseSegment(raw, fold(raw), range.from, range.to));
    });
    const before = normalized.slice(0, ranges[0]!.start).trim();
    if (before) warnings.push(`Se dijo algo antes del primer tramo y no se asignó a ninguna fila: «${before}».`);
  }
  rows.forEach((row, index) => {
    const prev = rows[index - 1];
    if (prev && prev.toDepth != null && row.fromDepth != null && Math.abs(row.fromDepth - prev.toDepth) > 0.001) {
      warnings.push(`El tramo que empieza en ${row.fromDepth} m no continúa donde terminó el anterior (${prev.toDepth} m).`);
    }
    if (!row.lithology && row.description) warnings.push(`El tramo ${row.fromDepth ?? "?"}–${row.toDepth ?? "?"} m no tiene litología reconocida.`);
  });
  return { rows, warnings, normalized };
}
