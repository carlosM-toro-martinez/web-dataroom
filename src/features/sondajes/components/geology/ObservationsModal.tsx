import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, ClipboardCheck, Download, FileSpreadsheet, Info, Loader2, NotebookPen, RefreshCw } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";
import { createHoleNote } from "@/features/sondajes/api/holeNotesApi";
import { downloadObservationsExcel, isJustified, justificationNote, useObservationsQuery } from "@/features/sondajes/lib/observations";
import {
  getGeologyLog,
  getGeologyReports,
  getHolePhotos,
  type GeologyObservation,
  type ObservationSeverity
} from "@/features/sondajes/api/geologyApi";
import { parseGeologyWorkbook, type ParsedGeologyWorkbook } from "@/features/sondajes/lib/geologyExcel";
import { compareWorkbooks } from "@/features/sondajes/lib/geologyCompare";
import { useDrillingHolesQuery } from "@/features/sondajes/hooks/useSondajes";
import { Modal, fieldClass, panelClass, primaryButton, secondaryButton } from "@/features/sondajes/components/ui";

const SEVERITY = {
  error: { label: "Error", Icon: AlertCircle, tone: "text-rose-600", chip: "bg-rose-500/10 text-rose-700", ring: "border-rose-500/40" },
  warning: { label: "Revisar", Icon: AlertTriangle, tone: "text-amber-600", chip: "bg-amber-500/10 text-amber-700", ring: "border-amber-500/40" },
  info: { label: "Aviso", Icon: Info, tone: "text-sky-600", chip: "bg-sky-500/10 text-sky-700", ring: "border-[var(--color-border-soft)]" }
} as const;

