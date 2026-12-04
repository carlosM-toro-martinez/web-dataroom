// Interpreta el texto leído de la etiqueta de una foto de cajas («POZO: 26DLP070 · CORE BOX: 29-30 · DE ML: 108.85 · A ML: 116.58»)
// y lo valida con lo que el sistema ya sabe. El lector de imágenes se equivoca a veces: por eso todo se contrasta y se marca la confianza.

export type LabelReading = {
  hole: string | null;
  boxFrom: number | null;
  boxTo: number | null;
  fromDepth: number | null;
  toDepth: number | null;
  toDepthApprox: boolean; // «~299.70»: el metro final es aproximado
  date: string | null; // AAAA-MM-DD
  issues: string[];
  confidence: "alta" | "media" | "baja";
};

// Metros por caja aproximados en este proyecto (HQ): sirve para detectar un número de caja o de metros mal leído.
export const METERS_PER_BOX = 3.7;

const toNumber = (text: string) => Number(text.replace(",", "."));

// «17636» → 176.36; «2803» → 28.03; «108.85» → 108.85
function depthFrom(raw: string): number | null {
  const clean = raw.replace(/\s+/g, "").replace(",", ".");
  if (/^\d{1,3}\.\d{1,2}$/.test(clean)) return Number(clean);
  if (/^\d{3,5}$/.test(clean)) return Number(`${clean.slice(0, -2)}.${clean.slice(-2)}`);
  if (/^\d{1,3}$/.test(clean)) return Number(clean);
  return null;
}

function holeFrom(text: string, known: string[]): string | null {
  // «26DLP070», «260LP080», «26DIPO70»: lo que importa son los dígitos finales, que se buscan entre los pozos conocidos.
  const folded = text.toUpperCase().replace(/[^A-Z0-9 ]/g, "");
  const candidates = [...folded.matchAll(/(?:26|2B|ZG)?\s?[D0O]\s?[IL1]\s?P\s?([0O]?[\dO]{2})/g)].map((m) => m[1]!.replace(/O/g, "0"));
  for (const tail of candidates) {
    const digits = tail.padStart(3, "0");
    const hit = known.find((code) => code.endsWith(digits));
    if (hit) return hit;
  }
  return null;
}

