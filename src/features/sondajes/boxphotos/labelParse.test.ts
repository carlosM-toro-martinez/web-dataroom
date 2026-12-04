import { describe, expect, it } from "vitest";
import { readLabel, reconcile } from "@/features/sondajes/boxphotos/labelParse";

const HOLES = ["26DLP070", "26DLP071", "26DLP080", "26DLP086", "26DLP087"];

describe("readLabel", () => {
  it("encuentra la fecha aunque la ventana traiga también el nombre del proyecto", () => {
    const text = (date: string) => readLabel(["POZO: 26DLP070", "CORE BOX: 01-02", "DE ML: 0.00", "A ML: 11.65", "11.65"], date, HOLES).date;
    expect(text("DDH-2026-LIPEÑA | Fecha:05-11-26")).toBe("2026-11-05");
    expect(text("DDH-2 026-LIPEÑA Fecha: 05 11 26")).toBe("2026-11-05");
    expect(text("DDH-2026-LIPEÑA")).toBe(null);
  });

  it("lee una etiqueta de dos cajas con lo que mira cada ventana", () => {
    const r = readLabel(["POZO: 26DLP070CORE B-26", "26DLP 070CORE BOX:29-30", "CORE BOX:29-30DE ML:108.8", "29-30DE ML:108.85A ML:116", "108.85AML16.58Empresa MineraMARTES.R."], "Fecha: 06-11-26", HOLES);
    expect(r.hole).toBe("26DLP070");
    expect([r.boxFrom, r.boxTo]).toEqual([29, 30]);
    expect(r.fromDepth).toBe(108.85);
    expect(r.toDepth).toBe(116.58); // «16.58» se corrige: faltaba el 1
    expect(r.date).toBe("2026-11-06");
    expect(r.issues.some((issue) => issue.includes("corrigió"))).toBe(true);
  });

  it("entiende las confusiones de la escritura a mano (0/O, D/0, ceros a la izquierda)", () => {
    const r = readLabel(["POTO:260LPO87CORE B", "260LPO87CORE BOX: 16-17", "7 CORE BOX: 16-17 DE ML: 57.1", "6-17DE ML: 57.12AML: 64", "57:12AML: 64.60Empresa MiperaMARTES.R.I"], "Forha 26-11-26", HOLES);
    expect(r.hole).toBe("26DLP087");
    expect([r.boxFrom, r.boxTo, r.fromDepth, r.toDepth]).toEqual([16, 17, 57.12, 64.6]);
    expect(r.confidence).toBe("alta");
    const zero = readLabel(["POZO260LPO86PENACORE1-26", "260LP086CORE BOX:03-04", "6CORE BOX:03-04DE ML:07:56", "03-04DE ML: 07.56AML:15.0", "07:56AML 15.05Emprea MjperaMARTES."], "Fetha 30-11-26", HOLES);
    expect([zero.boxFrom, zero.boxTo, zero.fromDepth, zero.toDepth]).toEqual([3, 4, 7.56, 15.05]);
  });

  it("una caja suelta y metros aproximados («~35»)", () => {
    const r = readLabel(["PENAPOZO26DLPO722CORE B0-26", "26DLP072CORE BOX:07-0", "CORE BOX:07-08DE ML2805", "07-08DE ML2803AML", "28.03AML:35Empressa MineraMARTES.R."], "Fecha: 17-10-26", [...HOLES, "26DLP072"]);
    expect(r.hole).toBe("26DLP072");
    expect([r.boxFrom, r.boxTo, r.fromDepth, r.toDepth]).toEqual([7, 8, 28.03, 35]);
  });

  it("marca confianza baja cuando los metros o la caja no cuadran", () => {
    const r = readLabel(["POZO: 26DLP071", "CORE BOX:33-34", "CORE BOX:33-34DE ML:12.4", "DE ML: 12.44AML 13.31"], "", HOLES);
    expect(r.confidence).toBe("baja");
    expect(r.issues.some((issue) => issue.includes("no cuadra"))).toBe(true);
  });
});

describe("reconcile", () => {
  const item = (id: string, hole: string | null, a: number, b: number | null, from: number | null, to: number | null) => ({
    id,
    reading: { hole, boxFrom: a, boxTo: b, fromDepth: from, toDepth: to, toDepthApprox: false, date: "2026-11-06", issues: [] as string[], confidence: "alta" as const }
  });

  it("rellena el pozo que no se leyó con el del resto del lote", () => {
    const items = [item("a", "26DLP070", 1, 2, 0, 7.4), item("b", "26DLP070", 3, 4, 7.4, 14.8), item("c", null, 5, 6, 14.8, 22.2)];
    const notes = reconcile(items);
    expect(items[2]!.reading.hole).toBe("26DLP070");
    expect(notes.get("c")?.[0]).toContain("se asumió");
  });

  it("corrige los metros inválidos con los de la caja vecina y avisa", () => {
    const items = [item("a", "26DLP070", 1, 2, 0, 7.4), item("b", "26DLP070", 3, 4, 70.4, 14.8)];
    const notes = reconcile(items);
    expect(items[1]!.reading.fromDepth).toBe(7.4);
    expect(notes.get("b")?.[0]).toContain("no tenían sentido");
  });

  it("avisa cuando falta una caja entre dos fotos", () => {
    const notes = reconcile([item("a", "26DLP070", 1, 2, 0, 7.4), item("b", "26DLP070", 5, 6, 14.8, 22.2)]);
    expect(notes.get("b")?.some((n) => n.includes("no sigue"))).toBe(true);
  });
});
