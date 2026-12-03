import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, Download, Loader2, Mic, Square, Wifi, WifiOff, Zap } from "lucide-react";
import { InternalHeader } from "@/shared/ui/InternalHeader";
import { panelClass, primaryButton, secondaryButton, fieldClass } from "@/features/sondajes/components/ui";
import { checkDevice, type DeviceCheck } from "@/features/sondajes/voice/capability";
import { Recorder, toModelAudio, type Recording } from "@/features/sondajes/voice/audio";
import { correctWithGlossary } from "@/features/sondajes/voice/glossary";
import { parseLog } from "@/features/sondajes/voice/parseLog";
import { VOICE_MODELS, isModelCached, useWhisper } from "@/features/sondajes/voice/useWhisper";

const EXAMPLE =
  "De cero a tres metros relleno. De tres a seis metros toba lítica, argilización moderada, pirita diseminada dos por ciento, especularita en vetillas. De seis a nueve metros toba cristalina, silicificación fuerte, falla a cuarenta y cinco grados.";

const seconds = (value: number) => `${value.toFixed(1).replace(".", ",")} s`;
const download = (name: string, blob: Blob) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

export function VoiceTestPage() {
  const device = useMemo<DeviceCheck>(() => checkDevice(), []);
  const online = useOnline();
  const whisper = useWhisper();
  const [force, setForce] = useState(false);
  const [modelId, setModelId] = useState(device.level === "limited" || (device.info.memoryGb ?? 8) <= 2 ? VOICE_MODELS[0]!.id : VOICE_MODELS[1]!.id);
  const [gpu, setGpu] = useState(false);
  const [noiseFilter, setNoiseFilter] = useState(false);
  const [cached, setCached] = useState<Record<string, boolean>>({});
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [audio, setAudio] = useState<Recording | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [raw, setRaw] = useState("");
  const [timing, setTiming] = useState<{ audioSeconds: number; ms: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Grabación que espera al modelo: se transcribe sola en cuanto el modelo esté listo.
  const [pendingAudio, setPendingAudio] = useState<Recording | null>(null);
  const autoLoaded = useRef(false);
  const recorder = useRef<Recorder | null>(null);
  const blocked = device.level === "unsupported" && !force;

  useEffect(() => {
    void Promise.all(VOICE_MODELS.map(async (model) => [model.id, await isModelCached(model.id)] as const)).then((entries) => setCached(Object.fromEntries(entries)));
  }, [whisper.status]);

  // Si el modelo ya está guardado en el teléfono, se carga solo al entrar (descargado no es lo mismo que cargado).
  useEffect(() => {
    if (device.level === "unsupported" && !force) return;
    if (autoLoaded.current || whisper.status !== "idle") return;
    const order = [VOICE_MODELS[1]!, VOICE_MODELS[2]!, VOICE_MODELS[0]!];
    const saved = cached[modelId] ? VOICE_MODELS.find((model) => model.id === modelId) : order.find((model) => cached[model.id]);
    if (!saved) return;
    autoLoaded.current = true;
    setModelId(saved.id);
    whisper.load(saved.id, gpu);
  }, [cached, modelId, whisper.status, device.level, force]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pide al navegador que no borre el modelo guardado si el teléfono se queda sin espacio.
  useEffect(() => {
    if (whisper.status === "ready") void navigator.storage?.persist?.().catch(() => undefined);
  }, [whisper.status]);

  useEffect(() => {
    if (!pendingAudio || whisper.status !== "ready") return;
    const waiting = pendingAudio;
    setPendingAudio(null);
    setMessage(null);
    void run(waiting);
  }, [pendingAudio, whisper.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!recording) return undefined;
    const timer = window.setInterval(() => {
      setLevel(recorder.current?.level() ?? 0);
      setElapsed(recorder.current?.elapsed() ?? 0);
    }, 120);
    return () => window.clearInterval(timer);
  }, [recording]);

  // Segundos desde que empezó a preparar el modelo: en un teléfono puede tardar, y así se ve que sigue trabajando.
  const [loadingSeconds, setLoadingSeconds] = useState(0);
  useEffect(() => {
    if (whisper.status !== "loading") {
      setLoadingSeconds(0);
      return undefined;
    }
    const started = Date.now();
    const timer = window.setInterval(() => setLoadingSeconds(Math.round((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [whisper.status]);

  useEffect(() => () => recorder.current?.cancel(), []);
  useEffect(() => {
    if (!audio) return undefined;
    const url = URL.createObjectURL(audio.blob);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [audio]);

  const corrected = useMemo(() => correctWithGlossary(raw), [raw]);
  const preview = useMemo(() => parseLog(corrected.text), [corrected.text]);
  const modelReady = whisper.status === "ready" || whisper.status === "transcribing";
  const selected = VOICE_MODELS.find((model) => model.id === modelId)!;

  async function start() {
    setMessage(null);
    try {
      recorder.current = new Recorder();
      await recorder.current.start(noiseFilter);
      setAudio(null);
      setTiming(null);
      setRecording(true);
    } catch (error) {
      recorder.current?.cancel();
      const denied = error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
      setMessage(denied ? "No se pudo usar el micrófono: dé el permiso en el candado de la barra del navegador." : "No se pudo iniciar la grabación en este teléfono.");
    }
  }

  async function stop() {
    if (!recorder.current) return;
    setRecording(false);
    setLevel(0);
    try {
      const result = await recorder.current.stop();
      setAudio(result);
      if (whisper.status === "ready") {
        await run(result);
      } else if (whisper.status === "loading") {
        setPendingAudio(result);
        setMessage("El modelo se está cargando. Su grabación se transcribirá sola apenas termine.");
      } else if (cached[modelId] || whisper.loadedModel) {
        setPendingAudio(result);
        setMessage("Cargando el modelo guardado en el teléfono… su grabación se transcribirá sola.");
        whisper.load(modelId, gpu);
      } else {
        setPendingAudio(result);
        setMessage("Todavía no hay un modelo descargado en este teléfono. Toque «Descargar y preparar» (paso 1): su grabación queda guardada y se transcribe sola al terminar la descarga.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo terminar la grabación.");
    }
  }

  async function run(source: Recording | null = audio) {
    if (!source) return;
    setMessage(null);
    try {
      const samples = await toModelAudio(source.blob);
      const result = await whisper.transcribe(samples);
      setRaw(result.text);
      setTiming({ audioSeconds: source.seconds, ms: result.ms });
    } catch (error) {
      setMessage(error instanceof Error ? `No se pudo transcribir: ${error.message}` : "No se pudo transcribir.");
    }
  }

  const factor = timing ? timing.ms / 1000 / Math.max(0.1, timing.audioSeconds) : null;

  return (
    <div className="space-y-6">
      <InternalHeader
        eyebrow="Sondajes · Experimental"
        title="Prueba de voz para logueo"
        description="Hable y el teléfono escribe lo que dice, sin internet. Es una prueba: no se guarda nada en el servidor."
      />

      {/* 1. El teléfono */}
      <section className={`${panelClass} space-y-2 p-4`}>
        <div className="flex flex-wrap items-center gap-2">
          {device.level === "ok" ? <CheckCircle2 className="text-emerald-600" size={20} /> : <AlertTriangle className={device.level === "unsupported" ? "text-rose-600" : "text-amber-600"} size={20} />}
          <h2 className="text-base font-extrabold">{device.title}</h2>
          <span className={`ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${online ? "bg-emerald-500/15 text-emerald-600" : "bg-amber-500/15 text-amber-600"}`}>
            {online ? <Wifi size={13} /> : <WifiOff size={13} />}
            {online ? "Con internet" : "Sin internet"}
          </span>
        </div>
        {device.reasons.length ? (
          <ul className={`list-disc space-y-1 pl-5 text-sm ${device.level === "unsupported" ? "text-rose-600" : "text-amber-700"}`}>
            {device.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : null}
        {device.level === "unsupported" ? (
          <div className="rounded-xl bg-rose-500/10 p-3 text-sm">
            <p className="font-semibold">Con este teléfono no se puede transcribir la voz sin internet. Pruebe con un teléfono Android más reciente o actualice Chrome.</p>
            {!force ? (
              <button type="button" className={`${secondaryButton} mt-2`} onClick={() => setForce(true)}>
                Probar de todos modos
              </button>
            ) : (
              <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">Se permitió probar de todos modos: puede fallar o cerrarse.</p>
            )}
          </div>
        ) : null}
        <p className="text-xs text-[var(--color-on-surface-variant)]">
          Android {device.info.android ?? "—"} · Chrome {device.info.chrome ?? "—"} · memoria {device.info.memoryGb ? `${device.info.memoryGb} GB` : "—"} · {device.info.cores ?? "—"} núcleos
          {device.info.webgpu ? " · GPU disponible" : ""}
        </p>
      </section>

      {/* 2. Modelo */}
      <section className={`${panelClass} space-y-3 p-4 ${blocked ? "pointer-events-none opacity-50" : ""}`}>
        <h2 className="text-base font-extrabold">1 · Preparar el modelo de voz</h2>
        <p className="text-xs text-[var(--color-on-surface-variant)]">
          Se descarga una sola vez (use Wi-Fi): el modelo elegido más el motor de cálculo (≈ 26 MB). Después queda guardado en el teléfono y funciona sin internet.
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          {VOICE_MODELS.map((model) => (
            <button
              key={model.id}
              type="button"
              disabled={whisper.status === "loading" || whisper.status === "transcribing"}
              onClick={() => setModelId(model.id)}
              className={`rounded-xl border p-3 text-left transition ${modelId === model.id ? "border-[var(--color-primary)] bg-[color-mix(in_srgb,var(--color-primary)_10%,transparent)]" : "border-[var(--color-border-soft)]"}`}
            >
              <span className="flex items-center justify-between text-sm font-extrabold">
                {model.name}
                {cached[model.id] ? <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-600">Ya descargado</span> : <span className="text-[11px] font-semibold text-[var(--color-on-surface-variant)]">{model.size}</span>}
              </span>
              <span className="mt-1 block text-xs text-[var(--color-on-surface-variant)]">{model.hint}</span>
            </button>
          ))}
        </div>
        {device.info.webgpu ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={gpu} onChange={(event) => setGpu(event.target.checked)} disabled={whisper.status === "loading"} />
            <Zap size={14} /> Usar la GPU del teléfono (experimental, puede ser más rápido)
          </label>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={primaryButton}
            disabled={whisper.status === "loading" || whisper.status === "transcribing" || (whisper.status === "ready" && whisper.loadedModel === modelId)}
            onClick={() => whisper.load(modelId, gpu)}
          >
            {whisper.status === "loading" ? <Loader2 className="animate-spin" size={16} /> : <Download size={16} />}
            {whisper.status === "loading" ? "Preparando…" : cached[modelId] ? "Cargar modelo" : "Descargar y preparar"}
          </button>
          {whisper.status === "ready" && whisper.loadedModel === modelId ? (
            <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-600">
              <CheckCircle2 size={16} /> Listo ({selected.name}, {whisper.device === "webgpu" ? "GPU" : "procesador"}) · cargó en {seconds((whisper.loadMs ?? 0) / 1000)}
            </span>
          ) : null}
        </div>
        {whisper.status === "loading" ? (
          <div className="space-y-1.5">
            <div className="h-2 overflow-hidden rounded-full bg-[var(--color-surface-container-high)]">
              <div className={`h-full bg-[var(--color-primary)] transition-all ${whisper.stage === "init" ? "animate-pulse" : ""}`} style={{ width: `${whisper.stage === "init" ? 100 : whisper.progress}%` }} />
            </div>
            <p className="text-sm font-semibold">
              {whisper.stage === "download"
                ? `1/2 · Descargando… ${whisper.progress.toFixed(0)} % (${whisper.downloadedMb.toFixed(0)} MB)`
                : "2/2 · Iniciando el modelo en el teléfono… (es la parte más lenta; no cierre ni cambie de página)"}
              <span className="ml-2 font-normal text-[var(--color-on-surface-variant)]">{loadingSeconds} s</span>
            </p>
            {whisper.stage === "init" && loadingSeconds > 60 ? (
              <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-700">
                En algunos teléfonos esto tarda de 1 a 3 minutos la primera vez. {loadingSeconds > 180 ? "Si ya pasó de 3 minutos: recargue la página, desmarque «Usar la GPU» y pruebe el modelo Rápido." : "Siga esperando."}
              </p>
            ) : null}
          </div>
        ) : null}
        {whisper.error ? <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-600">{whisper.error}</p> : null}
      </section>

      {/* 3. Hablar */}
      <section className={`${panelClass} space-y-3 p-4 ${blocked ? "pointer-events-none opacity-50" : ""}`}>
        <h2 className="flex flex-wrap items-center gap-2 text-base font-extrabold">
          2 · Hablar
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${modelReady ? "bg-emerald-500/15 text-emerald-600" : whisper.status === "loading" ? "bg-sky-500/15 text-sky-600" : "bg-amber-500/15 text-amber-700"}`}
          >
            {modelReady ? "Modelo listo" : whisper.status === "loading" ? "Cargando el modelo…" : cached[modelId] ? "Modelo guardado, sin cargar" : "Modelo sin descargar"}
          </span>
        </h2>
        <p className="rounded-xl bg-[var(--color-surface-container-high)] p-3 text-xs text-[var(--color-on-surface-variant)]">
          <b>Ejemplo de cómo dictar:</b> {EXAMPLE}
        </p>
        <p className="text-xs text-[var(--color-on-surface-variant)]">
          Toque <b>Grabar</b>, espere <b>medio segundo</b> y hable cerca del micrófono. Así no se pierde la primera letra de la primera palabra.
        </p>
        <label className="flex items-start gap-2 text-xs text-[var(--color-on-surface-variant)]">
          <input type="checkbox" className="mt-0.5" checked={noiseFilter} onChange={(event) => setNoiseFilter(event.target.checked)} disabled={recording} />
          <span>Usar el filtro de ruido del teléfono (ayuda con ruido fuerte, pero puede comerse letras suaves como la «t»). Pruebe con y sin filtro.</span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          {!recording ? (
            <button type="button" className={`${primaryButton} px-6 py-3 text-base`} onClick={() => void start()} disabled={whisper.status === "transcribing"}>
              <Mic size={18} /> Grabar
            </button>
          ) : (
            <button type="button" className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-6 py-3 text-base font-semibold text-white" onClick={() => void stop()}>
              <Square size={16} /> Detener ({seconds(elapsed)})
            </button>
          )}
          {recording ? (
            <div className="h-3 w-40 overflow-hidden rounded-full bg-[var(--color-surface-container-high)]" aria-label="Volumen del micrófono">
              <div className="h-full bg-emerald-500 transition-all" style={{ width: `${Math.max(4, level * 100)}%` }} />
            </div>
          ) : null}
          {!modelReady && !audio && whisper.status !== "loading" ? <span className="text-xs text-[var(--color-on-surface-variant)]">Si el modelo aún no está listo, igual puede grabar: se transcribe sola apenas esté.</span> : null}
        </div>
        {audio && audioUrl ? (
          <div className="flex flex-wrap items-center gap-2">
            <audio controls src={audioUrl} className="h-10 max-w-full" />
            <button type="button" className={secondaryButton} onClick={() => void run()} disabled={!modelReady || whisper.status === "transcribing"}>
              Transcribir de nuevo
            </button>
            <button type="button" className={secondaryButton} onClick={() => download(`prueba-voz-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${audio.mimeType.includes("mp4") ? "m4a" : "webm"}`, audio.blob)}>
              <Download size={15} /> Audio
            </button>
          </div>
        ) : null}
        {whisper.status === "transcribing" ? (
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Loader2 className="animate-spin" size={16} /> Transcribiendo en el teléfono… puede tardar según el modelo.
          </p>
        ) : null}
        {message ? <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-700">{message}</p> : null}
        {whisper.error && pendingAudio ? <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-600">No se pudo preparar el modelo: {whisper.error}</p> : null}
      </section>

      {/* 4. Resultado */}
      <section className={`${panelClass} space-y-3 p-4`}>
        <h2 className="text-base font-extrabold">3 · Lo que entendió</h2>
        <p className="text-xs text-[var(--color-on-surface-variant)]">Puede corregir el texto a mano: el glosario y la vista previa se actualizan solos. También puede pegar un texto para probar.</p>
        <textarea className={`${fieldClass} min-h-[110px] resize-y`} value={raw} onChange={(event) => setRaw(event.target.value)} placeholder="Aquí aparece lo que entendió del audio…" />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryButton} onClick={() => setRaw(EXAMPLE)}>
            Usar el texto de ejemplo
          </button>
          <button type="button" className={secondaryButton} disabled={!raw} onClick={() => void navigator.clipboard?.writeText(raw)}>
            <Copy size={15} /> Copiar
          </button>
          <button type="button" className={secondaryButton} disabled={!raw} onClick={() => download("prueba-voz.txt", new Blob([raw], { type: "text/plain;charset=utf-8" }))}>
            <Download size={15} /> Texto
          </button>
        </div>
        {timing ? (
          <p className="text-xs text-[var(--color-on-surface-variant)]">
            Audio de {seconds(timing.audioSeconds)} · transcribió en {seconds(timing.ms / 1000)}
            {factor ? ` (${factor <= 1 ? `${(1 / factor).toFixed(1).replace(".", ",")} veces más rápido que su voz` : `${factor.toFixed(1).replace(".", ",")} veces más lento que su voz`})` : ""}
          </p>
        ) : null}

        {corrected.corrections.length ? (
          <div className="rounded-xl bg-sky-500/10 p-3 text-sm">
            <p className="font-bold">Corregido con el glosario geológico</p>
            <p className="mt-1">{corrected.text}</p>
            <p className="mt-1 text-xs text-[var(--color-on-surface-variant)]">
              {corrected.corrections.map((item) => `${item.from} → ${item.to}`).join(" · ")}
            </p>
          </div>
        ) : null}
      </section>

      <section className={`${panelClass} space-y-3 p-4`}>
        <h2 className="text-base font-extrabold">4 · Vista previa del logueo (experimental)</h2>
        <p className="text-xs text-[var(--color-on-surface-variant)]">
          Así se ordenaría lo dictado en las filas del logueo. Solo se muestra lo que se dijo: no se inventa ningún dato y no se guarda nada.
        </p>
        {preview.warnings.length ? (
          <ul className="list-disc space-y-1 rounded-xl bg-amber-500/10 py-2 pl-7 pr-3 text-xs text-amber-700">
            {preview.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
        {preview.rows.length ? (
          <div className="overflow-x-auto rounded-xl border border-[var(--color-border-soft)]">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-[var(--color-surface-container-high)] text-[10px] uppercase tracking-wider text-[var(--color-on-surface-variant)]">
                <tr>
                  <th className="px-3 py-2">Desde</th>
                  <th className="px-3 py-2">Hasta</th>
                  <th className="px-3 py-2">Litología</th>
                  <th className="px-3 py-2">Alteración 1</th>
                  <th className="px-3 py-2">Alteración 2</th>
                  <th className="px-3 py-2">Minerales</th>
                  <th className="px-3 py-2">Textura / estructura</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row, index) => (
                  <tr key={index} className="border-t border-[var(--color-border-soft)] align-top">
                    <td className="px-3 py-2 font-mono">{row.fromDepth ?? "—"}</td>
                    <td className="px-3 py-2 font-mono">{row.toDepth ?? "—"}</td>
                    <td className="px-3 py-2">{row.lithology ? <><b>{row.lithology.code}</b> · {row.lithology.label}</> : "—"}</td>
                    <td className="px-3 py-2">{row.alteration1 ? <><b>{row.alteration1.term.code}</b>{row.alteration1.intensity ? ` · int. ${row.alteration1.intensity}` : ""}</> : "—"}</td>
                    <td className="px-3 py-2">{row.alteration2 ? <><b>{row.alteration2.term.code}</b>{row.alteration2.intensity ? ` · int. ${row.alteration2.intensity}` : ""}</> : "—"}</td>
                    <td className="px-3 py-2">
                      {row.minerals.length ? row.minerals.map((mineral) => `${mineral.code}${mineral.pct ? (mineral.pct === "tr" ? " trazas" : ` ${mineral.pct}%`) : ""}${mineral.style ? ` ${mineral.style}` : ""}`).join(", ") : "—"}
                    </td>
                    <td className="px-3 py-2">
                      {[row.texture?.code, row.support?.code, ...row.structures.map((s) => `${s.code}${s.angle ? ` ${s.angle}°` : ""}`)].filter(Boolean).join(", ") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-[var(--color-on-surface-variant)]">Cuando haya texto aparecerán aquí las filas.</p>
        )}
      </section>
    </div>
  );
}