function dateFrom(text: string): string | null {
  // Puede venir con otras palabras alrededor («DDH-2026-LIPEÑA | Fecha:05-11-26»): se prueban todas las fechas posibles
  // y se prefiere la que va después de la palabra «fecha».
  const found: Array<{ iso: string; afterWord: boolean }> = [];
  const word = text.search(/f?e?ch[a4]/i);
  for (const match of text.matchAll(/(\d{1,2})(?:\s*[-–./:]\s*|\s+)(\d{1,2})(?:\s*[-–./:]\s*|\s+)(\d{2})(?!\d)/g)) {
    const [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (d < 1 || d > 31 || m < 1 || m > 12 || y < 24 || y > 35) continue;
    found.push({ iso: `20${String(y).padStart(2, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`, afterWord: word >= 0 && (match.index ?? 0) >= word });
  }
  return (found.find((item) => item.afterWord) ?? found[0])?.iso ?? null;
}

type Candidate<T> = { value: T; complete: boolean };

// Elige entre lo leído en cada ventana: se prefiere lo completo (no cortado al borde) y, entre iguales, lo que más se repite.
function pick<T>(candidates: Array<Candidate<T>>, key: (value: T) => string): T | null {
  if (!candidates.length) return null;
  const pool = candidates.some((c) => c.complete) ? candidates.filter((c) => c.complete) : candidates;
  const counts = new Map<string, { value: T; n: number }>();
  for (const c of pool) {
    const k = key(c.value);
    counts.set(k, { value: c.value, n: (counts.get(k)?.n ?? 0) + 1 });
  }
  return [...counts.values()].sort((x, y) => y.n - x.n)[0]!.value;
}

export function readLabel(windows: string[], dateText: string, knownHoles: string[]): LabelReading {
  const issues: string[] = [];
  const holes: Array<Candidate<string>> = [];
  const boxes: Array<Candidate<{ a: number; b: number | null }>> = [];
  const froms: Array<Candidate<number>> = [];
  const tos: Array<Candidate<{ v: number; approx: boolean }>> = [];

  for (const window of windows) {
    const upper = window.toUpperCase();
    const hole = holeFrom(window, knownHoles);
    if (hole) holes.push({ value: hole, complete: true });

    for (const m of upper.matchAll(/(?:B[O0]X|8OX)\s*[:.;]?\s*(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?/g)) {
      boxes.push({ value: { a: Number(m[1]), b: m[2] ? Number(m[2]) : null }, complete: m.index! + m[0].length < upper.length - 1 && /\s*D\s?E/.test(upper.slice(m.index! + m[0].length, m.index! + m[0].length + 6)) });
    }
    for (const m of upper.matchAll(/[:.\s]\s*(\d{1,3})\s*[-–—]\s*(\d{1,3})\s*(?=D\s?E\s*M)/g)) boxes.push({ value: { a: Number(m[1]), b: Number(m[2]) }, complete: true });
    for (const m of upper.matchAll(/[:.]\s*(\d{1,3})(?=\s*D\s?E\s*M)/g)) boxes.push({ value: { a: Number(m[1]), b: null }, complete: true });

    for (const m of upper.matchAll(/D\s?E\s*M\s?[LI1]?\s*[:.]?\s*(\d{1,3}\s*[.,]\s*\d{1,2}|\d{3,5})(?!\d)/g)) {
      const value = depthFrom(m[1]!);
      if (value !== null) froms.push({ value, complete: m.index! + m[0].length < upper.length - 1 && /\d[.,]\d{2}$|^\d{4,5}$/.test(m[1]!.replace(/\s+/g, "")) });
    }
    for (const m of upper.matchAll(/(?<![A-Z])A\s*M\s?[LI1]?\s*[:.\-]?\s*([~≈])?\s*(\d{1,3}\s*[.,]\s*\d{1,2}|\d{2,5})(?!\d)/g)) {
      const value = depthFrom(m[2]!);
      if (value !== null) tos.push({ value: { v: value, approx: Boolean(m[1]) }, complete: /\d[.,]\d{2}$|^\d{4,5}$/.test(m[2]!.replace(/\s+/g, "")) });
    }
    // «ML: 11.65» sin la «A» (la ventana la cortó): el último número con decimales de la ventana derecha.
    const tail = [...upper.matchAll(/M\s?[LI1]\s*[:.]\s*([~≈])?\s*(\d{1,3}[.,]\d{2})(?!\d)/g)].pop();
    if (tail && !/D\s?E\s*M\s?[LI1]\s*[:.]\s*$/.test(upper.slice(0, tail.index! + 1))) tos.push({ value: { v: toNumber(tail[2]!), approx: Boolean(tail[1]) }, complete: false });
  }

  const hole = pick(holes, (v) => v);
  const box = pick(boxes, (v) => `${v.a}-${v.b ?? ""}`);
  const fromDepth = pick(froms, (v) => v.toFixed(2));
  const to = pick(tos, (v) => v.v.toFixed(2));
  const boxFrom = box ? box.a : null;
  const boxTo = box && box.b !== null && box.b >= box.a && box.b - box.a <= 3 ? box.b : null;
  let toDepth = to ? to.v : null;
  const toDepthApprox = to ? to.approx : false;
  // Un metro final menor que el inicial suele ser un dígito perdido («16.58» por «116.58»).
  if (toDepth !== null && fromDepth !== null && toDepth <= fromDepth) {
    const base = Math.floor(fromDepth / 100) * 100;
    const fixed = [base, base + 100].map((h) => h + toDepth!).find((value) => value > fromDepth && value - fromDepth <= 12);
    if (fixed !== undefined) {
      issues.push(`El metro final se leyó «${toDepth}» y se corrigió a ${fixed.toFixed(2)} (faltaba un dígito).`);
      toDepth = fixed;
    }
  }
  const date = dateFrom(dateText);

  if (!hole) issues.push("No se pudo leer el pozo.");
  if (boxFrom === null) issues.push("No se pudo leer el número de caja.");
  if (fromDepth === null || toDepth === null) issues.push("No se pudieron leer los metros.");
  else if (toDepth <= fromDepth) issues.push(`Los metros no tienen sentido (${fromDepth} a ${toDepth}).`);
  else if (toDepth - fromDepth > 12) issues.push(`Los metros (${fromDepth} a ${toDepth}) abarcan demasiado para una o dos cajas.`);
  if (boxFrom !== null && fromDepth !== null) {
    const expected = fromDepth / METERS_PER_BOX + 1;
    if (Math.abs(boxFrom - expected) > 3) issues.push(`La caja ${boxFrom} no cuadra con ${fromDepth} m (se esperaría cerca de la ${Math.round(expected)}).`);
  }
  if (!date) issues.push("No se pudo leer la fecha (se usará la de la foto).");

  const missing = [hole, boxFrom, fromDepth, toDepth].filter((v) => v === null).length;
  const confidence = missing > 0 || issues.some((i) => i.includes("no tienen sentido") || i.includes("no cuadra")) ? "baja" : issues.length ? "media" : "alta";
  return { hole, boxFrom, boxTo, fromDepth, toDepth, toDepthApprox, date, issues, confidence };
}

export type BatchItem = { id: string; reading: LabelReading };

// Contrasta cada foto con la anterior del mismo pozo: la caja siguiente empieza donde terminó la anterior y su número sigue al anterior.
// Si el dato de una es evidentemente inválido y el de la vecina es válido, se toma el de la vecina y se avisa; si no, solo se avisa.
export function reconcile(items: BatchItem[]): Map<string, string[]> {
  const notes = new Map<string, string[]>();
  const add = (id: string, note: string) => notes.set(id, [...(notes.get(id) ?? []), note]);

  // Un lote suele ser de un solo pozo: la foto cuyo pozo no se pudo leer toma el del resto.
  const counts = new Map<string, number>();
  for (const item of items) if (item.reading.hole) counts.set(item.reading.hole, (counts.get(item.reading.hole) ?? 0) + 1);
  const [majority, votes] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  if (majority && votes >= 2 && votes / items.length >= 0.6) {
    for (const item of items) {
      if (!item.reading.hole) {
        item.reading.hole = majority;
        add(item.id, `No se leyó el pozo: se asumió ${majority}, como el resto del lote.`);
      }
    }
  }

  const byHole = new Map<string, BatchItem[]>();
  for (const item of items) {
    if (!item.reading.hole) continue;
    byHole.set(item.reading.hole, [...(byHole.get(item.reading.hole) ?? []), item]);
  }
  const validSpan = (r: LabelReading) => r.fromDepth !== null && r.toDepth !== null && r.toDepth > r.fromDepth && r.toDepth - r.fromDepth <= 12;
  for (const list of byHole.values()) {
    list.sort((a, b) => (a.reading.boxFrom ?? 0) - (b.reading.boxFrom ?? 0));
    list.forEach((item, index) => {
      const prev = list[index - 1];
      if (!prev) return;
      const r = item.reading;
      const p = prev.reading;
      const prevLast = p.boxTo ?? p.boxFrom;
      const consecutive = prevLast !== null && r.boxFrom !== null && r.boxFrom === prevLast + 1;
      if (p.toDepth !== null && r.fromDepth !== null && Math.abs(r.fromDepth - p.toDepth) > 0.011) {
        if (consecutive && !validSpan(r) && p.toDepth !== null) {
          add(item.id, `Los metros iniciales (${r.fromDepth}) no tenían sentido: se tomó ${p.toDepth}, donde terminó la caja anterior.`);
          r.fromDepth = p.toDepth;
        } else if (consecutive && !validSpan(p) && r.fromDepth !== null && p.fromDepth !== null && r.fromDepth > p.fromDepth && r.fromDepth - p.fromDepth <= 12) {
          add(prev.id, `El metro final (${p.toDepth}) no tenía sentido: se tomó ${r.fromDepth}, donde empieza la caja siguiente.`);
          p.toDepth = r.fromDepth;
        } else {
          add(item.id, `No continúa donde terminó la caja anterior (${p.toDepth} m): revise los metros de las dos fotos.`);
        }
      }
      if (prevLast !== null && r.boxFrom !== null && r.boxFrom !== prevLast + 1) {
        add(item.id, `La caja ${r.boxFrom} no sigue a la ${prevLast}: puede faltar una foto o haberse leído mal.`);
      }
    });
  }
  return notes;
}
