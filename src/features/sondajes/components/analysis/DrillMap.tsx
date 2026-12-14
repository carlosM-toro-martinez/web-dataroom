import { useState } from "react";
import { Link } from "react-router-dom";
import type { AnalysisData, HistoricHole } from "@/features/sondajes/api/analysisApi";
import { COPPER_CODES, intervalsByHole, loggedDepth, pctOf, round, workedHoles } from "@/features/sondajes/lib/analysis";
import "./viz.css";

const METALS = [
  { key: "auMeters", label: "Oro", max: "auMax", cut: "0,5 g/t o más", unit: "g/t" },
  { key: "cuMeters", label: "Cobre", max: "cuMax", cut: "0,5 % o más", unit: "%" },
  { key: "agMeters", label: "Plata", max: "agMax", cut: "50 g/t o más", unit: "g/t" }
] as const;

const COMPASS = ["norte", "noreste", "este", "sureste", "sur", "suroeste", "oeste", "noroeste"];
const WIDTH = 720;
const PAD = 56;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

// Tramos seguidos se juntan en uno solo para dibujarlos.
function runs(intervals: Array<{ fromDepth: number; toDepth: number }>) {
  const merged: Array<[number, number]> = [];
  for (const item of intervals) {
    const last = merged[merged.length - 1];
    if (last && item.fromDepth <= last[1] + 0.01) last[1] = Math.max(last[1], item.toDepth);
    else merged.push([item.fromDepth, item.toDepth]);
  }
  return merged;
}

// Zonas: pozos cuyas bocas están a menos de 300 m entre sí.
function zones<T extends { east: number; north: number }>(holes: T[]) {
  let groups: T[][] = [];
  for (const hole of holes) {
    const near = groups.filter((group) => group.some((other) => Math.hypot(other.east - hole.east, other.north - hole.north) < 300));
    groups = [...groups.filter((group) => !near.includes(group)), [...near.flat(), hole]];
  }
  return groups.sort((a, b) => b.length - a.length);
}