// Explica por qué algo quedó así: se guarda como nota en la bitácora del pozo, firmada por quien la escribe.
function JustifyForm({ item, onDone }: { item: GeologyObservation; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [decidedBy, setDecidedBy] = useState("");
  const save = useMutation({
    mutationFn: () => createHoleNote(item.holeId, justificationNote(item, reason, decidedBy)),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sondajes", "geology-observations"] }),
        queryClient.invalidateQueries({ queryKey: ["sondajes", "hole-notes"] })
      ]);
      onDone();
    }
  });
  const short = reason.trim().length < 5;
  return (
    <div className="space-y-2 rounded-xl border border-[var(--color-border-soft)] p-3">
      <label className="block text-xs font-bold">
        ¿Por qué quedó así? *
        <textarea className={`${fieldClass} mt-1 min-h-[76px] resize-y font-normal`} value={reason} maxLength={8000} autoFocus onChange={(event) => setReason(event.target.value)} placeholder="Ej. Se amplió porque la mineralización continuaba al llegar a la profundidad programada." />
      </label>
      <label className="block text-xs font-bold">
        Quién tomó la decisión
        <input className={`${fieldClass} mt-1 font-normal`} value={decidedBy} maxLength={200} onChange={(event) => setDecidedBy(event.target.value)} placeholder="Opcional" />
      </label>
      <p className="text-[11px] text-[var(--color-on-surface-variant)]">Se guarda en la bitácora del pozo con tu nombre y la fecha. No cambia ningún dato.</p>
      {save.isError ? <p className="text-xs font-semibold text-rose-600">{save.error instanceof Error ? save.error.message : "No se pudo guardar. Revisa tu conexión."}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButton} disabled={short || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Guardando…" : "Guardar justificación"}
        </button>
        <button type="button" className={secondaryButton} disabled={save.isPending} onClick={onDone}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

function ObservationCard({ item, onGo, canJustify }: { item: GeologyObservation; onGo?: ((item: GeologyObservation) => void) | undefined; canJustify: boolean }) {
  const [open, setOpen] = useState(false);
  const [justifying, setJustifying] = useState(false);
  const note = item.justification;
  const s = SEVERITY[item.severity];
  return (
    <article className={`rounded-2xl border bg-[var(--color-surface-container-low)] ${item.status === "justified" ? "border-emerald-500/40" : s.ring}`}>
      <button type="button" className="flex w-full items-start gap-3 p-3.5 text-left" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <s.Icon size={18} className={`mt-0.5 shrink-0 ${s.tone}`} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
            <span className={`rounded-md px-1.5 py-0.5 ${s.chip}`}>{s.label}</span>
            <span className="rounded-md bg-[var(--color-surface-container-high)] px-1.5 py-0.5 text-[var(--color-on-surface-variant)]">{item.hole}</span>
            <span className="text-[var(--color-on-surface-variant)]">{item.category}</span>
            {item.status === "justified" ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-emerald-600">
                <CheckCircle2 size={11} /> Justificada
              </span>
            ) : item.status === "changed" ? (
              <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-amber-600">Volver a revisar</span>
            ) : null}
          </span>
          <span className="mt-1 block text-sm font-bold leading-snug">{item.title}</span>
        </span>
        <ChevronDown size={16} className={`mt-1 shrink-0 text-[var(--color-on-surface-variant)] transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div className="space-y-3 border-t border-[var(--color-border-soft)] px-4 pb-4 pt-3 text-sm">
          <p className="text-[var(--color-on-surface)]">{item.detail}</p>
          {item.evidence.length ? (
            <dl className="overflow-hidden rounded-xl border border-[var(--color-border-soft)] text-xs">
              {item.evidence.map((row, index) => (
                <div key={`${row.label}-${index}`} className="grid grid-cols-[minmax(0,2fr)_minmax(0,5fr)] gap-3 border-b border-[var(--color-border-soft)] px-3 py-1.5 last:border-b-0 odd:bg-[var(--color-surface-container-high)]/40">
                  <dt className="font-semibold text-[var(--color-on-surface-variant)]">{row.label}</dt>
                  <dd className="break-words font-mono tabular-nums">{row.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {note ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs">
              <p className="font-bold">{item.status === "changed" ? "Justificación anterior (el dato cambió después)" : "Justificación en bitácora"}</p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{note.reason}</p>
              <p className="mt-1 text-[var(--color-on-surface-variant)]">
                {note.decidedBy ? `Decidido por ${note.decidedBy} · ` : ""}Registrado por {note.createdByName ?? "—"} el {new Date(note.createdAt).toLocaleString("es-BO")}
              </p>
            </div>
          ) : null}
          <p className="rounded-xl bg-[color-mix(in_srgb,var(--color-primary)_8%,transparent)] px-3 py-2 text-xs">
            <b>Qué hacer: </b>
            {item.suggestion}
          </p>
          {justifying ? (
            <JustifyForm item={item} onDone={() => setJustifying(false)} />
          ) : (
            <div className="flex flex-wrap gap-2">
              {onGo && item.holeId ? (
                <button type="button" className={primaryButton} onClick={() => onGo(item)}>
                  Ir a corregir
                </button>
              ) : null}
              {canJustify && item.key && item.status !== "justified" ? (
                <button type="button" className={secondaryButton} onClick={() => setJustifying(true)}>
                  <NotebookPen size={15} />
                  Justificar en bitácora
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </article>
  );
}

// onGo: quien abre la ventana puede resolver «Ir a corregir» a su manera; si no, se navega al pozo.
type Props = { open: boolean; onClose: () => void; holeId?: string | undefined; onGo?: ((item: GeologyObservation) => void) | undefined };

// Revisa la información de sondajes ya cargada (y la compara con los Excel). No cambia datos: señala qué corregir
// y permite justificar en la bitácora lo que está así por una razón.
export function ObservationsModal({ open, onClose, holeId, onGo }: Props) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState<"all" | "pending" | "justified">("all");
  const canJustify = can("sondajes", "create") || can("geologiaSondajes", "create");
  const [mode, setMode] = useState<"system" | "excel">("system");
  const [severity, setSeverity] = useState<ObservationSeverity | "all">("all");
  const [category, setCategory] = useState("all");
  // Si la ventana es de un pozo, el servidor ya trae solo sus observaciones.
  const [hole, setHole] = useState("all");
  const holes = useDrillingHolesQuery();
  const review = useObservationsQuery(holeId, open);

  // «Ir a corregir» solo aparece si la persona puede ver o editar ese lugar.
  function canGo(item: GeologyObservation) {
    if (item.target.tab === "drilling") return can("sondajes");
    if (item.target.tab === "hole") return can("sondajes", "update");
    return can("geologiaSondajes");
  }

  function go(item: GeologyObservation) {
    if (onGo) return onGo(item);
    onClose();
    if (item.target.tab === "hole") return navigate(`/sondajes?edit=${item.holeId}`);
    const query = new URLSearchParams(item.target.tab === "drilling" ? { section: "drilling" } : { section: "geology", tab: item.target.tab });
    if (item.target.reportId && item.target.tab !== "drilling") query.set("report", item.target.reportId);
    navigate(`/sondajes/pozos/${item.holeId}?${query.toString()}`);
  }

  const [excelItems, setExcelItems] = useState<GeologyObservation[] | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [excelError, setExcelError] = useState<string | null>(null);

  async function compare(fileList: FileList | null) {
    if (!fileList?.length) return;
    setExcelError(null);
    setExcelItems(null);
    try {
      const parsed: ParsedGeologyWorkbook[] = [];
      for (const [index, file] of Array.from(fileList).entries()) {
        setProgress(`Leyendo ${file.name} (${index + 1}/${fileList.length})…`);
        try {
          parsed.push(await parseGeologyWorkbook(file));
        } catch (error) {
          setExcelError(`${file.name}: ${error instanceof Error ? error.message : "no se pudo leer"}`);
        }
      }
      const allHoles = holes.data ?? [];
      const ids = new Set<string>();
      for (const file of parsed) {
        const code = (file.holeCode ?? file.fileHole ?? "").replace(/[^a-z0-9]/gi, "").toUpperCase();
        const match = allHoles.find((h) => h.code.replace(/[^a-z0-9]/gi, "").toUpperCase() === code) ?? allHoles.find((h) => code.startsWith(h.code.replace(/[^a-z0-9]/gi, "").toUpperCase()));
        if (match) ids.add(match.id);
      }
      const data = new Map<string, Awaited<ReturnType<typeof loadHole>>>();
      for (const id of ids) {
        setProgress("Leyendo lo que hay en el sistema…");
        data.set(id, await loadHole(id));
      }
      setProgress("Comparando…");
      setExcelItems(compareWorkbooks({ files: parsed, holes: allHoles.map((h) => ({ id: h.id, code: h.code })), data }));
    } catch (error) {
      setExcelError(error instanceof Error ? error.message : "No se pudo comparar.");
    } finally {
      setProgress(null);
    }
  }

  const source = mode === "system" ? review.data?.items ?? [] : excelItems ?? [];
  const holeOptions = useMemo(() => [...new Set(source.map((item) => item.hole))].sort(), [source]);
  const categories = useMemo(() => [...new Set(source.map((item) => item.category))], [source]);
  const visible = source.filter(
    (item) =>
      (severity === "all" || item.severity === severity) &&
      (category === "all" || item.category === category) &&
      (hole === "all" || item.hole === hole) &&
      (mode === "excel" || state === "all" || (state === "justified") === isJustified(item))
  );
  const justified = source.filter(isJustified).length;
  const count = (s: ObservationSeverity) => source.filter((item) => item.severity === s).length;
  const busy = Boolean(progress);

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      size="xl"
      icon={<ClipboardCheck size={20} />}
      title="Observaciones de sondajes"
      subtitle="Revisa partes, mensuras, reportes, logueo y fotos, y señala lo que no cuadra o está incompleto. Lo que está así por una razón se justifica en la bitácora."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <button type="button" className={secondaryButton} disabled={!visible.length} onClick={() => void downloadObservationsExcel(visible)}>
            <Download size={15} />
            Descargar Excel ({visible.length})
          </button>
          <button type="button" className={primaryButton} onClick={onClose} disabled={busy}>
            Cerrar
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="inline-flex rounded-xl border border-[var(--color-border-soft)] p-1">
          {(
            [
              ["system", "Revisión del sistema"],
              ["excel", "Comparar con Excel"]
            ] as const
          ).map(([value, text]) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${mode === value ? "bg-[var(--color-primary)] text-[var(--color-on-primary)]" : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"}`}
            >
              {text}
            </button>
          ))}
        </div>

        {mode === "excel" ? (
          <section className={`${panelClass} space-y-3 p-4`}>
            <p className="text-sm font-bold">Elige los Excel de reporte diario que quieres contrastar</p>
            <p className="text-xs text-[var(--color-on-surface-variant)]">
              El sistema lee cada Excel y lo compara con lo guardado: datos del reporte, cada tramo del logueo y las imágenes. Puedes elegir muchos a la vez. Los Excel no se suben ni se guardan.
            </p>
            <label className={`${secondaryButton} cursor-pointer`}>
              <input
                type="file"
                multiple
                accept=".xlsx,.xlsm"
                className="hidden"
                disabled={busy}
                onChange={(event) => {
                  void compare(event.target.files);
                  event.target.value = "";
                }}
              />
              <FileSpreadsheet size={15} />
              Elegir Excel
            </label>
            {progress ? (
              <p className="flex items-center gap-2 text-sm font-semibold">
                <Loader2 size={15} className="animate-spin" /> {progress}
              </p>
            ) : null}
            {excelError ? <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-600">{excelError}</p> : null}
          </section>
        ) : null}

        {mode === "system" && review.isLoading ? (
          <p className="flex items-center gap-2 text-sm">
            <Loader2 size={16} className="animate-spin" /> Revisando la información…
          </p>
        ) : null}
        {mode === "system" && review.isError ? <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-600">No se pudo hacer la revisión. Revisa tu conexión.</p> : null}

        {mode === "system" && review.data ? (
          <section className="grid gap-2 sm:grid-cols-3">
            {review.data.holes.map((stat) => (
              <div key={stat.holeId} className={`${panelClass} p-3 text-xs`}>
                <p className="text-sm font-extrabold">{stat.hole}</p>
                <p className="mt-1 text-[var(--color-on-surface-variant)]">
                  {stat.reports} reportes · {stat.logIntervals} tramos logueados ({String(stat.loggedMeters).replace(".", ",")} m)
                </p>
                <p className="text-[var(--color-on-surface-variant)]">
                  {stat.photos} fotos · {stat.coreBoxPhotos} de cajas, {stat.photosWithMeters + stat.photosWithBoxes === 0 ? "ninguna con metros ni caja" : `${stat.photosWithMeters} con metros`}
                </p>
                {stat.photosWithoutReport ? <p className="text-amber-700">{stat.photosWithoutReport} fotos sin reporte</p> : null}
              </div>
            ))}
          </section>
        ) : null}

        {source.length || (mode === "system" && review.data) || excelItems ? (
          <>
            {mode === "system" ? (
              <div className="inline-flex flex-wrap rounded-xl border border-[var(--color-border-soft)] p-1">
                {(
                  [
                    ["all", `Todas (${source.length})`],
                    ["pending", `Pendientes (${source.length - justified})`],
                    ["justified", `Justificadas en bitácora (${justified})`]
                  ] as const
                ).map(([value, text]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setState(value)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${state === value ? "bg-[var(--color-primary)] text-[var(--color-on-primary)]" : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"}`}
                  >
                    {text}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              {(["all", "error", "warning", "info"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSeverity(value)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${severity === value ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]" : "border-[var(--color-border-soft)] text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"}`}
                >
                  {value === "all" ? "Toda gravedad" : `${SEVERITY[value].label} (${count(value)})`}
                </button>
              ))}
              {!holeId && holeOptions.length > 1 ? (
                <select className="rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-high)] px-3 py-1.5 text-xs font-semibold" value={hole} onChange={(event) => setHole(event.target.value)}>
                  <option value="all">Todos los pozos</option>
                  {holeOptions.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              ) : null}
              {categories.length > 1 ? (
                <select className="rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-high)] px-3 py-1.5 text-xs font-semibold" value={category} onChange={(event) => setCategory(event.target.value)}>
                  <option value="all">Todo tipo</option>
                  {categories.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              ) : null}
              {mode === "system" ? (
                <button type="button" className={`${secondaryButton} ml-auto`} onClick={() => void review.refetch()} disabled={review.isFetching}>
                  <RefreshCw size={14} className={review.isFetching ? "animate-spin" : ""} />
                  Volver a revisar
                </button>
              ) : null}
            </div>

            {visible.length === 0 ? (
              <p className={`${panelClass} px-4 py-8 text-center text-sm text-[var(--color-on-surface-variant)]`}>
                {source.length === 0 ? "No se encontraron observaciones. Todo cuadra." : "Ninguna observación con esos filtros."}
              </p>
            ) : (
              <div className="space-y-2">
                {visible.map((item) => (
                  <ObservationCard key={item.id} item={item} canJustify={canJustify} onGo={canGo(item) ? go : undefined} />
                ))}
              </div>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}

async function loadHole(holeId: string) {
  const [reports, log, photos] = await Promise.all([getGeologyReports(holeId), getGeologyLog(holeId), getHolePhotos(holeId)]);
  return { reports, log, photos };
}
