import { useState } from "react";
import type { AnalysisData, HistoricHole } from "@/features/sondajes/api/analysisApi";
import { COPPER_CODES, intervalsByHole, pctOf, round, workedHoles } from "@/features/sondajes/lib/analysis";
import "./viz.css";

const METALS = [
  { key: "auMeters", label: "Oro", max: "auMax", cut: "0,5 g/t o más", unit: "g/t" },
  { key: "cuMeters", label: "Cobre", max: "cuMax", cut: "0,5 % o más", unit: "%" },
  { key: "agMeters", label: "Plata", max: "agMax", cut: "50 g/t o más", unit: "g/t" }
] as const;

const SIZE = 720;
const PAD = 40;

// Plano visto desde arriba (coordenadas UTM). Círculos: perforaciones anteriores con laboratorio.
// Rombos y su línea: pozos actuales, desde la boca hacia donde apuntan.
export function DrillMap({ data, historic }: { data: AnalysisData; historic: HistoricHole[] | null }) {
  const [metalKey, setMetalKey] = useState<(typeof METALS)[number]["key"]>("auMeters");
  const [showOld, setShowOld] = useState(true);
  const [info, setInfo] = useState<string | null>(null);
  const metal = METALS.find((item) => item.key === metalKey)!;
  const logged = intervalsByHole(data);

  const current = workedHoles(data).flatMap((hole) => {
    if (hole.east === null || hole.north === null) return [];
    const length = hole.drilledDepth * Math.cos(((hole.dip ?? 90) * Math.PI) / 180);
    const azimuth = ((hole.azimuth ?? 0) * Math.PI) / 180;
    const copper = (logged.get(hole.id) ?? []).reduce((sum, item) => (pctOf(item, COPPER_CODES) > 0 ? sum + item.toDepth - item.fromDepth : sum), 0);
    return [{ ...hole, east: hole.east, north: hole.north, endEast: hole.east + length * Math.sin(azimuth), endNorth: hole.north + length * Math.cos(azimuth), copper }];
  });
  const old = (historic ?? []).filter((hole) => hole.east > 0 && hole.north > 0);
  const missing = (historic?.length ?? 0) - old.length;

  const points = [
    ...current.flatMap((hole) => [[hole.east, hole.north], [hole.endEast, hole.endNorth]]),
    ...(showOld ? old.map((hole) => [hole.east, hole.north]) : [])
  ];
  if (points.length === 0) return <p className="text-sm text-[var(--color-on-surface-variant)]">No hay pozos con coordenadas.</p>;
  const easts = points.map((point) => point[0]);
  const norths = points.map((point) => point[1]);
  const span = Math.max(Math.max(...easts) - Math.min(...easts), Math.max(...norths) - Math.min(...norths), 100);
  const centerEast = (Math.max(...easts) + Math.min(...easts)) / 2;
  const centerNorth = (Math.max(...norths) + Math.min(...norths)) / 2;
  const unit = (SIZE - PAD * 2) / span;
  const place = (east: number, north: number) => ({ x: SIZE / 2 + (east - centerEast) * unit, y: SIZE / 2 - (north - centerNorth) * unit });
  const bar = [500, 200, 100, 50].find((meters) => meters * unit <= SIZE / 4) ?? 50;
  const top = Math.max(1, ...old.map((hole) => hole[metalKey]));
  const button = (active: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm font-semibold ${active ? "bg-[var(--color-primary)] text-[var(--color-on-primary)]" : "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)]"}`;

  return (
    <div className="viz-root space-y-3">
      {historic ? (
        <div className="flex flex-wrap items-center gap-2">
          {METALS.map((item) => (
            <button key={item.key} type="button" className={button(item.key === metalKey)} onClick={() => setMetalKey(item.key)}>{item.label}</button>
          ))}
          <label className="ml-2 flex items-center gap-2 text-sm text-[var(--color-on-surface)]">
            <input type="checkbox" checked={showOld} onChange={(event) => setShowOld(event.target.checked)} />
            Ver perforaciones anteriores
          </label>
        </div>
      ) : null}
      <p className="text-xs text-[var(--color-on-surface-variant)]">
        {historic && showOld ? `Círculos más grandes: más metros con ${metal.label.toLowerCase()} de ${metal.cut} (laboratorio). ` : ""}
        Rombos naranjas: pozos actuales, con los metros donde se vio cobre (a ojo).
        {historic && showOld && missing > 0 ? ` ${missing} perforaciones anteriores no tienen coordenadas y no aparecen.` : ""}
      </p>
      <div className="min-h-[2.5rem] rounded-xl bg-[var(--color-surface-container-high)] px-3 py-2 text-sm text-[var(--color-on-surface)]" aria-live="polite">
        {info ?? <span className="text-[var(--color-on-surface-variant)]">Pase el cursor o toque un punto.</span>}
      </div>
      <div className="rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] p-2">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="mx-auto w-full max-w-3xl" role="img" aria-label="Plano de perforaciones visto desde arriba">
          {showOld
            ? old.map((hole) => {
                const at = place(hole.east, hole.north);
                const value = hole[metalKey];
                const best = hole[metal.max];
                const text = `${hole.code} (anterior): ${round(value)} m con ${metal.label.toLowerCase()} de ${metal.cut}, de ${round(hole.assayed)} m analizados${best !== null ? ` · máximo ${round(best)} ${metal.unit}` : ""}`;
                return (
                  <circle
                    key={hole.id}
                    cx={at.x}
                    cy={at.y}
                    r={value > 0 ? 4 + 12 * Math.sqrt(value / top) : 3}
                    fill={value > 0 ? "var(--s1)" : "var(--s-other)"}
                    fillOpacity={value > 0 ? 0.65 : 0.5}
                    stroke="var(--color-surface-container-low)"
                    strokeWidth={1.5}
                    onMouseEnter={() => setInfo(text)}
                    onClick={() => setInfo(text)}
                  >
                    <title>{text}</title>
                  </circle>
                );
              })
            : null}
          {current.map((hole) => {
            const from = place(hole.east, hole.north);
            const to = place(hole.endEast, hole.endNorth);
            const text = `${hole.code} (actual): ${round(hole.drilledDepth)} m perforados, ${round(hole.copper)} m donde se vio cobre`;
            return (
              <g key={hole.id} onMouseEnter={() => setInfo(text)} onClick={() => setInfo(text)} style={{ cursor: "pointer" }}>
                <title>{text}</title>
                <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--s2)" strokeWidth={2} />
                <rect x={from.x - 5} y={from.y - 5} width={10} height={10} transform={`rotate(45 ${from.x} ${from.y})`} fill="var(--s2)" stroke="var(--color-surface-container-low)" strokeWidth={1.5} />
                <text x={from.x + 8} y={from.y - 6} fontSize={11} fontWeight={700} fill="var(--color-on-surface)">{hole.code.slice(-3)}</text>
              </g>
            );
          })}
          <g>
            <line x1={PAD} x2={PAD + bar * unit} y1={SIZE - 14} y2={SIZE - 14} stroke="var(--color-on-surface)" strokeWidth={2} />
            <text x={PAD} y={SIZE - 20} fontSize={11} fill="var(--color-on-surface)">{bar} m</text>
            <text x={SIZE - PAD} y={24} fontSize={13} fontWeight={700} textAnchor="end" fill="var(--color-on-surface)">↑ Norte</text>
          </g>
        </svg>
      </div>
    </div>
  );
}
