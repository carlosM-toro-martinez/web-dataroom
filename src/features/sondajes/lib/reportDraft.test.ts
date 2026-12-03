import { describe, expect, it } from "vitest";
import { buildReportDraft, summarizeLog } from "@/features/sondajes/lib/reportDraft";
import type { LogInterval } from "@/features/sondajes/model/geology.schema";

const row = (from: number, to: number, extra: Partial<LogInterval> = {}): LogInterval => ({ fromDepth: from, toDepth: to, lithology: "QTBx", texture: "FRAG", minerals: [], structures: [], ...extra }) as LogInterval;

describe("summarizeLog", () => {
  it("redacta un tramo con litología, textura, alteración y minerales", () => {
    const text = summarizeLog(
      [
        row(268, 270, { alteration1: "Arg", alteration1Int: 3, alteration2: "Sil", alteration2Int: 1, minerals: [{ mineral: "Hm", pct: "5", style: "DISS" }, { mineral: "Spc", pct: "3", style: "VNLET" }] }),
        row(270, 272, { alteration1: "Arg", alteration1Int: 4, minerals: [{ mineral: "Hm", pct: "2", style: "DISS" }] })
      ],
      268,
      272
    );
    expect(text).toContain("268.00–272.00 m.");
    expect(text).toContain("Brecha cuarzo-turmalínica");
    expect(text).toContain("textura fragmental");
    expect(text).toContain("argílica moderada a fuerte");
    expect(text).toContain("Hematita diseminado (hasta 5 %)");
  });

  it("separa en párrafos cuando cambia la litología", () => {
    const text = summarizeLog([row(0, 2, { lithology: "ob", texture: null }), row(2, 5, { lithology: "lt" })], 0, 5);
    expect(text.split("m.").length).toBeGreaterThanOrEqual(3);
    expect(text).toContain("0.00–2.00 m. Relleno (overburden)");
    expect(text).toContain("2.00–5.00 m. Toba lítica");
  });

  it("deja fuera lo que no está en el intervalo", () => {
    expect(summarizeLog([row(0, 3)], 10, 12)).toBe("");
  });
});

describe("buildReportDraft", () => {
  const shifts = [
    { date: "2026-11-09", fromDepth: 280, toDepth: 290, rigName: "Henwang_1", diameter: "HQ", casing: "10.5 m. PQ", observations: "Mensura a los 250 m. Azimut 33.6" },
    { date: "2026-11-10", fromDepth: 290, toDepth: 301.5, rigName: "Henwang_1", diameter: "HQ", observations: "Fin de pozo" }
  ];
  it("toma profundidades, equipo, diámetro y observaciones de los partes", () => {
    const draft = buildReportDraft({ date: "2026-11-10", previousTo: 268.5, previousDate: "2026-11-08", holeStatus: "COMPLETED", shifts, log: [row(268.5, 301.5, { lithology: "lt" })], startedAt: "2026-10-27" });
    expect([draft.fromDepth, draft.toDepth]).toEqual([268.5, 301.5]);
    expect([draft.rigName, draft.diameter, draft.casing]).toEqual(["Henwang_1", "HQ", "10.5 m. PQ"]);
    expect(draft.endStatus).toBe("Finalizado");
    expect(draft.operationalNotes).toContain("09/11/2026: Mensura a los 250 m. Azimut 33.6");
    expect(draft.operationalNotes).toContain("10/11/2026: Fin de pozo");
    expect(draft.geologySummary).toContain("268.50–301.50 m. Toba lítica");
  });
  it("sin partes ni logueo no inventa nada", () => {
    const draft = buildReportDraft({ date: "2026-11-10", previousTo: null, previousDate: null, holeStatus: "PLANNED", shifts: [], log: [], startedAt: null });
    expect([draft.fromDepth, draft.toDepth, draft.geologySummary, draft.operationalNotes, draft.rigName]).toEqual([null, null, "", "", null]);
  });
});
