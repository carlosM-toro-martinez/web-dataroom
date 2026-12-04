import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, ImagePlus, Loader2, Save, ScanText, Trash2 } from "lucide-react";
import { InternalHeader } from "@/shared/ui/InternalHeader";
import { useAuth } from "@/features/auth/context/AuthContext";
import { useToast } from "@/shared/ui/toast/ToastProvider";
import { fieldClass, panelClass, primaryButton, secondaryButton } from "@/features/sondajes/components/ui";
import { useDrillingHolesQuery } from "@/features/sondajes/hooks/useSondajes";
import { useAddPhotosMutation, useGeologySync } from "@/features/sondajes/hooks/useGeology";
import { getGeologyReports } from "@/features/sondajes/api/geologyApi";
import { checkDevice } from "@/features/sondajes/voice/capability";
import { autoCrop, cropToBlob, labelTiles, loadBitmap, type Rect } from "@/features/sondajes/boxphotos/imageTools";
import { reconcile, readLabel, type LabelReading } from "@/features/sondajes/boxphotos/labelParse";
import { isFlorenceCached, useFlorence } from "@/features/sondajes/boxphotos/useFlorence";

type Item = {
  id: string;
  file: File;
  previewUrl: string;
  status: "waiting" | "reading" | "done" | "error";
  error?: string;
  crop?: { rect: Rect; changed: boolean };
  raw?: string[];
  ms?: number;
  // Lo que se va a guardar (editable): el lector propone, la persona confirma.
  hole: string;
  boxFrom: string;
  boxTo: string;
  fromDepth: string;
  toDepth: string;
  date: string;
  confidence: LabelReading["confidence"];
  issues: string[];
};

const dmy = (iso: string) => (iso ? iso.split("-").reverse().join("-") : "");
const num = (value: string) => (value.trim() === "" || Number.isNaN(Number(value)) ? null : Number(value));
const fixed = (value: string) => (num(value) === null ? "" : Number(value).toFixed(2));

// «26DLP070 · Cajas 79-80 · 292.29–299.70 m · 10-11-2026»: el título que lleva cada foto.
export function boxTitle(item: Pick<Item, "hole" | "boxFrom" | "boxTo" | "fromDepth" | "toDepth" | "date">) {
  const boxes = item.boxTo && item.boxTo !== item.boxFrom ? `Cajas ${item.boxFrom}-${item.boxTo}` : `Caja ${item.boxFrom}`;
  return `${item.hole || "Pozo ?"} · ${boxes} · ${fixed(item.fromDepth) || "?"}–${fixed(item.toDepth) || "?"} m${item.date ? ` · ${dmy(item.date)}` : ""}`;
}
const fileName = (item: Item) => `${boxTitle(item).replace(/ · /g, "_").replace(/–/g, "-").replace(/ m/g, "").replace(/\s+/g, "")}.jpg`;

const CHIP = { alta: "bg-emerald-500/15 text-emerald-600", media: "bg-amber-500/15 text-amber-700", baja: "bg-rose-500/15 text-rose-600" } as const;

