import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/features/auth/context/AuthContext";
import { getDrillingAnalysis, getHistoricDrilling } from "@/features/sondajes/api/analysisApi";
import { DrillMap } from "@/features/sondajes/components/analysis/DrillMap";
import { ExportPanel } from "@/features/sondajes/components/analysis/ExportPanel";
import { StripLog } from "@/features/sondajes/components/analysis/StripLog";
import { InternalHeader } from "@/shared/ui/InternalHeader";

const TABS = [
  { key: "columna", label: "Columna por pozo" },
  { key: "mapa", label: "Mapa" },
  { key: "exportar", label: "Revisión y Leapfrog" }
] as const;

export function SondajesBetaPage() {
  const { can } = useAuth();
  // La pestaña va en la dirección para que «Atrás» regrese a la misma.
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((item) => item.key === params.get("vista"))?.key ?? "columna";
  const setTab = (key: string) => setParams({ vista: key }, { replace: true });
  const query = useQuery({ queryKey: ["sondajes", "analysis"], queryFn: getDrillingAnalysis, retry: false });
  // Las perforaciones anteriores solo se piden si el rol puede ver el Data Room.
  const historic = useQuery({ queryKey: ["sondajes", "historic"], queryFn: getHistoricDrilling, enabled: can("dataRoom"), retry: false });

  return (
    <div className="space-y-4">
      <InternalHeader eyebrow="Sondajes · beta" title="Gráficas, mapa y Leapfrog" description="Versión de prueba. Solo muestra y descarga: no cambia ningún dato." />
      <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            onClick={() => setTab(item.key)}
            className={`rounded-xl px-4 py-2 text-sm font-bold ${tab === item.key ? "bg-[var(--color-primary)] text-[var(--color-on-primary)]" : "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)]"}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {query.isLoading ? <p className="text-sm text-[var(--color-on-surface-variant)]">Cargando…</p> : null}
      {query.isError ? <p className="text-sm text-rose-600">No se pudieron cargar los datos. Esta versión de prueba necesita internet.</p> : null}
      {query.data && tab === "columna" ? <StripLog data={query.data} /> : null}
      {query.data && tab === "mapa" ? <DrillMap data={query.data} historic={historic.data ?? null} /> : null}
      {query.data && tab === "exportar" ? <ExportPanel data={query.data} /> : null}
    </div>
  );
}
