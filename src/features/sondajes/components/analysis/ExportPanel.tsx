import { useMemo, useState } from "react";
import { strToU8, zipSync } from "fflate";
import { Download } from "lucide-react";
import type { AnalysisData } from "@/features/sondajes/api/analysisApi";
import { leapfrogFiles, reviewData, workedHoles } from "@/features/sondajes/lib/analysis";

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

export function ExportPanel({ data }: { data: AnalysisData }) {
  const issues = useMemo(() => reviewData(data), [data]);
  const [hole, setHole] = useState("");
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
        <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">La revisión solo avisa: no cambia ningún dato. Se puede exportar aunque haya avisos.</p>
        <ul className="mt-3 max-h-[28rem] space-y-1 overflow-y-auto">
          {shown.map((issue, index) => (
            <li key={index} className="flex gap-2 rounded-lg bg-[var(--color-surface-container-high)] px-3 py-1.5 text-sm text-[var(--color-on-surface)]">
              <span className={`w-12 shrink-0 text-xs font-bold uppercase leading-5 ${issue.level === "error" ? "text-rose-600" : "text-amber-600"}`}>{issue.level}</span>
              <span>
                {issue.hole ? <strong>{issue.hole}: </strong> : null}
                {issue.text}
              </span>
            </li>
          ))}
          {shown.length === 0 ? <li className="text-sm text-emerald-600">Sin observaciones.</li> : null}
        </ul>
      </section>
    </div>
  );
}