export function BoxPhotosPage() {
  const device = useMemo(() => checkDevice(), []);
  const { can } = useAuth();
  const { showError, showSuccess } = useToast();
  const holes = useDrillingHolesQuery();
  const florence = useFlorence();
  const addPhotos = useAddPhotosMutation();
  const sync = useGeologySync();
  const [gpu, setGpu] = useState(device.info.webgpu);
  const [cached, setCached] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const autoLoaded = useRef(false);
  const holeCodes = useMemo(() => (holes.data ?? []).map((hole) => hole.code), [holes.data]);
  const ready = florence.status === "ready" || florence.status === "reading";
  const canSave = can("geologiaSondajes", "create");

  useEffect(() => {
    void isFlorenceCached().then(setCached);
  }, [florence.status]);
  // Si el lector ya está guardado en este equipo, se carga solo.
  useEffect(() => {
    if (cached && !autoLoaded.current && florence.status === "idle") {
      autoLoaded.current = true;
      florence.load(gpu);
    }
  }, [cached, florence.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => items.forEach((item) => URL.revokeObjectURL(item.previewUrl)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (id: string, changes: Partial<Item>) => setItems((list) => list.map((item) => (item.id === id ? { ...item, ...changes } : item)));

  function addFiles(files: FileList | null) {
    if (!files?.length) return;
    const next: Item[] = [...files]
      .filter((file) => file.type.startsWith("image/"))
      .map((file) => ({
        id: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file), status: "waiting" as const,
        hole: "", boxFrom: "", boxTo: "", fromDepth: "", toDepth: "", date: "", confidence: "baja" as const, issues: []
      }));
    setItems((list) => [...list, ...next]);
  }

  async function readOne(item: Item): Promise<Item> {
    const bitmap = await loadBitmap(item.file);
    try {
      const crop = autoCrop(bitmap);
      const tiles = labelTiles(bitmap, crop.rect);
      const result = await florence.read(tiles);
      const reading = readLabel(result.texts.slice(0, 5), result.texts.slice(5).join(" | "), holeCodes);
      const fallbackDate = new Date(item.file.lastModified).toISOString().slice(0, 10);
      return {
        ...item, status: "done", crop, raw: result.texts, ms: result.ms,
        hole: reading.hole ?? "", boxFrom: reading.boxFrom?.toString() ?? "", boxTo: reading.boxTo?.toString() ?? "",
        fromDepth: reading.fromDepth?.toString() ?? "", toDepth: reading.toDepth?.toString() ?? "",
        date: reading.date ?? fallbackDate, confidence: reading.confidence, issues: reading.issues
      };
    } finally {
      bitmap.close();
    }
  }

  async function readAll() {
    setBusy(true);
    setConfirming(false);
    const done: Item[] = [];
    for (const item of items) {
      if (item.status === "done") {
        done.push(item);
        continue;
      }
      patch(item.id, { status: "reading" });
      try {
        const result = await readOne(item);
        done.push(result);
        patch(item.id, result);
      } catch (error) {
        patch(item.id, { status: "error", error: error instanceof Error ? error.message : "No se pudo leer." });
      }
    }
    // Se contrasta cada foto con la anterior del mismo pozo.
    const notes = reconcile(done.map((item) => ({ id: item.id, reading: { hole: item.hole || null, boxFrom: num(item.boxFrom), boxTo: num(item.boxTo), fromDepth: num(item.fromDepth), toDepth: num(item.toDepth), toDepthApprox: false, date: item.date, issues: [], confidence: item.confidence } })));
    setItems((list) => list.map((item) => (notes.has(item.id) ? { ...item, issues: [...item.issues, ...notes.get(item.id)!], confidence: item.confidence === "alta" ? "media" : item.confidence } : item)));
    setBusy(false);
  }

  const unsaved = items.filter((item) => item.status === "done" && item.hole && num(item.boxFrom) !== null && num(item.fromDepth) !== null && num(item.toDepth) !== null);

  async function downloadOne(item: Item) {
    const bitmap = await loadBitmap(item.file);
    try {
      const blob = await cropToBlob(bitmap, item.crop?.rect ?? { x: 0, y: 0, w: bitmap.width, h: bitmap.height });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName(item);
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      bitmap.close();
    }
  }

  async function saveAll() {
    setBusy(true);
    try {
      const byHole = new Map<string, Item[]>();
      for (const item of unsaved) byHole.set(item.hole, [...(byHole.get(item.hole) ?? []), item]);
      let total = 0;
      for (const [code, list] of byHole) {
        const hole = holes.data?.find((entry) => entry.code === code);
        if (!hole) continue;
        // Cada foto se liga al reporte del día de su etiqueta, si existe.
        const reports = navigator.onLine ? await getGeologyReports(hole.id).catch(() => []) : [];
        const photos = [];
        for (const item of list) {
          const bitmap = await loadBitmap(item.file);
          try {
            const blob = await cropToBlob(bitmap, item.crop?.rect ?? { x: 0, y: 0, w: bitmap.width, h: bitmap.height });
            const report = reports.find((entry) => String(entry.date).slice(0, 10) === item.date);
            photos.push({
              source: new File([blob], fileName(item), { type: "image/jpeg" }),
              meta: {
                kind: "CORE_BOX" as const, reportId: report?.id ?? null, caption: boxTitle(item), boxFrom: num(item.boxFrom), boxTo: num(item.boxTo) ?? num(item.boxFrom),
                fromDepth: num(item.fromDepth), toDepth: num(item.toDepth), takenAt: item.date ? `${item.date}T00:00:00.000Z` : null
              }
            });
          } finally {
            bitmap.close();
          }
        }
        const result = await addPhotos.mutateAsync({ holeId: hole.id, photos });
        total += result.added;
      }
      if (navigator.onLine) await sync.runSync();
      showSuccess(`${total} foto(s) guardadas con su título, cajas y metros.`);
      setItems((list) => list.filter((item) => !unsaved.some((saved) => saved.id === item.id)));
      setConfirming(false);
    } catch (error) {
      showError(error instanceof Error ? error.message : "No se pudieron guardar las fotos.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <InternalHeader
        eyebrow="Sondajes · Experimental"
        title="Fotos de cajas: lectura automática de la etiqueta"
        description="Elija las fotos: el sistema recorta cada caja, lee la etiqueta escrita a mano (pozo, caja, metros, fecha), le pone el título y la deja lista para guardar en su pozo."
      />

      <section className={`${panelClass} space-y-3 p-4`}>
        <h2 className="text-base font-extrabold">1 · Preparar el lector</h2>
        <p className="text-xs text-[var(--color-on-surface-variant)]">
          Se descarga una sola vez (≈ 260 MB, use Wi-Fi) y después funciona sin internet. {device.level === "unsupported" ? device.title + "." : ""} Es mucho más rápido en equipos con GPU.
        </p>
        {device.info.webgpu ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={gpu} disabled={florence.status === "loading" || ready} onChange={(event) => setGpu(event.target.checked)} />
            Usar la GPU (recomendado)
          </label>
        ) : (
          <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-700">Este equipo no tiene GPU disponible para el navegador: la lectura será lenta (más de un minuto por foto).</p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={primaryButton} disabled={florence.status === "loading" || ready} onClick={() => florence.load(gpu)}>
            {florence.status === "loading" ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            {florence.status === "loading" ? "Preparando…" : cached ? "Cargar el lector" : "Descargar y preparar"}
          </button>
          {ready ? (
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-600">
              <CheckCircle2 size={16} /> Lector listo ({florence.device === "webgpu" ? "GPU" : "procesador"}) · cargó en {((florence.loadMs ?? 0) / 1000).toFixed(0)} s
            </span>
          ) : null}
        </div>
        {florence.status === "loading" ? (
          <p className="text-sm font-semibold">
            {florence.stage === "download" ? `1/2 · Descargando… ${florence.progress.toFixed(0)} % (${florence.downloadedMb.toFixed(0)} MB)` : "2/2 · Iniciando el lector en el equipo… puede tardar uno o dos minutos."}
          </p>
        ) : null}
        {florence.error ? <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-600">{florence.error}</p> : null}
      </section>

      <section className={`${panelClass} space-y-3 p-4`}>
        <h2 className="text-base font-extrabold">2 · Elegir las fotos</h2>
        <div className="flex flex-wrap items-center gap-3">
          <label className={`${secondaryButton} cursor-pointer`}>
            <ImagePlus size={16} /> Elegir fotos
            <input type="file" accept="image/*" multiple className="hidden" onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
          </label>
          <button type="button" className={primaryButton} disabled={!ready || busy || items.every((item) => item.status === "done") || items.length === 0} onClick={() => void readAll()}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ScanText size={16} />}
            {busy ? "Leyendo…" : `Leer ${items.filter((item) => item.status !== "done").length} foto(s)`}
          </button>
          {!ready && items.length ? <span className="text-xs text-[var(--color-on-surface-variant)]">Primero prepare el lector (paso 1).</span> : null}
        </div>
      </section>

      {items.length ? (
        <section className={`${panelClass} space-y-3 p-4`}>
          <h2 className="text-base font-extrabold">3 · Revisar y guardar</h2>
          <p className="text-xs text-[var(--color-on-surface-variant)]">El lector propone y usted confirma: corrija lo que haga falta. Lo marcado en rojo o amarillo es lo que más conviene mirar.</p>
          <div className="space-y-3">
            {items.map((item) => (
              <article key={item.id} className="grid gap-3 rounded-xl border border-[var(--color-border-soft)] p-3 sm:grid-cols-[180px_1fr]">
                <div>
                  <img src={item.previewUrl} alt="" className="max-h-44 w-full rounded-lg object-contain" />
                  <p className="mt-1 truncate text-[10px] text-[var(--color-on-surface-variant)]">{item.file.name}</p>
                </div>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.status === "done" ? <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${CHIP[item.confidence]}`}>Confianza {item.confidence}</span> : null}
                    {item.status === "waiting" ? <span className="text-xs text-[var(--color-on-surface-variant)]">En espera</span> : null}
                    {item.status === "reading" ? <span className="inline-flex items-center gap-1 text-xs font-semibold"><Loader2 size={13} className="animate-spin" /> Leyendo la etiqueta…</span> : null}
                    {item.status === "error" ? <span className="text-xs font-semibold text-rose-600">{item.error}</span> : null}
                    {item.crop?.changed ? <span className="text-[10px] text-[var(--color-on-surface-variant)]">recortada</span> : null}
                    {item.ms ? <span className="text-[10px] text-[var(--color-on-surface-variant)]">{(item.ms / 1000).toFixed(1)} s</span> : null}
                    <button type="button" className="ml-auto text-rose-600" aria-label="Quitar foto" onClick={() => setItems((list) => list.filter((entry) => entry.id !== item.id))}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                  {item.status === "done" ? (
                    <>
                      <p className="text-sm font-extrabold">{boxTitle(item)}</p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                        <label className="col-span-2 text-[10px] font-bold uppercase">Pozo
                          <select className={`${fieldClass} px-2 py-1.5 text-xs`} value={item.hole} onChange={(event) => patch(item.id, { hole: event.target.value })}>
                            <option value="">— elegir —</option>
                            {holeCodes.map((code) => <option key={code} value={code}>{code}</option>)}
                          </select>
                        </label>
                        <label className="text-[10px] font-bold uppercase">Caja desde<input className={`${fieldClass} px-2 py-1.5 text-xs`} inputMode="numeric" value={item.boxFrom} onChange={(event) => patch(item.id, { boxFrom: event.target.value })} /></label>
                        <label className="text-[10px] font-bold uppercase">Caja hasta<input className={`${fieldClass} px-2 py-1.5 text-xs`} inputMode="numeric" value={item.boxTo} onChange={(event) => patch(item.id, { boxTo: event.target.value })} /></label>
                        <label className="text-[10px] font-bold uppercase">De (m)<input className={`${fieldClass} px-2 py-1.5 text-xs`} inputMode="decimal" value={item.fromDepth} onChange={(event) => patch(item.id, { fromDepth: event.target.value })} /></label>
                        <label className="text-[10px] font-bold uppercase">A (m)<input className={`${fieldClass} px-2 py-1.5 text-xs`} inputMode="decimal" value={item.toDepth} onChange={(event) => patch(item.id, { toDepth: event.target.value })} /></label>
                        <label className="col-span-2 text-[10px] font-bold uppercase">Fecha<input type="date" className={`${fieldClass} px-2 py-1.5 text-xs`} value={item.date} onChange={(event) => patch(item.id, { date: event.target.value })} /></label>
                      </div>
                      {item.issues.map((issue) => <p key={issue} className="flex items-start gap-1 text-[11px] text-amber-700"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{issue}</p>)}
                      {item.raw ? <details className="text-[10px] text-[var(--color-on-surface-variant)]"><summary>Lo que leyó el modelo</summary><p className="mt-1 break-words">{item.raw.join(" | ")}</p></details> : null}
                      <button type="button" className={secondaryButton} onClick={() => void downloadOne(item)}><Download size={14} /> Descargar recorte con título</button>
                    </>
                  ) : null}
                </div>
              </article>
            ))}
          </div>

          {unsaved.length ? (
            !confirming ? (
              <button type="button" className={primaryButton} disabled={!canSave || busy} onClick={() => setConfirming(true)}>
                <Save size={16} /> Guardar {unsaved.length} foto(s) en sus pozos
              </button>
            ) : (
              <div className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3">
                <p className="flex items-start gap-2 text-sm font-semibold">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                  Se guardarán {unsaved.length} foto(s) como fotos de cajas reales de los pozos, con su título, cajas, metros y fecha, firmadas con su nombre. Esto no es una simulación.
                </p>
                <div className="flex gap-2">
                  <button type="button" className={primaryButton} disabled={busy} onClick={() => void saveAll()}>{busy ? "Guardando…" : "Sí, guardar"}</button>
                  <button type="button" className={secondaryButton} onClick={() => setConfirming(false)}>Cancelar</button>
                </div>
              </div>
            )
          ) : null}
          {!canSave ? <p className="text-xs font-semibold text-amber-700">Su usuario no tiene permiso para agregar fotos.</p> : null}
        </section>
      ) : null}
    </div>
  );
}
