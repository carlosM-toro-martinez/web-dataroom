import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { ObservationCount } from "@/features/sondajes/lib/observations";

export function ObservationBadges({ count }: { count?: ObservationCount | undefined }) {
  if (!count) return null;
  return (
    <span className="flex flex-wrap gap-1 text-[10px] font-bold">
      {count.pending ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-600">
          <AlertTriangle size={10} />
          {count.pending} pendiente{count.pending === 1 ? "" : "s"}
        </span>
      ) : null}
      {count.justified ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-600">
          <CheckCircle2 size={10} />
          {count.justified} justificada{count.justified === 1 ? "" : "s"}
        </span>
      ) : null}
    </span>
  );
}

// Contador de observaciones de un pozo: pendientes y justificadas en la bitácora. Abre la lista del pozo.
export function ObservationTag({ count, onClick }: { count?: ObservationCount | undefined; onClick: () => void }) {
  if (!count || (!count.pending && !count.justified)) return null;
  return (
    <button type="button" onClick={onClick} title="Ver observaciones del pozo" className="mt-1 block text-left">
      <ObservationBadges count={count} />
    </button>
  );
}
