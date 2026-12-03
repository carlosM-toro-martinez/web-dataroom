import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkerIn, WorkerOut } from "@/features/sondajes/voice/whisper.worker";

export type VoiceModel = { id: string; name: string; hint: string; speed: string; size: string };
export const VOICE_MODELS: VoiceModel[] = [
  { id: "onnx-community/whisper-tiny", name: "Rápido", hint: "El más liviano y rápido. Entiende poco la jerga.", speed: "tiny", size: "≈ 42 MB" },
  { id: "onnx-community/whisper-base", name: "Equilibrado", hint: "Buen punto medio entre velocidad y acierto.", speed: "base", size: "≈ 76 MB" },
  { id: "onnx-community/whisper-small", name: "Preciso", hint: "El que mejor entiende, pero el más pesado y lento.", speed: "small", size: "≈ 240 MB" }
];

export type WhisperStatus = "idle" | "loading" | "ready" | "transcribing" | "error";

// ¿Ya se descargó este modelo en el teléfono? Se mira en el almacenamiento donde el motor guarda los archivos.
export async function isModelCached(modelId: string) {
  try {
    if (typeof caches === "undefined") return false;
    const cache = await caches.open("transformers-cache");
    const keys = await cache.keys();
    return keys.some((request) => request.url.includes(modelId) && request.url.endsWith(".onnx"));
  } catch {
    return false;
  }
}

export function useWhisper() {
  const workerRef = useRef<Worker | null>(null);
  const filesRef = useRef(new Map<string, { loaded: number; total: number; done: boolean }>());
  const pending = useRef<{ resolve: (value: { text: string; ms: number }) => void; reject: (error: Error) => void } | null>(null);
  const [status, setStatus] = useState<WhisperStatus>("idle");
  const [progress, setProgress] = useState(0);
  const [downloadedMb, setDownloadedMb] = useState(0);
  const [device, setDevice] = useState<"wasm" | "webgpu" | null>(null);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedModel, setLoadedModel] = useState<string | null>(null);
  // «download»: bajando archivos · «init»: ya se bajó todo y el teléfono está preparando el modelo (lo más lento).
  const [stage, setStage] = useState<"download" | "init">("download");

  useEffect(() => () => workerRef.current?.terminate(), []);

  const ensureWorker = useCallback(() => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(new URL("./whisper.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<WorkerOut>) => {
      const message = event.data;
      if (message.type === "progress") {
        filesRef.current.set(message.file, { loaded: message.loaded, total: message.total, done: message.status === "done" || message.loaded >= message.total });
        let loaded = 0;
        let total = 0;
        let pendingFiles = 0;
        for (const file of filesRef.current.values()) {
          loaded += file.loaded;
          total += file.total;
          if (!file.done) pendingFiles += 1;
        }
        setStage(pendingFiles === 0 ? "init" : "download");
        setProgress(total ? Math.min(100, (loaded / total) * 100) : 0);
        setDownloadedMb(loaded / 1_048_576);
      } else if (message.type === "ready") {
        setDevice(message.device);
        setLoadMs(message.ms);
        setProgress(100);
        setStatus("ready");
      } else if (message.type === "result") {
        setStatus("ready");
        pending.current?.resolve({ text: message.text, ms: message.ms });
        pending.current = null;
      } else if (message.type === "error") {
        setError(message.message);
        setStatus((current) => (current === "transcribing" ? "ready" : "error"));
        pending.current?.reject(new Error(message.message));
        pending.current = null;
      }
    };
    worker.onerror = (event) => {
      setError(event.message || "El proceso de voz se detuvo.");
      setStatus("error");
    };
    workerRef.current = worker;
    return worker;
  }, []);

  const load = useCallback(
    (model: string, gpu: boolean) => {
      const worker = ensureWorker();
      filesRef.current.clear();
      setProgress(0);
      setDownloadedMb(0);
      setError(null);
      setStatus("loading");
      setStage("download");
      setLoadedModel(model);
      worker.postMessage({ type: "load", model, gpu } satisfies WorkerIn);
    },
    [ensureWorker]
  );

  const transcribe = useCallback(
    (audio: Float32Array) =>
      new Promise<{ text: string; ms: number }>((resolve, reject) => {
        const worker = workerRef.current;
        if (!worker) return reject(new Error("El modelo no está cargado."));
        pending.current = { resolve, reject };
        setError(null);
        setStatus("transcribing");
        worker.postMessage({ type: "transcribe", audio } satisfies WorkerIn, [audio.buffer]);
      }),
    []
  );

  // Libera la memoria del modelo (útil en teléfonos justos).
  const unload = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setStatus("idle");
    setDevice(null);
    setLoadedModel(null);
    setProgress(0);
  }, []);

  return { status, stage, progress, downloadedMb, device, loadMs, error, loadedModel, load, transcribe, unload };
}