// Plano visto desde arriba (coordenadas UTM). Cada pozo actual: punto donde está la máquina y la
// línea hacia donde entra bajo tierra, con los tramos donde el logueo anotó cobre.
export function DrillMap({ data, historic }: { data: AnalysisData; historic: HistoricHole[] | null }) {
  const [metalKey, setMetalKey] = useState<(typeof METALS)[number]["key"]>("auMeters");
  const [showOld, setShowOld] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [zone, setZone] = useState(-1);
  const metal = METALS.find((item) => item.key === metalKey)!;
  const logged = intervalsByHole(data);

  const all = workedHoles(data).flatMap((hole) => {
    if (hole.east === null || hole.north === null) return [];
    const flat = Math.cos(radians(hole.dip ?? 90));
    const east = hole.east;
    const north = hole.north;
    const azimuth = radians(hole.azimuth ?? 0);
    // Posición (vista desde arriba) a cierta profundidad del pozo.
    const at = (depth: number) => [east + depth * flat * Math.sin(azimuth), north + depth * flat * Math.cos(azimuth)] as const;
    const intervals = logged.get(hole.id) ?? [];
    const copper = intervals.filter((item) => pctOf(item, COPPER_CODES) > 0);
    return [
      {
        ...hole,
        east,
        north,
        start: at(0),
        end: at(Math.max(hole.drilledDepth, loggedDepth(intervals))),
        copperRuns: runs(copper).map(([from, to]) => [at(from), at(to)] as const),
        copper: copper.reduce((sum, item) => sum + item.toDepth - item.fromDepth, 0),
        logged: loggedDepth(intervals),
        towards: hole.azimuth === null ? "sin dato" : COMPASS[Math.round(hole.azimuth / 45) % 8]
      }
    ];
  });
  const groups = zones(all);
  const current = groups[zone] ?? all;
  const located = showOld ? (historic ?? []).filter((hole) => hole.east > 0 && hole.north > 0) : [];
  const missing = showOld ? (historic?.length ?? 0) - located.length : 0;
  // Con una zona elegida, solo las anteriores que quedan cerca.
  const old = groups[zone] ? located.filter((hole) => current.some((near) => Math.hypot(near.east - hole.east, near.north - hole.north) < 300)) : located;

  const points: ReadonlyArray<readonly [number, number]> = [
    ...current.flatMap((hole) => [hole.start, hole.end]),
    ...old.map((hole) => [hole.east, hole.north] as const)
  ];
  if (points.length === 0) return <p className="text-sm text-[var(--color-on-surface-variant)]">No hay pozos con coordenadas.</p>;

  const easts = points.map((point) => point[0]);
  const norths = points.map((point) => point[1]);
  const spanEast = Math.max(Math.max(...easts) - Math.min(...easts), 100);
  const spanNorth = Math.max(Math.max(...norths) - Math.min(...norths), 100);
  const unit = Math.min((WIDTH - PAD * 2) / spanEast, (WIDTH - PAD * 2) / spanNorth);
  const height = Math.max(360, spanNorth * unit + PAD * 2);
  const centerEast = (Math.max(...easts) + Math.min(...easts)) / 2;
  const centerNorth = (Math.max(...norths) + Math.min(...norths)) / 2;
  const place = (east: number, north: number) => ({ x: WIDTH / 2 + (east - centerEast) * unit, y: height / 2 - (north - centerNorth) * unit });
  // Cuadrícula de distancias redondas.
  const step = [500, 200, 100, 50].find((meters) => meters * unit <= WIDTH / 4) ?? 50;
  const lines = (from: number, to: number) => Array.from({ length: Math.max(0, Math.floor(to / step) - Math.ceil(from / step) + 1) }, (_, i) => (Math.ceil(from / step) + i) * step);
  const west = centerEast - WIDTH / 2 / unit;
  const south = centerNorth - height / 2 / unit;
  const top = Math.max(1, ...old.map((hole) => hole[metalKey]));

  // Las etiquetas buscan un lado libre para no encimarse.
  const taken: Array<{ x: number; y: number }> = current.map((hole) => place(hole.east, hole.north));
  const labels = new Map(
    current.map((hole) => {
      const at = place(hole.east, hole.north);
      const options = [[22, -10], [-22, -10], [22, 12], [-22, 12], [0, -20], [0, 22], [44, 0], [-44, 0]].map(([dx, dy]) => ({ x: at.x + dx, y: at.y + dy }));
      const free = options.find((option) => taken.every((other) => Math.abs(other.x - option.x) > 28 || Math.abs(other.y - option.y) > 15)) ?? options[0];
      taken.push(free);
      return [hole.id, free];
    })
  );

  const button = (active: boolean) =>
    `rounded-lg px-3 py-1.5 text-sm font-semibold ${active ? "bg-[var(--color-primary)] text-[var(--color-on-primary)]" : "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)]"}`;
  const toggle = (id: string) => setSelected((value) => (value === id ? null : id));
  const focus = current.find((hole) => hole.id === selected) ?? null;
  const muted = "text-[var(--color-on-surface-variant)]";

  return (
    <div className="viz-root space-y-3">
      <div className="rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] p-4 text-sm text-[var(--color-on-surface)]">
        <p className="font-bold">Es el terreno visto desde arriba, como desde un dron.</p>
        <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1.5">
          <li className="flex items-center gap-2">
            <svg width="14" height="14" aria-hidden><circle cx="7" cy="7" r="5" fill="var(--s1)" /></svg>
            Donde está la máquina
          </li>
          <li className="flex items-center gap-2">
            <svg width="34" height="14" aria-hidden><path d="M2 7H26" stroke="var(--s-other)" strokeWidth="3" /><path d="M24 2l8 5-8 5z" fill="var(--s-other)" /></svg>
            Hacia dónde va el pozo bajo tierra
          </li>
          <li className="flex items-center gap-2">
            <svg width="34" height="14" aria-hidden><path d="M2 7H32" stroke="var(--s2)" strokeWidth="7" strokeLinecap="round" /></svg>
            Parte donde se vio cobre
          </li>
        </ul>
        {groups.length > 1 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span>Acercar:</span>
            <button type="button" className={button(!groups[zone])} onClick={() => setZone(-1)}>Todos</button>
            {groups.map((group, index) => (
              <button key={group[0].id} type="button" className={button(zone === index)} onClick={() => { setZone(index); setSelected(null); }}>
                Zona {group.map((hole) => hole.code.slice(-3)).sort().filter((_, i, codes) => i === 0 || i === codes.length - 1).join(" a ")}
              </button>
            ))}
          </div>
        ) : null}
        {historic ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={showOld} onChange={(event) => setShowOld(event.target.checked)} />
              Comparar con las perforaciones anteriores
            </label>
            {showOld
              ? METALS.map((item) => (
                  <button key={item.key} type="button" className={button(item.key === metalKey)} onClick={() => setMetalKey(item.key)}>{item.label}</button>
                ))
              : null}
          </div>
        ) : null}
        {showOld ? (
          <p className={`mt-2 text-xs ${muted}`}>
            Los círculos celestes son perforaciones anteriores con análisis de laboratorio. Cuanto más grande, más metros tuvo con {metal.label.toLowerCase()} de {metal.cut}. Los puntos grises no tuvieron.
            {missing > 0 ? ` ${missing} no tienen coordenadas y no aparecen.` : ""}
          </p>
        ) : null}
      </div>

      <div className="rounded-xl bg-[var(--color-surface-container-high)] px-3 py-2 text-sm text-[var(--color-on-surface)]" aria-live="polite">
        {focus ? (
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>{focus.code}</strong>: {round(focus.drilledDepth)} m perforados, va hacia el {focus.towards}; se vio cobre en {round(focus.copper)} m de {round(focus.logged)} m logueados.
            </span>
            <Link to={`/sondajes/pozos/${focus.id}?section=geology&tab=log`} state={{ back: "/sondajes/beta?vista=mapa" }} className="font-bold text-[var(--color-primary)]">
              Ver su logueo →
            </Link>
          </span>
        ) : (
          info ?? <span className={muted}>Toque un pozo en el dibujo o en la lista.</span>
        )}
      </div>

      <div className="rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] p-2">
        <svg viewBox={`0 0 ${WIDTH} ${height}`} className="mx-auto w-full max-w-3xl" role="img" aria-label="Plano de perforaciones visto desde arriba">
          {lines(west, west + WIDTH / unit).map((east) => (
            <line key={`e${east}`} x1={place(east, centerNorth).x} x2={place(east, centerNorth).x} y1={0} y2={height} stroke="var(--grid)" strokeWidth={0.6} />
          ))}
          {lines(south, south + height / unit).map((north) => (
            <line key={`n${north}`} x1={0} x2={WIDTH} y1={place(centerEast, north).y} y2={place(centerEast, north).y} stroke="var(--grid)" strokeWidth={0.6} />
          ))}
          {old.map((hole) => {
            const at = place(hole.east, hole.north);
            const value = hole[metalKey];
            const best = hole[metal.max];
            const text = `${hole.code} (anterior): ${round(value)} m con ${metal.label.toLowerCase()} de ${metal.cut}, de ${round(hole.assayed)} m analizados${best !== null ? ` · máximo ${round(best)} ${metal.unit}` : ""}`;
            const show = () => {
              setSelected(null);
              setInfo(text);
            };
            return (
              <circle key={hole.id} cx={at.x} cy={at.y} r={value > 0 ? 4 + 10 * Math.sqrt(value / top) : 3} fill={value > 0 ? "var(--s1)" : "var(--s-other)"} fillOpacity={0.35} onMouseEnter={() => setInfo(text)} onClick={show}>
                <title>{text}</title>
              </circle>
            );
          })}
          {(["lineas", "marcas"] as const).map((layer) =>
            current.map((hole) => {
              const from = place(...hole.start);
              const to = place(...hole.end);
              const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
              const label = labels.get(hole.id)!;
              const faded = selected !== null && selected !== hole.id;
              return (
                <g key={`${layer}-${hole.id}`} opacity={faded ? 0.2 : 1} onClick={() => toggle(hole.id)} style={{ cursor: "pointer" }}>
                  <title>{`${hole.code}: ${round(hole.drilledDepth)} m perforados, ${round(hole.copper)} m donde se vio cobre`}</title>
                  {layer === "lineas" ? (
                    <>
                      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="transparent" strokeWidth={16} />
                      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} stroke="var(--s-other)" strokeWidth={3} />
                      {hole.copperRuns.map(([a, b], index) => (
                        <line key={index} x1={place(...a).x} y1={place(...a).y} x2={place(...b).x} y2={place(...b).y} stroke="var(--s2)" strokeWidth={6} />
                      ))}
                    </>
                  ) : (
                    <>
                      {Math.hypot(to.x - from.x, to.y - from.y) > 12 ? <path d="M-9 -6L3 0L-9 6z" fill="var(--s-other)" transform={`translate(${to.x} ${to.y}) rotate(${angle})`} /> : null}
                      <circle cx={from.x} cy={from.y} r={6} fill="var(--s1)" stroke="var(--color-surface-container-low)" strokeWidth={2} />
                      <rect x={label.x - 13} y={label.y - 8} width={26} height={16} rx={4} fill="var(--color-surface-container-high)" />
                      <text x={label.x} y={label.y + 4} fontSize={11} fontWeight={700} textAnchor="middle" fill="var(--color-on-surface)">{hole.code.slice(-3)}</text>
                    </>
                  )}
                </g>
              );
            })
          )}
          <g>
            <line x1={16} x2={16 + step * unit} y1={height - 14} y2={height - 14} stroke="var(--color-on-surface)" strokeWidth={3} />
            <text x={16} y={height - 22} fontSize={11} fill="var(--color-on-surface)">{step} m (cada cuadro)</text>
            <text x={WIDTH - 16} y={22} fontSize={13} fontWeight={700} textAnchor="end" fill="var(--color-on-surface)">↑ Norte</text>
          </g>
        </svg>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)]">
        <table className="w-full text-left text-sm text-[var(--color-on-surface)]">
          <thead className={`text-xs uppercase ${muted}`}>
            <tr>
              <th className="px-3 py-2">Pozo</th>
              <th className="px-3 py-2">Va hacia</th>
              <th className="px-3 py-2 text-right">Perforado</th>
              <th className="px-3 py-2 text-right">Logueado</th>
              <th className="px-3 py-2 text-right">Con cobre</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {current.map((hole) => (
              <tr key={hole.id} onClick={() => toggle(hole.id)} className={`cursor-pointer border-t border-[var(--color-border-soft)] ${selected === hole.id ? "bg-[var(--color-surface-container-high)]" : ""}`}>
                <td className="px-3 py-1.5">
                  <button type="button" className="font-bold">{hole.code}</button>
                </td>
                <td className="px-3 py-1.5">{hole.towards}</td>
                <td className="px-3 py-1.5 text-right">{round(hole.drilledDepth)} m</td>
                <td className="px-3 py-1.5 text-right">{round(hole.logged)} m</td>
                <td className="px-3 py-1.5 text-right">{round(hole.copper)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
