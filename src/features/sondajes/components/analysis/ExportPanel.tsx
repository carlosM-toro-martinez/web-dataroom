import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { strToU8, zipSync } from "fflate";
import { ArrowRight, Download } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";
import type { AnalysisData } from "@/features/sondajes/api/analysisApi";
import { leapfrogFiles, reviewData, round, workedHoles, type ReviewTarget } from "@/features/sondajes/lib/analysis";

function download(files: Record<string, string>, name: string) {
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([file, text]) => [file, strToU8(text)])));
  const url = URL.createObjectURL(new Blob([new Uint8Array(zip)], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const card = "rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] p-4 shadow-sm";

const BACK = { back: "/sondajes/beta?vista=exportar" };

function linkFor(target: ReviewTarget, canEditHole: boolean): string | null {
  if (target.kind === "survey") return null;
  const hole = `/sondajes/pozos/${target.holeId}`;
  if (target.kind === "pozo") return canEditHole ? `/sondajes?edit=${target.holeId}` : hole;
  if (target.kind === "perforacion") return `${hole}?section=drilling`;
  const geology = `${hole}?section=geology&tab=${target.kind === "reportes" ? "reports" : "log"}`;
  return target.kind === "tramo" ? `${geology}&tramo=${target.from}_${target.to}` : geology;
}

export function ExportPanel({ data }: { data: AnalysisData }) {
  const issues = useMemo(() => reviewData(data), [data]);
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const hole = params.get("pozo") ?? "";
  const setHole = (code: string) => setParams(code ? { vista: "exportar", pozo: code } : { vista: "exportar" }, { replace: true });
  const errors = issues.filter((issue) => issue.level === "error").length;
  const shown = issues.filter((issue) => !hole || issue.hole === hole);
  const codes = [...new Set(issues.map((issue) => issue.hole).filter(Boolean))].sort() as string[];

  return (
    <div className="space-y-4">
      <section className={`${card} flex flex-wrap items-center justify-between gap-3`}>
        <div>
          <h2 className="font-headline text-base font-extrabold text-[var(--color-on-surface)]">Archivos para Leapfrog</h2>
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            {workedHoles(data).length} pozos: inicio, orientación, roca, alteración y minerales, en un archivo comprimido.
          </p>
        </div>
        <button
          type="button"
          onClick={() => download(leapfrogFiles(data, new Date()), `leapfrog-sondajes-${new Date().toISOString().slice(0, 10)}.zip`)}
          className="inline-flex items-center gap-2 rounded-xl bg-[var(--color-primary)] px-4 py-2.5 text-sm font-bold text-[var(--color-on-primary)]"
        >
          <Download size={16} />
          Exportar para Leapfrog
        </button>
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-headline text-base font-extrabold text-[var(--color-on-surface)]">
            Revisión antes de exportar: {errors} {errors === 1 ? "error" : "errores"} y {issues.length - errors} avisos
          </h2>
          <select
            value={hole}
            onChange={(event) => setHole(event.target.value)}
            aria-label="Pozo"
            className="rounded-lg border border-[var(--color-border-soft)] bg-[var(--color-surface-container-high)] px-3 py-1.5 text-sm text-[var(--color-on-surface)]"
          >
            <option value="">Todos los pozos</option>
            {codes.map((code) => (
              <option key={code} value={code}>{code}</option>
            ))}
          </select>
        </div>
        <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">La revisión solo avisa: no cambia ningún dato. Toque un aviso para ir al registro y corregirlo. Se puede exportar aunque haya avisos.</p>
        <ul className="mt-3 max-h-[28rem] space-y-1 overflow-y-auto">
          {shown.map((issue, index) => {
            const to = issue.target ? linkFor(issue.target, can("sondajes", "update")) : null;
            const body = (
              <>
                <span className={`w-12 shrink-0 text-xs font-bold uppercase leading-5 ${issue.level === "error" ? "text-rose-600" : "text-amber-600"}`}>{issue.level}</span>
                <span className="flex-1">
                  {issue.hole ? <strong>{issue.hole}: </strong> : null}
                  {issue.text}
                  {issue.target?.kind === "survey" ? <span className="text-[var(--color-on-surface-variant)]"> Todavía no hay pantalla para cargarlas.</span> : null}
                </span>
              </>
            );
            return (
              <li key={index} className="rounded-lg bg-[var(--color-surface-container-high)] text-sm text-[var(--color-on-surface)]">
                {to ? (
                  <Link to={to} state={BACK} className="flex gap-2 rounded-lg px-3 py-1.5 hover:ring-2 hover:ring-[var(--color-primary)]">
                    {body}
                    <span className="flex shrink-0 items-center gap-1 text-xs font-bold text-[var(--color-primary)]">
                      Revisar <ArrowRight size={13} />
                    </span>
                  </Link>
                ) : (
                  <div className="flex gap-2 px-3 py-1.5">{body}</div>
                )}
                {issue.places ? (
                  <details className="px-3 pb-2 pl-[4.25rem]">
                    <summary className="cursor-pointer text-xs font-bold text-[var(--color-primary)]">Ver dónde está cada forma</summary>
                    {[...new Set(issue.places.map((place) => place.code))].map((code) => (
                      <div key={code} className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold">«{code}» ({issue.places!.filter((place) => place.code === code).length}):</span>
                        {issue.places!.filter((place) => place.code === code).slice(0, 30).map((place, position) => (
                          <Link
                            key={position}
                            to={linkFor({ kind: "tramo", holeId: place.holeId, from: place.from, to: place.to }, false)!}
                            state={BACK}
                            className="rounded-md bg-[var(--color-surface-container-low)] px-2 py-0.5 text-xs hover:text-[var(--color-primary)]"
                          >
                            {place.hole.slice(-3)} · {round(place.from)}–{round(place.to)} m
                          </Link>
                        ))}
                        {issue.places!.filter((place) => place.code === code).length > 30 ? <span className="text-xs text-[var(--color-on-surface-variant)]">y más</span> : null}
                      </div>
                    ))}
                  </details>
                ) : null}
              </li>
            );
          })}
          {shown.length === 0 ? <li className="text-sm text-emerald-600">Sin observaciones.</li> : null}
        </ul>
      </section>
    </div>
  );
}
