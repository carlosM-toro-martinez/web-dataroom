/// <reference lib="webworker" />
// Corre el modelo de voz en segundo plano para que la pantalla no se congele mientras transcribe.
import { env, pipeline } from "@huggingface/transformers";

type LoadMessage = { type: "load"; model: string; gpu: boolean };
type TranscribeMessage = { type: "transcribe"; audio: Float32Array };
export type WorkerIn = LoadMessage | TranscribeMessage;
export type WorkerOut =
  | { type: "progress"; file: string; loaded: number; total: number; status: string }
  | { type: "ready"; device: "wasm" | "webgpu"; ms: number }
  | { type: "result"; text: string; ms: number }
  | { type: "error"; message: string };

// El motor de cálculo se sirve desde el propio sistema (no desde un servicio externo).
const base = new URL(import.meta.env.BASE_URL, self.location.origin).href;
env.allowLocalModels = false;
env.backends.onnx.wasm!.wasmPaths = {
  mjs: `${base}ort/ort-wasm-simd-threaded.asyncify.js`,
  wasm: `${base}ort/ort-wasm-simd-threaded.asyncify.wasm`
};
// Sin aislamiento entre sitios no hay hilos múltiples: se usa uno solo.
env.backends.onnx.wasm!.numThreads = 1;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let transcriber: any = null;
const post = (message: WorkerOut) => self.postMessage(message);

// ¿De verdad hay GPU utilizable? El navegador puede anunciarla y luego no dar un adaptador.
async function gpuUsable() {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    return Boolean(gpu && (await gpu.requestAdapter()));
  } catch {
    return false;
  }
}

async function create(model: string, device: "wasm" | "webgpu") {
  const dtype = device === "webgpu" ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8";
  return pipeline("automatic-speech-recognition", model, {
    device,
    dtype: dtype as never,
    progress_callback: (data: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (data.file && data.total) post({ type: "progress", file: data.file, loaded: data.loaded ?? 0, total: data.total, status: data.status });
    }
  });
}

self.onmessage = async (event: MessageEvent<WorkerIn>) => {
  const message = event.data;
  try {
    if (message.type === "load") {
      const started = performance.now();
      let device: "wasm" | "webgpu" = message.gpu && (await gpuUsable()) ? "webgpu" : "wasm";
      try {
        transcriber = await create(message.model, device);
      } catch (error) {
        if (device !== "webgpu") throw error;
        // La aceleración por GPU es experimental: si falla, se sigue con el procesador.
        device = "wasm";
        transcriber = await create(message.model, device);
      }
      post({ type: "ready", device, ms: performance.now() - started });
    } else if (message.type === "transcribe") {
      if (!transcriber) throw new Error("El modelo aún no está cargado.");
      const started = performance.now();
      const output = await transcriber(message.audio, { language: "spanish", task: "transcribe", chunk_length_s: 30, stride_length_s: 5 });
      const text = Array.isArray(output) ? output.map((item: { text: string }) => item.text).join(" ") : (output as { text: string }).text;
      post({ type: "result", text: text.trim(), ms: performance.now() - started });
    }
  } catch (error) {
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
};
