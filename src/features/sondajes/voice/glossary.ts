import { distance, fold } from "@/features/sondajes/voice/text";

// Glosario geológico del equipo (códigos del quick log) con cómo se dicen en voz alta, incluido el spanglish.
// Es el punto de partida: los geólogos lo completan con los términos y apodos que realmente usan.

export type TermKind = "lithology" | "alteration" | "mineral" | "style" | "texture" | "support" | "structure";
export type Term = { kind: TermKind; code: string; label: string; say: string[] };

export const TERMS: Term[] = [
  // Litología
  { kind: "lithology", code: "ct", label: "Toba cristalina", say: ["toba cristalina", "tobas cristalinas"] },
  { kind: "lithology", code: "lt", label: "Toba lítica", say: ["toba litica", "tobas liticas"] },
  { kind: "lithology", code: "dc", label: "Dacita", say: ["dacita", "dacitas"] },
  { kind: "lithology", code: "flt", label: "Zona de falla", say: ["zona de falla"] },
  { kind: "lithology", code: "QTBx", label: "Brecha cuarzo-turmalínica", say: ["brecha cuarzo turmalinica", "brecha de cuarzo turmalina", "brecha cuarzo turmalina", "cuarzo turmalina brecha"] },
  { kind: "lithology", code: "QTB", label: "Cuarzo-turmalina", say: ["cuarzo turmalina masiva"] },
  { kind: "lithology", code: "PBLBX", label: "Brecha PBLBX", say: ["brecha pblbx"] },
  { kind: "lithology", code: "ob", label: "Relleno (overburden)", say: ["relleno", "overburden", "sobrecarga", "material de relleno"] },
  // Alteración
  { kind: "alteration", code: "Arg", label: "Argílica", say: ["argilica", "argilico", "argilizacion", "argilizada", "argilizado"] },
  { kind: "alteration", code: "Sil", label: "Silícica", say: ["silicica", "silicico", "silicificacion", "silicificada", "silicificado"] },
  { kind: "alteration", code: "Ser", label: "Sericítica", say: ["sericitica", "sericitico", "sericitizacion", "sericitizada"] },
  { kind: "alteration", code: "Prop", label: "Propilítica", say: ["propilitica", "propilitico", "propilitizacion"] },
  { kind: "alteration", code: "Ox", label: "Oxidación", say: ["oxidacion", "oxidada", "oxidado"] },
  { kind: "alteration", code: "Chl", label: "Cloritización", say: ["cloritizacion", "cloritica", "clorita", "cloritizada"] },
  { kind: "alteration", code: "Tur", label: "Turmalinización", say: ["turmalinizacion", "turmalinizada"] },
  // Minerales
  { kind: "mineral", code: "Py", label: "Pirita", say: ["pirita"] },
  { kind: "mineral", code: "Spc", label: "Especularita", say: ["especularita", "especular"] },
  { kind: "mineral", code: "Hm", label: "Hematita", say: ["hematita", "hematites"] },
  { kind: "mineral", code: "Lm", label: "Limonita", say: ["limonita"] },
  { kind: "mineral", code: "FeOx", label: "Óxidos de Fe", say: ["oxidos de hierro", "oxidos de fe", "oxido de hierro"] },
  { kind: "mineral", code: "Mar", label: "Marcasita", say: ["marcasita"] },
  { kind: "mineral", code: "Sid", label: "Siderita", say: ["siderita"] },
  { kind: "mineral", code: "Qz", label: "Cuarzo", say: ["cuarzo"] },
  // Estilo de la mineralización
  { kind: "style", code: "DISS", label: "Diseminado", say: ["diseminado", "diseminada", "diseminados", "diseminadas"] },
  { kind: "style", code: "VNLET", label: "Vetillas", say: ["vetillas", "vetilla", "en vetillas"] },
  { kind: "style", code: "VEIN", label: "Veta", say: ["veta", "vetas"] },
  { kind: "style", code: "CAV", label: "Cavidades", say: ["cavidades", "cavidad", "en cavidades"] },
  { kind: "style", code: "STKW", label: "Stockwork", say: ["stockwork", "stock work", "estocwork"] },
  // Textura y soporte
  { kind: "texture", code: "APH", label: "Afanítica", say: ["afanitica", "afanitico"] },
  { kind: "texture", code: "LAP", label: "Lapilli", say: ["lapilli", "lapillitica", "lapillitico"] },
  { kind: "texture", code: "FRAG", label: "Fragmental", say: ["fragmental"] },
  { kind: "texture", code: "CRK", label: "Craquelada", say: ["craquelada", "craquelado"] },
  { kind: "texture", code: "BAND", label: "Bandeada", say: ["bandeada", "bandeado"] },
  { kind: "support", code: "MTRX", label: "Matriz", say: ["matriz soportada", "matriz soportado", "soportada por matriz"] },
  { kind: "support", code: "CLAST", label: "Clastos", say: ["clasto soportada", "clasto soportado", "soportada por clastos"] },
  // Estructuras
  { kind: "structure", code: "Fa", label: "Falla", say: ["falla", "fallas"] }
];

