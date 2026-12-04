import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, ImagePlus, Loader2, Mic } from "lucide-react";
import { InternalHeader } from "@/shared/ui/InternalHeader";
import { useToast } from "@/shared/ui/toast/ToastProvider";
import { fieldClass, panelClass, primaryButton, secondaryButton } from "@/features/sondajes/components/ui";
import { useDrillingHolesQuery, useHoleShiftReportsQuery } from "@/features/sondajes/hooks/useSondajes";
import { useGeologyLogQuery, useGeologyReportsQuery, useHolePhotosQuery, useObjectUrl, usePhotoBlob } from "@/features/sondajes/hooks/useGeology";
import { fetchPhotoBlob } from "@/features/sondajes/api/geologyApi";
import { buildReportDraft } from "@/features/sondajes/lib/reportDraft";
import { buildDailyReport, dailyReportFileName, type DailyReportPhoto } from "@/features/sondajes/lib/dailyReportExcel";
import type { DrillingPhoto } from "@/features/sondajes/model/geology.schema";
import { todayInputDate } from "@/features/sondajes/lib/shiftReports";

const day = (iso?: string | null) => (iso ? String(iso).slice(0, 10) : "");
const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const m2 = (value: number | null) => (value === null ? "—" : value.toFixed(2));

type Form = {
  fromDepth: string; toDepth: string;
  plannedEast: string; plannedNorth: string; plannedElevation: string;
  executedEast: string; executedNorth: string; executedElevation: string;
  rigName: string; diameter: string; casing: string; azimuth: string; dip: string; programmedDepth: string;
  startDate: string; endDate: string; geologists: string; geologySummary: string; operationalNotes: string;
};

// Pasa una foto guardada a JPEG de hasta 1600 px, para que el Excel no pese de más.
const withTimeout = <T,>(promise: Promise<T>, ms: number) =>
  Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("La imagen tardó demasiado en abrirse.")), ms))]);

async function toJpeg(blob: Blob): Promise<DailyReportPhoto> {
  const bitmap = await withTimeout(createImageBitmap(blob), 20_000);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
    const out = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo preparar la foto."))), "image/jpeg", 0.85));
    return { buffer: await out.arrayBuffer(), width, height };
  } finally {
    bitmap.close();
  }
}

function Thumb({ photo }: { photo: DrillingPhoto }) {
  const blob = usePhotoBlob({ id: photo.id, pendingCreate: false }, "thumb");
  const url = useObjectUrl(blob.data);
  return url ? <img src={url} alt="" className="h-16 w-24 rounded-lg object-cover" /> : <div className="h-16 w-24 animate-pulse rounded-lg bg-[var(--color-surface-container-high)]" />;
}

