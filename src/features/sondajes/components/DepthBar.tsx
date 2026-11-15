import { formatMeters } from "@/features/sondajes/components/ui";

// Avance real contra lo estimado. A diferencia de una barra común, no se detiene en 100 %:
// si se perforó más de lo previsto muestra el porcentaje real y cuántos metros de más son.
export function depthProgress(current: number, planned: number | null | undefined) {
  if (!planned || planned <= 0) return { percent: null as number | null, over: 0, left: 0 };
  const diff = current - planned;
  return { percent: (current / planned) * 100, over: diff > 0.05 ? diff : 0, left: diff < -0.05 ? -diff : 0 };
}

export function DepthBar({ current, planned, size = "sm" }: { current: number; planned: number | null | undefined; size?: "sm" | "lg" }) {
  const { percent, over, left } = depthProgress(current, planned);
  // Si se pasó, la barra se escala al total perforado y una marca indica dónde estaba lo estimado.
  const fill = over > 0 ? 100 : Math.min(100, percent ?? 0);
  const marker = over > 0 && planned ? (planned / current) * 100 : null;
  const tone = over > 0 ? "bg-amber-500" : "bg-[var(--color-primary)]";
  const height = size === "lg" ? "h-2.5" : "h-1.5";

  return (
    <div className={size === "sm" ? "min-w-[120px]" : ""}>
      <div className={`flex items-baseline justify-between gap-2 font-mono tabular-nums ${size === "lg" ? "text-sm" : "text-[11px]"}`}>
        <span className="font-semibold">{formatMeters(current)}</span>
        <span className={over > 0 ? "font-bold text-amber-600" : "text-[var(--color-on-surface-variant)]"}>{percent === null ? "—" : `${Math.round(percent)}%`}</span>
      </div>
      <div className={`relative mt-1 overflow-hidden rounded-full bg-[var(--color-surface-container-high)] ${height}`} role="progressbar" aria-valuenow={Math.round(percent ?? 0)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full transition-all ${tone}`} style={{ width: `${fill}%` }} />
        {marker !== null ? <div className="absolute inset-y-0 w-0.5 bg-[var(--color-on-surface)]" style={{ left: `${marker}%` }} title={`Estimado: ${formatMeters(planned)}`} /> : null}
      </div>
      {over > 0 ? (
        <p className={`mt-1 font-semibold text-amber-600 ${size === "lg" ? "text-xs" : "text-[10px]"}`}>+{formatMeters(over)} más de lo estimado</p>
      ) : left > 0 && size === "lg" ? (
        <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">Faltan {formatMeters(left)} para lo estimado</p>
      ) : null}
    </div>
  );
}
