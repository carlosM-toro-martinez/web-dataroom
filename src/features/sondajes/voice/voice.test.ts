import { describe, expect, it } from "vitest";
import { correctWithGlossary } from "@/features/sondajes/voice/glossary";
import { parseLog, validateRows } from "@/features/sondajes/voice/parseLog";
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
    const result = parseLog("De cero a tres metros relleno. De tres a seis metros toba lítica, argilización moderada, pirita diseminada 2 por ciento, especularita en vetillas.");
    expect(result.rows).toHaveLength(2);
    expect([result.rows[0]!.fromDepth, result.rows[0]!.toDepth]).toEqual(["0", "3"]);
    expect(result.rows[0]!.lithology).toBe("ob");
    const second = result.rows[1]!;
    expect([second.fromDepth, second.toDepth]).toEqual(["3", "6"]);
    expect(second.lithology).toBe("lt");
    expect([second.alteration1, second.alteration1Int]).toEqual(["Arg", "3"]);
    expect(second.minerals.map((m) => [m.mineral, m.pct, m.style])).toEqual([["Py", "2", "DISS"], ["Spc", "", "VNLET"]]);
    expect(result.warnings).toEqual([]);
  });

  it("no confunde «2 a 3 por ciento» con un tramo", () => {
    const result = parseLog("de 6 a 9 metros toba cristalina pirita 2 a 3 por ciento");
    expect(result.rows).toHaveLength(1);
    expect([result.rows[0]!.fromDepth, result.rows[0]!.toDepth]).toEqual(["6", "9"]);
  });

  it("lee dos alteraciones con intensidad en número y estructuras con ángulo", () => {
    const row = parseLog("de 12 a 15 toba cristalina, silicificación 4, argilización 1, falla a 45 grados").rows[0]!;
    expect([row.alteration1, row.alteration1Int, row.alteration2, row.alteration2Int]).toEqual(["Sil", "4", "Arg", "1"]);
    expect(row.structures[0]).toMatchObject({ type: "Fa", angle: "45" });
    expect(row.lithology).toBe("ct");
  });

  it("entiende la intensidad dicha con palabras", () => {
    const row = parseLog("de 12 a 15 toba cristalina, silicificación fuerte, argilización débil").rows[0]!;
    expect([row.alteration1Int, row.alteration2Int]).toEqual(["4", "1"]);
  });

  it("«zona de falla» es litología y no estructura", () => {
    const row = parseLog("de 20 a 22 zona de falla").rows[0]!;
    expect(row.lithology).toBe("flt");
    expect(row.structures).toHaveLength(0);
  });

  it("anota «<1» para trazas y «menos de 1 por ciento»", () => {
    expect(parseLog("de 3 a 6 toba lítica pirita en trazas").rows[0]!.minerals[0]!.pct).toBe("<1");
    expect(parseLog("de 3 a 6 toba lítica trazas de pirita").rows[0]!.minerals[0]!.pct).toBe("<1");
    expect(parseLog("de 3 a 6 toba lítica pirita menos de uno por ciento").rows[0]!.minerals[0]!.pct).toBe("<1");
  });

  it("acepta hasta cuatro minerales y avisa del quinto", () => {
    const row = parseLog("de 3 a 6 toba lítica especularita 5 diseminada pirita 2 calcopirita 1 limonita 2 baritina 1").rows[0]!;
    expect(row.minerals).toHaveLength(4);
    expect(row.notes.length).toBe(1);
  });

  it("«hasta 15 metros» sigue donde terminó el tramo anterior", () => {
    const result = parseLog("de 0 a 3 relleno. hasta 6 metros toba lítica. hasta 9 metros toba cristalina", null);
    expect(result.rows.map((r) => [r.fromDepth, r.toDepth, r.lithology])).toEqual([["0", "3", "ob"], ["3", "6", "lt"], ["6", "9", "ct"]]);
    const fromStart = parseLog("hasta 6 metros toba lítica", 3);
    expect([fromStart.rows[0]!.fromDepth, fromStart.rows[0]!.toDepth]).toEqual(["3", "6"]);
  });

  it("separa las observaciones del resto", () => {
    const row = parseLog("de 3 a 6 toba lítica silicificación 3 observación roca muy fracturada con óxidos").rows[0]!;
    expect(row.description).toBe("roca muy fracturada con óxidos");
    expect(row.alteration1).toBe("Sil");
    expect(row.minerals).toHaveLength(0);
  });

  it("reconoce el código dicho tal cual", () => {
    expect(parseLog("de 3 a 6 qttbx").rows[0]!.lithology).toBe("QTTBx");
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
    expect(result.rows.map((r) => [r.fromDepth, r.toDepth])).toEqual([["12.5", "15"], ["15", "20"]]);
  });
});

describe("validateRows", () => {
  it("avisa de lo que el logueo no aceptaría", () => {
    const rows = parseLog("de 0 a 3 relleno. de 3 a 6 silicificación 3").rows;
    const problems = validateRows(rows, 2);
    expect(problems.some((p) => p.includes("pisaría"))).toBe(true);
    expect(problems.some((p) => p.includes("falta la litología"))).toBe(true);
    expect(validateRows(parseLog("de 3 a 6 toba lítica").rows, 3)).toEqual([]);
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
    expect(parseLog(text).rows.map((row) => row.lithology)).toEqual(["lt", "ct"]);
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
    expect(row.minerals.map((m) => [m.mineral, m.pct])).toEqual([["Py", "<1"]]);
  });
});