export function DailyReportPage() {
  const { showError, showSuccess } = useToast();
  const [params] = useSearchParams();
  const holes = useDrillingHolesQuery();
  const [holeId, setHoleId] = useState(params.get("hole") ?? "");
  const [date, setDate] = useState(params.get("date") ?? todayInputDate());
  const [edits, setEdits] = useState<Partial<Form>>({});
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [withSection, setWithSection] = useState(true);
  const [busy, setBusy] = useState(false);

  const hole = holes.data?.find((item) => item.id === holeId);
  const reports = useGeologyReportsQuery(holeId, Boolean(holeId));
  const log = useGeologyLogQuery(holeId, Boolean(holeId));
  const photos = useHolePhotosQuery(holeId, Boolean(holeId));
  const shifts = useHoleShiftReportsQuery(holeId, Boolean(holeId));

  useEffect(() => {
    setEdits({});
    setSkipped(new Set());
  }, [holeId, date]);

  const existing = useMemo(() => (reports.data ?? []).find((report) => day(report.date) === date), [reports.data, date]);
  const previous = useMemo(() => [...(reports.data ?? [])].filter((report) => day(report.date) < date).sort((a, b) => b.date.localeCompare(a.date))[0], [reports.data, date]);
  const logRows = log.data ?? [];

  const dayPhotos = useMemo(
    () =>
      (photos.data ?? [])
        .filter((photo) => photo.kind === "CORE_BOX" && ((existing && photo.reportId === existing.id) || day(photo.takenAt) === date))
        .sort((a, b) => (a.boxFrom ?? a.fromDepth ?? 0) - (b.boxFrom ?? b.fromDepth ?? 0)),
    [photos.data, existing, date]
  );
  const sectionPhoto = useMemo(() => (photos.data ?? []).filter((photo) => photo.kind === "SECTION").sort((a, b) => text(b.createdAt).localeCompare(text(a.createdAt)))[0], [photos.data]);

  const base: Form | null = useMemo(() => {
    if (!hole) return null;
    const draft = buildReportDraft({
      date,
      previousTo: previous?.toDepth ?? null,
      previousDate: previous ? day(previous.date) : null,
      holeStatus: hole.status,
      shifts: shifts.data ?? [],
      log: logRows,
      startedAt: hole.startedAt ? day(hole.startedAt) : null
    });
    const finished = existing?.endStatus === "Finalizado" || hole.status === "COMPLETED";
    return {
      fromDepth: text(existing?.fromDepth ?? draft.fromDepth),
      toDepth: text(existing?.toDepth ?? draft.toDepth),
      plannedEast: text(existing?.plannedEast ?? hole.plannedEast),
      plannedNorth: text(existing?.plannedNorth ?? hole.plannedNorth),
      plannedElevation: text(existing?.plannedElevation ?? hole.plannedElevation),
      executedEast: text(existing?.executedEast ?? hole.east),
      executedNorth: text(existing?.executedNorth ?? hole.north),
      executedElevation: text(existing?.executedElevation ?? hole.elevation),
      rigName: text(existing?.rigName ?? draft.rigName),
      diameter: text(existing?.diameter ?? draft.diameter),
      casing: text(existing?.casing ?? draft.casing),
      azimuth: text(existing?.azimuth ?? (hole.plannedAzimuth !== null && hole.plannedAzimuth !== undefined ? `${hole.plannedAzimuth}°` : "")),
      dip: text(existing?.dip ?? hole.plannedDip),
      programmedDepth: text(existing?.programmedDepth ?? (hole.plannedDepth ? `${hole.plannedDepth} m` : "")),
      startDate: day(existing?.startDate ?? draft.startDate ?? hole.startedAt),
      endDate: finished ? day(hole.finishedAt) || date : "",
      geologists: text(existing?.geologists),
      geologySummary: text(existing?.geologySummary || draft.geologySummary),
      operationalNotes: text(existing?.operationalNotes || draft.operationalNotes)
    };
  }, [hole, existing, previous, shifts.data, logRows, date]);

  const value = (key: keyof Form) => edits[key] ?? base?.[key] ?? "";
  const bind = (key: keyof Form) => ({ value: value(key), onChange: (event: { target: { value: string } }) => setEdits((current) => ({ ...current, [key]: event.target.value })) });
  const num = (key: keyof Form) => (value(key).trim() === "" || Number.isNaN(Number(value(key).replace(",", "."))) ? null : Number(value(key).replace(",", ".")));

  const from = num("fromDepth");
  const to = num("toDepth");
  const logTo = logRows.length ? Math.max(...logRows.map((row) => row.toDepth)) : null;
  const inInterval = from !== null && to !== null ? logRows.filter((row) => row.toDepth > from + 0.001 && row.fromDepth < to - 0.001).length : 0;
  const chosen = dayPhotos.filter((photo) => !skipped.has(photo.id));

  const warnings: string[] = [];
  if (hole) {
    if (from === null || to === null) warnings.push("Faltan las profundidades (anterior y actual). Escríbalas o registre los partes de perforación.");
    if (from !== null && to !== null && to <= from) warnings.push("La profundidad actual no es mayor que la anterior.");
    if (logRows.length === 0) warnings.push("El pozo no tiene logueo: la hoja 02_QUICK_LOG saldrá vacía.");
    else if (to !== null && logTo !== null && logTo < to - 0.01) warnings.push(`El logueo llega hasta ${m2(logTo)} m y el reporte hasta ${m2(to)} m: faltan ${m2(to - logTo)} m por loguear.`);
    if (chosen.length === 0) warnings.push("No hay fotos de cajas de este día: las hojas de fotografías saldrán sin imagen.");
    if (!value("geologists").trim()) warnings.push("Falta el nombre de los geólogos responsables.");
  }

  async function generate() {
    if (!hole) return;
    setBusy(true);
    try {
      const boxes: DailyReportPhoto[] = [];
      const failed: string[] = [];
      for (const photo of chosen) {
        try {
          boxes.push(await toJpeg(await fetchPhotoBlob(photo.id, "full")));
        } catch {
          failed.push(photo.code ?? photo.id);
        }
      }
      let section: DailyReportPhoto | null = null;
      if (withSection && sectionPhoto) {
        try {
          section = await toJpeg(await fetchPhotoBlob(sectionPhoto.id, "full"));
        } catch {
          failed.push("la sección geológica");
        }
      }
      const blob = await buildDailyReport({
        holeCode: hole.code, date,
        previousDepth: from, currentDepth: to,
        plannedEast: num("plannedEast"), plannedNorth: num("plannedNorth"), plannedElevation: num("plannedElevation"),
        executedEast: num("executedEast"), executedNorth: num("executedNorth"), executedElevation: num("executedElevation"),
        rigName: value("rigName"), diameter: value("diameter"), casing: value("casing"), azimuth: value("azimuth"), dip: value("dip"),
        programmedDepth: value("programmedDepth"), startDate: value("startDate") || null, endDate: value("endDate") || null,
        geologists: value("geologists"), geologySummary: value("geologySummary"), operationalNotes: value("operationalNotes"),
        log: logRows, photos: boxes, section
      });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = dailyReportFileName(hole.code, date);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      showSuccess(`Excel generado: ${dailyReportFileName(hole.code, date)}`);
      if (failed.length) showError(`No se pudieron leer estas imágenes y quedaron fuera del Excel: ${failed.join(", ")}.`);
    } catch (error) {
      showError(error instanceof Error ? error.message : "No se pudo generar el Excel.");
    } finally {
      setBusy(false);
    }
  }

  const input = (label: string, key: keyof Form, type = "text", wide = false) => (
    <label className={`block text-xs font-bold ${wide ? "sm:col-span-2 lg:col-span-3" : ""}`}>
      {label}
      <input className={`${fieldClass} mt-1 font-normal`} type={type} {...bind(key)} />
    </label>
  );
  const area = (label: string, key: keyof Form, rows: number) => (
    <label className="block text-xs font-bold sm:col-span-2 lg:col-span-3">
      {label}
      <textarea className={`${fieldClass} mt-1 font-normal`} rows={rows} {...bind(key)} />
    </label>
  );
  const Status = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
    <li className="flex items-start gap-2 text-sm">
      {ok ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-emerald-500" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-500" />}
      <span>{children}</span>
    </li>
  );

  return (
    <div className="space-y-6">
      <InternalHeader
        eyebrow="Sondajes · Experimental"
        title="Reporte diario completo (Excel)"
        description="Junta lo que el sistema ya tiene del día (partes, logueo por voz, fotos de cajas) y arma el Excel «Reporte diario de perforación diamantina» con el mismo formato de geología."
      />

      <section className={`${panelClass} space-y-3 p-4`}>
        <h2 className="text-base font-extrabold">1 · Pozo y fecha</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-bold">
            Pozo
            <select className={`${fieldClass} mt-1 font-normal`} value={holeId} onChange={(event) => setHoleId(event.target.value)}>
              <option value="">— elegir —</option>
              {[...(holes.data ?? [])].sort((a, b) => a.code.localeCompare(b.code)).map((item) => (
                <option key={item.id} value={item.id}>{item.code}</option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-bold">
            Fecha del reporte
            <input className={`${fieldClass} mt-1 font-normal`} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
        </div>
        <p className="text-xs text-[var(--color-on-surface-variant)]">Esta herramienta no guarda nada en el sistema: solo lee lo que ya existe y descarga el Excel.</p>
      </section>

      {hole && base ? (
        <>
          <section className={`${panelClass} space-y-3 p-4`}>
            <h2 className="text-base font-extrabold">2 · Lo que hay para {hole.code} el {date.split("-").reverse().join("/")}</h2>
            <ul className="space-y-1.5">
              <Status ok={(shifts.data ?? []).some((shift) => day(shift.date) === date)}>
                Partes de perforación de ese día: {(shifts.data ?? []).filter((shift) => day(shift.date) === date).length} (profundidad actual del pozo: {m2(hole.currentDepth ?? null)} m)
              </Status>
              <Status ok={Boolean(existing)}>{existing ? "Ya existe el reporte geológico de ese día: se usan sus datos." : "No hay reporte geológico de ese día: se arma un borrador con los partes y el logueo."}</Status>
              <Status ok={logRows.length > 0 && inInterval > 0}>
                Logueo: {logRows.length} tramo(s) en total, {inInterval} dentro del intervalo del día.
              </Status>
              <Status ok={chosen.length > 0}>Fotos de cajas de ese día: {dayPhotos.length}.</Status>
              <Status ok={Boolean(sectionPhoto)}>{sectionPhoto ? "Hay una imagen de sección geológica del pozo." : "No hay imagen de sección geológica: la hoja 04 saldrá con «EN ACTUALIZACION»."}</Status>
            </ul>
            <div className="flex flex-wrap gap-2">
              <Link className={secondaryButton} to={`/sondajes/prueba-voz?hole=${hole.id}`}><Mic size={15} /> Dictar logueo por voz</Link>
              <Link className={secondaryButton} to={`/sondajes/fotos-cajas?hole=${hole.id}&date=${date}`}><ImagePlus size={15} /> Subir fotos de cajas</Link>
            </div>
            <p className="text-xs text-[var(--color-on-surface-variant)]">Cuando termine de dictar o subir fotos, vuelva a esta pantalla: se actualiza sola.</p>
          </section>

          <section className={`${panelClass} space-y-3 p-4`}>
            <h2 className="text-base font-extrabold">3 · Fotos que irán en el Excel</h2>
            {dayPhotos.length === 0 ? (
              <p className="text-sm text-[var(--color-on-surface-variant)]">No hay fotos de cajas con esa fecha. Se buscan las fotos de tipo «caja de testigo» ligadas al reporte del día o tomadas ese día.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {dayPhotos.map((photo) => (
                  <li key={photo.id} className="flex items-center gap-3 rounded-xl border border-[var(--color-border-soft)] p-2">
                    <input type="checkbox" checked={!skipped.has(photo.id)} onChange={() => setSkipped((current) => { const next = new Set(current); if (next.has(photo.id)) next.delete(photo.id); else next.add(photo.id); return next; })} />
                    <Thumb photo={photo} />
                    <span className="min-w-0 text-xs font-semibold">{photo.caption || photo.code || photo.id}</span>
                  </li>
                ))}
              </ul>
            )}
            {sectionPhoto ? (
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={withSection} onChange={(event) => setWithSection(event.target.checked)} /> Incluir la sección geológica
              </label>
            ) : null}
          </section>

          <section className={`${panelClass} space-y-3 p-4`}>
            <h2 className="text-base font-extrabold">4 · Datos del reporte (corrija lo que haga falta)</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {input("Profundidad anterior (m)", "fromDepth")}
              {input("Profundidad actual (m)", "toDepth")}
              <div className="text-xs font-bold">Avance en 24 horas<p className="mt-2 text-lg font-extrabold">{from !== null && to !== null ? `${(to - from).toFixed(2)} m` : "—"}</p></div>
              {input("Este programado", "plannedEast")}{input("Norte programado", "plannedNorth")}{input("Elevación programada", "plannedElevation")}
              {input("Este ejecutado", "executedEast")}{input("Norte ejecutado", "executedNorth")}{input("Elevación ejecutada", "executedElevation")}
              {input("Equipo", "rigName")}{input("Diámetro", "diameter")}{input("Encamizado", "casing")}
              {input("Azimut", "azimuth")}{input("Inclinación", "dip")}{input("Profundidad programada", "programmedDepth")}
              {input("Fecha de inicio", "startDate", "date")}{input("Fecha de finalización", "endDate", "date")}
              {input("Geólogos responsables", "geologists", "text", true)}
              {area("Resumen geológico del avance", "geologySummary", 5)}
              {area("Observaciones operativas (una por línea)", "operationalNotes", 4)}
            </div>
          </section>

          <section className={`${panelClass} space-y-3 p-4`}>
            {warnings.length ? (
              <ul className="space-y-1">
                {warnings.map((warning) => (
                  <li key={warning} className="flex items-start gap-2 text-sm text-amber-700"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{warning}</li>
                ))}
              </ul>
            ) : <p className="flex items-center gap-2 text-sm font-semibold text-emerald-600"><CheckCircle2 size={16} /> Todo listo para generar.</p>}
            <button type="button" className={primaryButton} disabled={busy} onClick={() => void generate()}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
              {busy ? "Generando…" : "Generar Excel del reporte diario"}
            </button>
          </section>
        </>
      ) : null}
    </div>
  );
}
