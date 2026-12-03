// Copia el motor de ejecución de modelos (onnxruntime-web) a /public/ort para servirlo desde el propio sistema:
// así la prueba de voz no depende de ningún servicio externo para arrancar y puede funcionar sin conexión.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const from = resolve(root, "node_modules/onnxruntime-web/dist");
const to = resolve(root, "public/ort");
const files = ["ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"];

if (!existsSync(from)) {
  console.warn("copy-ort: onnxruntime-web no está instalado, se omite.");
  process.exit(0);
}
mkdirSync(to, { recursive: true });
for (const file of files) copyFileSync(resolve(from, file), resolve(to, file));
console.log(`copy-ort: ${files.length} archivos copiados a public/ort`);
