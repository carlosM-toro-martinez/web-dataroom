/// <reference lib="webworker" />
// Lee en segundo plano el texto de los pedazos de la etiqueta con un modelo de imágenes (Florence-2), sin internet una vez descargado.
import { AutoProcessor, AutoTokenizer, env, Florence2ForConditionalGeneration, RawImage } from "@huggingface/transformers";

export type FlorenceIn = { type: "load"; gpu: boolean } | { type: "read"; tiles: Array<{ rgba: Uint8ClampedArray; size: number }> };
export type FlorenceOut =
  | { type: "progress"; file: string; loaded: number; total: number; status: string }
  | { type: "ready"; device: "wasm" | "webgpu"; ms: number }
  | { type: "result"; texts: string[]; ms: number }
  | { type: "error"; message: string };

export const FLORENCE_MODEL = "onnx-community/Florence-2-base-ft";

const base = new URL(import.meta.env.BASE_URL, self.location.origin).href;
env.allowLocalModels = false;
env.backends.onnx.wasm!.wasmPaths = {
  mjs: `${base}ort/ort-wasm-simd-threaded.asyncify.js`,
  wasm: `${base}ort/ort-wasm-simd-threaded.asyncify.wasm`
};
env.backends.onnx.wasm!.numThreads = 1;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let model: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let processor: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tokenizer: any = null;
const post = (message: FlorenceOut) => self.postMessage(message);

// ¿De verdad hay GPU utilizable? El navegador puede anunciarla y luego no dar un adaptador.
async function gpuUsable() {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
    return Boolean(gpu && (await gpu.requestAdapter()));
  } catch {
    return false;
  }
}

async function create(device: "wasm" | "webgpu") {
  const dtype = device === "webgpu" ? { embed_tokens: "fp16", vision_encoder: "fp16", encoder_model: "q4", decoder_model_merged: "q4" } : "q8";
  model = await Florence2ForConditionalGeneration.from_pretrained(FLORENCE_MODEL, {
    device,
    dtype: dtype as never,
    progress_callback: (data: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (data.file && data.total) post({ type: "progress", file: data.file, loaded: data.loaded ?? 0, total: data.total, status: data.status });
    }
  });
  processor = await AutoProcessor.from_pretrained(FLORENCE_MODEL);
  tokenizer = await AutoTokenizer.from_pretrained(FLORENCE_MODEL);
}

self.onmessage = async (event: MessageEvent<FlorenceIn>) => {
  const message = event.data;
  try {
    if (message.type === "load") {
      const started = performance.now();
      let device: "wasm" | "webgpu" = message.gpu && (await gpuUsable()) ? "webgpu" : "wasm";
      try {
        await create(device);
      } catch (error) {
        if (device !== "webgpu") throw error;
        device = "wasm";
        await create(device);
      }
      post({ type: "ready", device, ms: performance.now() - started });
    } else if (message.type === "read") {
      if (!model) throw new Error("El modelo aún no está cargado.");
      const started = performance.now();
      const texts: string[] = [];
      const prompts = processor.construct_prompts("<OCR>");
      const text = tokenizer(prompts);
      for (const tile of message.tiles) {
        const image = new RawImage(new Uint8ClampedArray(tile.rgba), tile.size, tile.size, 4).rgb();
        const inputs = await processor(image);
        const generated = await model.generate({ ...text, ...inputs, max_new_tokens: 40 });
        const decoded = tokenizer.batch_decode(generated, { skip_special_tokens: false })[0];
        const result = processor.post_process_generation(decoded, "<OCR>", image.size);
        texts.push(String(result["<OCR>"] ?? ""));
      }
      post({ type: "result", texts, ms: performance.now() - started });
    }
  } catch (error) {
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
};
