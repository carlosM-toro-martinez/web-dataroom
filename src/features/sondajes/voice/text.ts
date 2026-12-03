// Utilidades de texto para lo dictado: acentos, números dichos con palabras y distancia entre palabras.

export const stripAccents = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
// Misma longitud que el original (con el texto en NFC), para poder mapear posiciones.
export const fold = (text: string) => stripAccents(text.normalize("NFC")).toLowerCase();

const UNITS: Record<string, number> = {
  cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18,
  diecinueve: 19, veinte: 20, veintiuno: 21, veintiun: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24,
  veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29
};
const TENS: Record<string, number> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const HUNDREDS: Record<string, number> = {
  cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400,
  quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800,
  ochocientas: 800, novecientos: 900, novecientas: 900
};
const isNumberWord = (word: string) => word in UNITS || word in TENS || word in HUNDREDS || word === "mil";

// Convierte «treinta y cinco» → 35, «ciento veinte» → 120. Devuelve cuántas palabras consumió.
function readInteger(words: string[], start: number): { value: number; used: number } | null {
  let i = start;
  let total = 0;
  let current = 0;
  let any = false;
  while (i < words.length) {
    const word = words[i]!;
    if (word in HUNDREDS) {
      current += HUNDREDS[word]!;
    } else if (word in TENS) {
      current += TENS[word]!;
      // «treinta y cinco»
      if (words[i + 1] === "y" && words[i + 2] !== undefined && UNITS[words[i + 2]!] !== undefined && UNITS[words[i + 2]!]! < 10) {
        current += UNITS[words[i + 2]!]!;
        i += 2;
      }
    } else if (word in UNITS) {
      current += UNITS[word]!;
    } else if (word === "mil") {
      total += (current || 1) * 1000;
      current = 0;
    } else break;
    any = true;
    i += 1;
  }
  return any ? { value: total + current, used: i - start } : null;
}

// «doce coma cinco» → «12.5»; «veinte y medio» → «20.5»; «12,5» → «12.5». El resto del texto queda igual.
export function numbersToDigits(input: string): string {
  const text = input.normalize("NFC").replace(/(\d),(\d)/g, "$1.$2");
  const parts = text.split(/(\s+)/);
  const out: string[] = [];
  let i = 0;
  const wordOf = (index: number) => stripAccents(parts[index] ?? "").toLowerCase().replace(/[.,;:!?¿¡()]+$/g, "");
  const tailOf = (index: number) => (parts[index] ?? "").match(/[.,;:!?)]+$/)?.[0] ?? "";
  while (i < parts.length) {
    if (/^\s+$/.test(parts[i] ?? "") || parts[i] === "") {
      out.push(parts[i] ?? "");
      i += 1;
      continue;
    }
    // Reúne las palabras (sin los espacios) desde aquí para leer un número.
    const words: string[] = [];
    const idx: number[] = [];
    for (let j = i; j < parts.length && words.length < 12; j += 2) {
      words.push(wordOf(j));
      idx.push(j);
    }
    const first = words[0]!;
    // «por ciento» es un porcentaje, no el número 100.
    const afterPor = first === "ciento" && wordOf(i - 2) === "por";
    if (isNumberWord(first) && !afterPor) {
      const read = readInteger(words, 0);
      if (read) {
        let value = String(read.value);
        let used = read.used;
        // «coma» / «punto» + dígitos hablados o un número
        if ((words[used] === "coma" || words[used] === "punto") && words[used + 1] !== undefined) {
          let k = used + 1;
          let decimals = "";
          while (k < words.length && words[k] !== undefined && words[k]! in UNITS && UNITS[words[k]!]! < 10 && decimals.length < 3) {
            decimals += String(UNITS[words[k]!]);
            k += 1;
          }
          if (!decimals) {
            const more = readInteger(words, used + 1);
            if (more) {
              decimals = String(more.value);
              k = used + 1 + more.used;
            }
          }
          if (decimals) {
            value = `${value}.${decimals}`;
            used = k;
          }
        } else if (words[used] === "y" && words[used + 1] === "medio") {
          value = `${value}.5`;
          used += 2;
        }
        const last = idx[used - 1]!;
        out.push(value + tailOf(last));
        i = last + 1;
        continue;
      }
    }
    // «3 coma 5» ya con dígitos
    if (/^\d+$/.test(first) && (words[1] === "coma" || words[1] === "punto") && /^\d+$/.test(words[2] ?? "")) {
      const last = idx[2]!;
      out.push(`${first}.${words[2]}` + tailOf(last));
      i = last + 1;
      continue;
    }
    out.push(parts[i] ?? "");
    i += 1;
  }
  return out.join("");
}

// Distancia de edición (Levenshtein) con corte: si supera `max` devuelve max + 1.
export function distance(a: string, b: string, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, k) => k);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = row[0]!;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      row.push(value);
      if (value < best) best = value;
    }
    if (best > max) return max + 1;
    prev = row;
  }
  return prev[b.length]!;
}
