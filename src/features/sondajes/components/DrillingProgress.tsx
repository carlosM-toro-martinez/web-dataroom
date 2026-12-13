import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { getDrillingProgress } from "@/features/sondajes/api/activityApi";
import { useRealtime } from "@/shared/lib/realtime";

const meters = (value: number) => `${(Math.round(value * 10) / 10).toLocaleString("es-BO")} m`;

// Dos conteos en tiempo real: lo perforado y hasta dónde va el logueo, en total y por pozo.
export function DrillingProgress() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["sondajes", "progress"], queryFn: getDrillingProgress, retry: false });
  useRealtime("sondajes", () => {
    for (const key of ["progress", "holes", "campaigns", "summary"]) void queryClient.invalidateQueries({ queryKey: ["sondajes", key] });
  });

  const holes = query.data;
  // Sin conexión no se muestra: el conteo se calcula en el servidor.
  if (!holes || holes.length === 0) return null;

  const drilled = holes.reduce((sum, hole) => sum + hole.drilled, 0);
  const logged = holes.reduce((sum, hole) => sum + hole.logged, 0);
  // Los pozos en movimiento: en perforación o con el logueo todavía por detrás de lo perforado.
  const active = holes
    .filter((hole) => hole.status === "DRILLING" || hole.drilled - hole.logged >= 1)
    .sort((a, b) => Number(b.status === "DRILLING") - Number(a.status === "DRILLING") || a.code.localeCompare(b.code));
  const totals = [
    { label: "Metros perforados", value: meters(drilled), tone: "text-[var(--color-primary)]" },
    { label: "Metros logueados", value: meters(logged), tone: "text-emerald-600" }
  ];

  return (
    <section className="rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] p-4 shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="flex items-center gap-2 font-headline text-base font-extrabold text-[var(--color-on-surface)]">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" aria-hidden />
          Avance en tiempo real
        </h2>
        <dl className="flex flex-wrap gap-6">
          {totals.map((total) => (
            <div key={total.label}>
              <dt className="text-[10px] font-bold uppercase tracking-widest text-[var(--color-on-surface-variant)]">{total.label}</dt>
              <dd className={`text-2xl font-extrabold tabular-nums ${total.tone}`}>{total.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {active.length ? (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {active.map((hole) => (
            <li key={hole.holeId}>
              <Link to={`/sondajes/pozos/${hole.holeId}`} className="block rounded-xl bg-[var(--color-surface-container-high)] px-3 py-2 transition hover:opacity-80">
                <span className="flex items-baseline justify-between gap-2">
                  <strong className="text-sm text-[var(--color-on-surface)]">{hole.code}</strong>
                  <span className="text-[11px] text-[var(--color-on-surface-variant)]">{hole.status === "DRILLING" ? "En perforación" : ""}</span>
                </span>
                <span className="mt-1 flex justify-between text-xs tabular-nums text-[var(--color-on-surface)]">
                  <span>Perforado {meters(hole.drilled)}</span>
                  <span>Logueo {meters(hole.logged)}</span>
                </span>
                <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[var(--color-border-soft)]" aria-hidden>
                  <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${hole.drilled ? Math.min(100, (hole.logged / hole.drilled) * 100) : 0}%` }} />
                </span>
                <span className="mt-1 block text-[11px] text-[var(--color-on-surface-variant)]">
                  Reporte geológico: {meters(hole.geologyDepth)}
                  {hole.lastLoggedAt ? ` · logueo del ${new Date(hole.lastLoggedAt).toLocaleDateString("es-BO", { day: "2-digit", month: "2-digit" })}` : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
