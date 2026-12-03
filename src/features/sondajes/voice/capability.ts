// ¿Aguanta este teléfono la transcripción sin internet? Se decide con lo que el propio navegador informa.
export type DeviceLevel = "ok" | "limited" | "unsupported";
export type DeviceCheck = {
  level: DeviceLevel;
  title: string;
  reasons: string[];
  info: { android: number | null; chrome: number | null; memoryGb: number | null; cores: number | null; webgpu: boolean; ios: boolean };
};

// Módulo mínimo de WebAssembly con una instrucción SIMD: si el navegador lo valida, tiene SIMD.
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

export function checkDevice(): DeviceCheck {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const android = /Android (\d+)/.exec(ua)?.[1];
  const chrome = /(?:Chrome|CriOS)\/(\d+)/.exec(ua)?.[1];
  const ios = /iPhone|iPad|iPod/.test(ua);
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const cores = navigator.hardwareConcurrency || null;
  const info = {
    android: android ? Number(android) : null,
    chrome: chrome ? Number(chrome) : null,
    memoryGb: memory ?? null,
    cores,
    webgpu: "gpu" in navigator,
    ios
  };
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (typeof WebAssembly === "undefined") blockers.push("Su navegador no soporta WebAssembly, que es lo que hace funcionar el reconocimiento de voz.");
  else if (!WebAssembly.validate(SIMD_PROBE)) blockers.push("Su navegador es antiguo: le falta una función de cálculo rápido (SIMD) que el reconocimiento necesita.");
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") blockers.push("No se puede usar el micrófono desde este navegador (o la página no es segura).");
  if (typeof AudioContext === "undefined" && !(window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) blockers.push("El navegador no puede procesar audio.");
  if (info.android !== null && info.android < 9) blockers.push(`Android ${info.android} es demasiado antiguo (se necesita Android 9 o superior).`);
  if (info.chrome !== null && info.chrome < 100) blockers.push(`Chrome ${info.chrome} es demasiado antiguo (se necesita la versión 100 o superior). Actualícelo desde Play Store.`);
  if (memory !== undefined && memory <= 1) blockers.push("El teléfono tiene muy poca memoria (1 GB o menos).");

  if (!blockers.length) {
    if (memory !== undefined && memory <= 2) warnings.push("El teléfono tiene poca memoria (2 GB): use solo el modelo Rápido.");
    if (cores !== null && cores < 4) warnings.push(`El procesador tiene pocos núcleos (${cores}): la transcripción puede ser lenta.`);
    if (ios) warnings.push("Esta prueba está pensada para Android. En iPhone puede no funcionar o cerrarse por falta de memoria.");
  }

  const level: DeviceLevel = blockers.length ? "unsupported" : warnings.length ? "limited" : "ok";
  const title =
    level === "unsupported"
      ? "Este teléfono es demasiado antiguo para transcribir la voz sin internet"
      : level === "limited"
        ? "Este teléfono puede hacerlo, pero con limitaciones"
        : "Este teléfono es compatible";
  return { level, title, reasons: blockers.length ? blockers : warnings, info };
}
