import { describe, expect, it } from "vitest";
import { correctWithGlossary } from "@/features/sondajes/voice/glossary";
import { parseLog } from "@/features/sondajes/voice/parseLog";
import { numbersToDigits } from "@/features/sondajes/voice/text";

describe("numbersToDigits", () => {
  it("convierte números dichos con palabras", () => {
    expect(numbersToDigits("de doce a quince metros")).toBe("de 12 a 15 metros");
    expect(numbersToDigits("treinta y cinco")).toBe("35");
    expect(numbersToDigits("ciento veinte")).toBe("120");
    expect(numbersToDigits("doscientos cincuenta y uno metros")).toBe("251 metros");
    expect(numbersToDigits("mil doscientos")).toBe("1200");
  });
  it("entiende decimales", () => {
    expect(numbersToDigits("tres coma cinco")).toBe("3.5");
    expect(numbersToDigits("doce y medio")).toBe("12.5");
    expect(numbersToDigits("12,5 metros")).toBe("12.5 metros");
    expect(numbersToDigits("cuarenta coma veinticinco")).toBe("40.25");
  });
  it("deja intacto lo que no es número", () => {
    expect(numbersToDigits("toba lítica con argilización")).toBe("toba lítica con argilización");
    expect(numbersToDigits("pirita al 2 %")).toBe("pirita al 2 %");
  });
});

describe("correctWithGlossary", () => {
  it("corrige términos mal escritos por el reconocimiento", () => {
    const { text, corrections } = correctWithGlossary("toba litica con argilisacion moderada y piritta");
    expect(text).toContain("argilización");
    expect(text).toContain("pirita");
    expect(corrections.length).toBeGreaterThanOrEqual(2);
  });
  it("no toca palabras comunes ni términos correctos", () => {
    const original = "De 3 a 6 metros perforación con recuperación completa, moderada y fuerte.";
    expect(correctWithGlossary(original).text).toBe(original);
    expect(correctWithGlossary("pirita diseminada").corrections).toHaveLength(0);
  });
});

describe("parseLog", () => {
  it("arma dos tramos con su litología, alteración y mineral", () => {
    const result = parseLog(
      "De cero a tres metros relleno. De tres a seis metros toba lítica, argilización moderada, pirita diseminada 2 por ciento, especularita en vetillas."
    );
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({ fromDepth: 0, toDepth: 3 });
    expect(result.rows[0]!.lithology?.code).toBe("ob");
    const second = result.rows[1]!;
    expect([second.fromDepth, second.toDepth]).toEqual([3, 6]);
    expect(second.lithology?.code).toBe("lt");
    expect(second.alteration1?.term.code).toBe("Arg");
    expect(second.alteration1?.intensity).toBe(3);
    expect(second.minerals.map((m) => [m.code, m.pct, m.style])).toEqual([
      ["Py", "2", "DISS"],
      ["Spc", null, "VNLET"]
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("no confunde «2 a 3 por ciento» con un tramo", () => {
    const result = parseLog("de 6 a 9 metros toba cristalina pirita 2 a 3 por ciento");
    expect(result.rows).toHaveLength(1);
    expect([result.rows[0]!.fromDepth, result.rows[0]!.toDepth]).toEqual([6, 9]);
  });

  it("lee estructuras con ángulo y dos alteraciones", () => {
    const result = parseLog("de 12 a 15 toba cristalina, silicificación fuerte, argilización débil, falla a 45 grados");
    const row = result.rows[0]!;
    expect(row.alteration1).toMatchObject({ intensity: 4 });
    expect(row.alteration1?.term.code).toBe("Sil");
    expect(row.alteration2?.term.code).toBe("Arg");
    expect(row.alteration2?.intensity).toBe(1);
    expect(row.structures[0]).toMatchObject({ code: "Fa", angle: 45 });
    expect(row.lithology?.code).toBe("ct");
  });

  it("«zona de falla» es litología y no estructura", () => {
    const row = parseLog("de 20 a 22 zona de falla").rows[0]!;
    expect(row.lithology?.code).toBe("flt");
    expect(row.structures).toHaveLength(0);
  });

  it("avisa cuando hay un hueco entre tramos o no se dijo ningún tramo", () => {
    const gap = parseLog("de 0 a 3 relleno de 4 a 6 toba lítica");
    expect(gap.warnings.some((w) => w.includes("no continúa"))).toBe(true);
    const none = parseLog("toba lítica con argilización");
    expect(none.rows).toHaveLength(1);
    expect(none.warnings[0]).toContain("No se entendió ningún tramo");
  });

  it("acepta decimales y números con dígitos", () => {
    const result = parseLog("de 12.5 a 15 metros dacita, de 15 a veinte metros relleno");
    expect(result.rows.map((r) => [r.fromDepth, r.toDepth])).toEqual([[12.5, 15], [15, 20]]);
  });
});

describe("porcentajes", () => {
  it("«por ciento» no se convierte en 100", () => {
    expect(numbersToDigits("pirita al dos por ciento")).toBe("pirita al 2 por ciento");
    expect(numbersToDigits("ciento veinte por ciento")).toBe("120 por ciento");
  });
});

describe("frases mal escuchadas", () => {
  it("corrige «totalítica» y «total cristalina»", () => {
    const { text } = correctWithGlossary("de 3 a 6 metros totalítica, argelización moderada, pirita. de 6 a 9 metros total cristalina, silicificación fuerte");
    expect(text).toContain("toba lítica");
    expect(text).toContain("argilización");
    expect(text).toContain("toba cristalina");
    expect(parseLog(text).rows.map((row) => row.lithology?.code)).toEqual(["lt", "ct"]);
  });
  it("no cambia palabras comunes parecidas", () => {
    const original = "totalmente completo con recuperación total";
    expect(correctWithGlossary(original).text).toBe(original);
  });
});

describe("la «t» perdida y las trazas", () => {
  it("recupera «toba» cuando se pierde la t", () => {
    const { text } = correctWithGlossary("de 3 a 6 metros oba lítica, de 6 a 9 metros doba cristalina");
    expect(text).toContain("toba lítica");
    expect(text).toContain("toba cristalina");
  });
  it("recupera «traza» y la anota como trazas", () => {
    const { text } = correctWithGlossary("de 3 a 6 metros toba lítica, rasa de pirita");
    expect(text).toContain("traza de pirita");
    const row = parseLog(text).rows[0]!;
    expect(row.minerals.map((m) => [m.code, m.pct])).toEqual([["Py", "tr"]]);
    expect(parseLog("de 3 a 6 toba lítica pirita en trazas").rows[0]!.minerals[0]!.pct).toBe("tr");
  });
});
