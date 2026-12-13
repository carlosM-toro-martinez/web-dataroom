import { useMemo, useState } from "react";
import type { AnalysisData, AnalysisInterval } from "@/features/sondajes/api/analysisApi";
import { COPPER_CODES, intervalsByHole, loggedDepth, pctOf, round, workedHoles } from "@/features/sondajes/lib/analysis";
import "./viz.css";

type Group = { key: string; label: string; color: string; test: (code: string) => boolean };

// El color sigue al grupo de roca, siempre el mismo en todos los pozos. El código va escrito encima.
const ROCKS: Group[] = [
  { key: "bx", label: "Brecha cuarzo-turmalina", color: "var(--s1)", test: (code) => /^qt+b/.test(code) },
  { key: "lt", label: "Toba lítica", color: "var(--s2)", test: (code) => code === "lt" },
  { key: "ct", label: "Toba cristalina", color: "var(--s3)", test: (code) => code === "ct" },
  { key: "dc", label: "Dacita", color: "var(--s4)", test: (code) => code === "dc" },
  { key: "ckb", label: "CkB", color: "var(--s5)", test: (code) => code === "ckb" },
  { key: "vnbx", label: "VnBx", color: "var(--s6)", test: (code) => code === "vnbx" },
  { key: "ob", label: "Relleno", color: "var(--s7)", test: (code) => code === "ob" },
  { key: "flt", label: "Falla", color: "var(--s8)", test: (code) => code === "flt" }
];
const rockOf = (code: string | null) => ROCKS.find((group) => group.test((code ?? "").toLowerCase()));

const SERIES = [
  { key: "cu", label: "Cobre visto", codes: COPPER_CODES },
  { key: "py", label: "Pirita, marcasita", codes: ["py", "mar", "mar."] },
  { key: "spc", label: "Hierro (Spc, Hm)", codes: ["spc", "hm"] }
];

const PX = 4; // píxeles por metro
const TOP = 34;
// Escala fija de las barras, igual en todos los pozos; lo que pasa de aquí se dibuja hasta el borde.
const SCALE = 20;
// Un código se escribe solo si su tramo seguido mide al menos esto, para que no se amontonen.
const LABEL_METERS = 3;
const COLUMNS = { axis: 46, rock: 90, alteration: 70, series: 110, gap: 10 };

const describe = (item: AnalysisInterval) => {
  const minerals = (item.minerals ?? []).map((entry) => `${entry.mineral ?? "?"}${entry.pct ? ` ${entry.pct}%` : ""}`).join(", ");
  const alteration = [item.alteration1 && `${item.alteration1} ${item.alteration1Int ?? ""}`, item.alteration2 && `${item.alteration2} ${item.alteration2Int ?? ""}`]
    .filter(Boolean)
    .join(", ");
  return { range: `${round(item.fromDepth)} – ${round(item.toDepth)} m`, rock: item.lithology ?? "Sin roca", alteration, minerals };
};

