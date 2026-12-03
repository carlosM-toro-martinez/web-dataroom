// Copia el motor de ejecución de modelos (onnxruntime-web) a /public/ort para servirlo desde el propio sistema:
// así la prueba de voz no depende de ningún servicio externo para arrancar y puede funcionar sin conexión.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const from = resolve(root, "node_modules/onnxruntime-web/dist");
const to = resolve(root, "public/ort");
// El cargador va como .js (no .mjs): el servidor web entrega .js con el tipo de contenido que el navegador exige.
const files = [["ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.js"], ["ort-wasm-simd-threaded.asyncify.wasm", "ort-wasm-simd-threaded.asyncify.wasm"]];

if (!existsSync(from)) {
  console.warn("copy-ort: onnxruntime-web no está instalado, se omite.");
  process.exit(0);
}
mkdirSync(to, { recursive: true });
for (const [source, target] of files) copyFileSync(resolve(from, source), resolve(to, target));
console.log(`copy-ort: ${files.length} archivos copiados a public/ort`);