// Palabras de intensidad (escala 1 a 5 del logueo).
export const INTENSITY: Array<{ say: string; value: number }> = [
  { say: "muy debil", value: 1 },
  { say: "debil a moderada", value: 2 },
  { say: "leve a moderada", value: 2 },
  { say: "debil a moderado", value: 2 },
  { say: "leve a moderado", value: 2 },
  { say: "moderada a fuerte", value: 4 },
  { say: "moderado a fuerte", value: 4 },
  { say: "muy fuerte", value: 5 },
  { say: "debil", value: 1 },
  { say: "leve", value: 1 },
  { say: "ligera", value: 1 },
  { say: "ligero", value: 1 },
  { say: "moderada", value: 3 },
  { say: "moderado", value: 3 },
  { say: "fuerte", value: 4 },
  { say: "intensa", value: 5 },
  { say: "intenso", value: 5 }
];

// Vocabulario de una sola palabra para corregir lo que el reconocimiento escribe mal.
type Entry = { word: string; show: string };
const VOCAB: Entry[] = (() => {
  const seen = new Map<string, string>();
  for (const term of TERMS) {
    for (const phrase of term.say) {
      for (const word of phrase.split(" ")) {
        if (word.length >= 5 && !seen.has(word)) seen.set(word, word);
      }
    }
  }
  // Acentos para mostrar la palabra bien escrita.
  const accents: Record<string, string> = {
    litica: "lítica", liticas: "líticas", turmalinica: "turmalínica", argilica: "argílica", silicica: "silícica", sericitica: "sericítica",
    propilitica: "propilítica", oxidacion: "oxidación", oxidos: "óxidos", cloritizacion: "cloritización", turmalinizacion: "turmalinización",
    argilizacion: "argilización", silicificacion: "silicificación", sericitizacion: "sericitización", propilitizacion: "propilitización",
    lapillitica: "lapillítica", afanitica: "afanítica", afanitico: "afanítico", cloritica: "clorítica", argilico: "argílico", silicico: "silícico",
    sericitico: "sericítico", propilitico: "propilítico", lapillitico: "lapillítico"
  };
  const entries: Entry[] = [...seen.keys()].map((word) => ({ word, show: accents[word] ?? word }));
  entries.push({ word: "traza", show: "traza" }, { word: "trazas", show: "trazas" });
  // Frases que el reconocimiento suele pegar o partir mal («totalítica» por «toba lítica»).
  const phrases: Record<string, string> = {
    "toba litica": "toba lítica", "toba cristalina": "toba cristalina", "zona de falla": "zona de falla",
    "brecha cuarzo turmalinica": "brecha cuarzo-turmalínica", "oxidos de hierro": "óxidos de hierro",
    "matriz soportada": "matriz soportada", "clasto soportada": "clasto soportada"
  };
  for (const [phrase, show] of Object.entries(phrases)) {
    const glued = phrase.replace(/ /g, "");
    if (!seen.has(glued)) entries.push({ word: glued, show });
  }
  return entries;
})();

// Cosas que el reconocimiento escucha mal con frecuencia, separadas en dos palabras.
const MISHEARD: Array<[RegExp, string]> = [
  // La «t» inicial se pierde o se cambia: «oba lítica», «doba lítica»…
  [/(?<![\p{L}])(?:oba|toa|tova|hova|doba|goba|roba|poba)(?=\s+l[ií]tica|\s+cristalin)/giu, "toba"],
  // «trazas de pirita» escuchado como «rasa de pirita» o «trasa»
  [/(?<![\p{L}])(?:rasa|raza|trasa)(?=\s+de\s+\p{L})/giu, "traza"],
  [/(?<![\p{L}])trasas(?![\p{L}])/giu, "trazas"],
  [/(?<![\p{L}])total(?:es)?(?=\s+cristalin)/giu, "toba"],
  [/(?<![\p{L}])to\s+va(?=\s+l[ií]tica)/giu, "toba"]
];

export type Correction = { from: string; to: string; index: number };

// Cambia palabras que parecen un término del glosario mal escrito («argilisación» → «argilización»).
// Solo corrige si la primera letra coincide y hay una única mejor opción: es mejor no corregir que equivocarse.
export function correctWithGlossary(text: string): { text: string; corrections: Correction[] } {
  const corrections: Correction[] = [];
  const known = new Set(VOCAB.map((entry) => entry.word));
  let prepared = text.normalize("NFC");
  for (const [pattern, replacement] of MISHEARD) {
    prepared = prepared.replace(pattern, (match, offset: number) => {
      corrections.push({ from: match, to: replacement, index: offset });
      return replacement;
    });
  }
  const result = prepared.replace(/[\p{L}]{5,}/gu, (token, offset: number) => {
    const folded = fold(token);
    if (known.has(folded)) return token;
    const max = folded.length <= 7 ? 1 : 2;
    let best: Entry[] = [];
    let bestDistance = max + 1;
    for (const entry of VOCAB) {
      if (entry.word[0] !== folded[0]) continue;
      const d = distance(folded, entry.word, max);
      if (d < bestDistance) {
        bestDistance = d;
        best = [entry];
      } else if (d === bestDistance && d <= max) {
        best.push(entry);
      }
    }
    if (best.length !== 1 || bestDistance > max) return token;
    const replacement = token[0] === token[0]!.toUpperCase() && token[0] !== token[0]!.toLowerCase() ? best[0]!.show[0]!.toUpperCase() + best[0]!.show.slice(1) : best[0]!.show;
    corrections.push({ from: token, to: replacement, index: offset });
    return replacement;
  });
  return { text: result, corrections };
}