export function StripLog({ data }: { data: AnalysisData }) {
  const byHole = useMemo(() => intervalsByHole(data), [data]);
  const holes = workedHoles(data).filter((hole) => byHole.has(hole.id));
  const [holeId, setHoleId] = useState("");
  const [hover, setHover] = useState<AnalysisInterval | null>(null);
  const hole = holes.find((item) => item.id === holeId) ?? holes[0];
  if (!hole) return <p className="text-sm text-[var(--color-on-surface-variant)]">Todavía no hay logueo para graficar.</p>;
  const intervals = byHole.get(hole.id) ?? [];
  const depth = Math.max(loggedDepth(intervals), hole.drilledDepth);
  // Tramos seguidos con el mismo valor, para escribir su código una sola vez.
  const runs = (value: (item: AnalysisInterval) => string) =>
    intervals.reduce<Array<{ text: string; from: number; to: number }>>((list, item) => {
      const text = value(item);
      const last = list[list.length - 1];
      if (last && last.text === text && item.fromDepth <= last.to + 0.01) last.to = item.toDepth;
      else list.push({ text, from: item.fromDepth, to: item.toDepth });
      return list;
    }, []).filter((run) => run.text && run.to - run.from >= LABEL_METERS);
  const height = TOP + depth * PX + 6;
  const rockX = COLUMNS.axis;
  const altX = rockX + COLUMNS.rock + COLUMNS.gap;
  const serieX = (index: number) => altX + COLUMNS.alteration + COLUMNS.gap + index * (COLUMNS.series + COLUMNS.gap);
  const width = serieX(SERIES.length);
  const y = (meters: number) => TOP + meters * PX;
  const info = hover && hover.holeId === hole.id ? describe(hover) : null;
  const headers: Array<[string, number]> = [["Roca", rockX], ["Alteración", altX], ...SERIES.map((serie, index): [string, number] => [serie.label, serieX(index)])];

  return (
    <div className="viz-root space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={hole.id}
          onChange={(event) => setHoleId(event.target.value)}
          aria-label="Pozo"
          className="rounded-lg border border-[var(--color-border-soft)] bg-[var(--color-surface-container-high)] px-3 py-1.5 text-sm font-semibold text-[var(--color-on-surface)]"
        >
          {holes.map((item) => (
            <option key={item.id} value={item.id}>{item.code}</option>
          ))}
        </select>
        <span className="text-sm text-[var(--color-on-surface-variant)]">
          Logueado {round(loggedDepth(intervals))} m de {round(hole.drilledDepth)} m perforados
        </span>
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-on-surface)]">
        {[...ROCKS, { key: "otra", label: "Otras rocas", color: "var(--s-other)" }].map((group) => (
          <li key={group.key} className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm" style={{ background: group.color }} />
            {group.label}
          </li>
        ))}
      </ul>

      <div className="min-h-[3.5rem] rounded-xl bg-[var(--color-surface-container-high)] px-3 py-2 text-sm text-[var(--color-on-surface)]" aria-live="polite">
        {info ? (
          <>
            <strong>{info.range} · {info.rock}</strong>
            {info.alteration ? ` · alteración ${info.alteration}` : ""}
            <span className="block">{info.minerals || "Sin minerales anotados"}</span>
          </>
        ) : (
          <span className="text-[var(--color-on-surface-variant)]">Pase el cursor o toque un tramo para ver el detalle.</span>
        )}
      </div>

      <div className="max-h-[70vh] overflow-auto rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] p-2">
        <svg width={width} height={height} role="img" aria-label={`Columna del pozo ${hole.code}: roca, alteración y minerales por profundidad`}>
          {headers.map(([label, x]) => (
            <text key={label} x={x} y={12} fontSize={11} fontWeight={700} fill="var(--color-on-surface)">{label}</text>
          ))}
          {SERIES.map((serie, index) => (
            <text key={serie.key} x={serieX(index)} y={26} fontSize={10} fill="var(--color-on-surface-variant)">0 – {SCALE} % o más, a ojo</text>
          ))}
          {Array.from({ length: Math.floor(depth / 10) + 1 }, (_, index) => index * 10).map((meters) => (
            <g key={meters}>
              <line x1={COLUMNS.axis - 4} x2={width} y1={y(meters)} y2={y(meters)} stroke="var(--grid)" strokeWidth={1} />
              <text x={COLUMNS.axis - 8} y={y(meters) + 3} fontSize={10} textAnchor="end" fill="var(--color-on-surface-variant)">{meters}</text>
            </g>
          ))}
          {intervals.map((item, index) => {
            const top = y(item.fromDepth);
            const size = Math.max(1, (item.toDepth - item.fromDepth) * PX);
            return (
              <g key={index} onMouseEnter={() => setHover(item)} onClick={() => setHover(item)} style={{ cursor: "pointer" }}>
                <rect x={rockX} y={top} width={width - rockX} height={size} fill="transparent" />
                <rect x={rockX} y={top} width={COLUMNS.rock} height={size} fill={rockOf(item.lithology)?.color ?? "var(--s-other)"} />
                {SERIES.map((serie, column) => {
                  const value = pctOf(item, serie.codes);
                  return value > 0 ? (
                    <rect key={serie.key} x={serieX(column)} y={top} width={Math.max(5, (Math.min(value, SCALE) / SCALE) * COLUMNS.series)} height={size} fill="var(--s1)" />
                  ) : null;
                })}
              </g>
            );
          })}
          {/* Los códigos van encima de todos los tramos. */}
          <g pointerEvents="none">
            {runs((item) => item.lithology ?? "").map((run) => (
              <text key={run.from} x={rockX + 4} y={y(run.from) + 10} fontSize={10} fontWeight={700} fill="#0b1020">{run.text}</text>
            ))}
            {runs((item) => [item.alteration1, item.alteration2].filter(Boolean).join("/")).map((run) => (
              <text key={run.from} x={altX} y={y(run.from) + 10} fontSize={10} fill="var(--color-on-surface)">{run.text}</text>
            ))}
          </g>
        </svg>
      </div>
      <p className="text-xs text-[var(--color-on-surface-variant)]">Los porcentajes son estimación visual del logueo, no análisis de laboratorio.</p>
    </div>
  );
}
