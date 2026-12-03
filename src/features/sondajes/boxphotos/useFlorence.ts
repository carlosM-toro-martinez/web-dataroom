import { useCallback, useEffect, useRef, useState } from "react";
import type { FlorenceIn, FlorenceOut } from "@/features/sondajes/boxphotos/florence.worker";
import type { Tile } from "@/features/sondajes/boxphotos/imageTools";

export const FLORENCE_ID = "onnx-community/Florence-2-base-ft";

// ¿Ya se descargó el lector de etiquetas en este equipo?
export async function isFlorenceCached() {
  try {
    if (typeof caches === "undefined") return false;
    const cache = await caches.open("transformers-cache");
    const keys = await cache.keys();
    return keys.some((request) => request.url.includes(FLORENCE_ID) && request.url.includes("decoder_model_merged"));
  } catch {
    return false;
  }
}

export type FlorenceStatus = "idle" | "loading" | "ready" | "reading" | "error";

export function useFlorence() {
  const workerRef = useRef<Worker | null>(null);
  const filesRef = useRef(new Map<string, { loaded: number; total: number; done: boolean }>());
  const pending = useRef<{ resolve: (value: { texts: string[]; ms: number }) => void; reject: (error: Error) => void } | null>(null);
  const [status, setStatus] = useState<FlorenceStatus>("idle");
  const [stage, setStage] = useState<"download" | "init">("download");
  const [progress, setProgress] = useState(0);
  const [downloadedMb, setDownloadedMb] = useState(0);
  const [device, setDevice] = useState<"wasm" | "webgpu" | null>(null);
  const [loadMs, setLoadMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => workerRef.current?.terminate(), []);

  const ensureWorker = useCallback(() => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker(new URL("./florence.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<FlorenceOut>) => {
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
        pending.current?.resolve({ texts: message.texts, ms: message.ms });
        pending.current = null;
      } else if (message.type === "error") {
        setError(message.message);
        setStatus((current) => (current === "reading" ? "ready" : "error"));
        pending.current?.reject(new Error(message.message));
        pending.current = null;
      }
    };
    worker.onerror = (event) => {
      setError(event.message || "El lector de fotos se detuvo.");
      setStatus("error");
    };
    workerRef.current = worker;
    return worker;
  }, []);

  const load = useCallback(
    (gpu: boolean) => {
      const worker = ensureWorker();
      filesRef.current.clear();
      setProgress(0);
      setDownloadedMb(0);
      setError(null);
      setStatus("loading");
      setStage("download");
      worker.postMessage({ type: "load", gpu } satisfies FlorenceIn);
    },
    [ensureWorker]
  );

  const read = useCallback(
    (tiles: Tile[]) =>
      new Promise<{ texts: string[]; ms: number }>((resolve, reject) => {
        const worker = workerRef.current;
        if (!worker) return reject(new Error("El lector no está cargado."));
        pending.current = { resolve, reject };
        setError(null);
        setStatus("reading");
        worker.postMessage({ type: "read", tiles } satisfies FlorenceIn);
      }),
    []
  );

  return { status, stage, progress, downloadedMb, device, loadMs, error, load, read };
}
