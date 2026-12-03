// Recorte automático de la foto de cajas y preparación de los pedazos que lee el modelo.

export type Rect = { x: number; y: number; w: number; h: number };

export async function loadBitmap(file: Blob): Promise<ImageBitmap> {
  // «from-image» respeta la orientación que guardó la cámara.
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// Busca la zona de la foto que tiene la etiqueta blanca y las cajas azules, y deja fuera el suelo y los costados.
// Trabaja sobre una copia pequeña y devuelve el rectángulo en medidas de la foto original.
export function autoCrop(bitmap: ImageBitmap): { rect: Rect; changed: boolean } {
  const scale = 240 / Math.max(bitmap.width, bitmap.height);
  const w = Math.max(8, Math.round(bitmap.width * scale));
  const h = Math.max(8, Math.round(bitmap.height * scale));
  const canvas = canvasOf(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const rows = new Array<number>(h).fill(0);
  const cols = new Array<number>(w).fill(0);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      const blue = b > r + 25 && b >= g - 5; // las cajas
      const white = r > 165 && g > 165 && b > 165 && Math.max(r, g, b) - Math.min(r, g, b) < 40; // la etiqueta
      if (blue || white) {
        rows[y]! += 1;
        cols[x]! += 1;
      }
    }
  }
  const span = (counts: number[], size: number, min: number) => {
    const ok = counts.map((value) => value >= size * min);
    const first = ok.indexOf(true);
    const last = ok.lastIndexOf(true);
    return first < 0 ? null : [first, last] as const;
  };
  const ys = span(rows, w, 0.35);
  const xs = span(cols, h, 0.3);
  const full: Rect = { x: 0, y: 0, w: bitmap.width, h: bitmap.height };
  if (!ys || !xs) return { rect: full, changed: false };
  const pad = 0.012;
  const x0 = Math.max(0, xs[0] / w - pad);
  const x1 = Math.min(1, (xs[1] + 1) / w + pad);
  const y0 = Math.max(0, ys[0] / h - pad);
  const y1 = Math.min(1, (ys[1] + 1) / h + pad);
  const rect: Rect = { x: Math.round(x0 * bitmap.width), y: Math.round(y0 * bitmap.height), w: Math.round((x1 - x0) * bitmap.width), h: Math.round((y1 - y0) * bitmap.height) };
  const area = (rect.w * rect.h) / (bitmap.width * bitmap.height);
  // Si lo detectado es muy pequeño o casi todo, no se recorta: es mejor no tocar que cortar de más.
  if (area < 0.35 || area > 0.96) return { rect: full, changed: false };
  return { rect, changed: true };
}

export function cropToBlob(bitmap: ImageBitmap, rect: Rect, maxSide = 2400, quality = 0.9): Promise<Blob> {
  const scale = Math.min(1, maxSide / Math.max(rect.w, rect.h));
  const canvas = canvasOf(Math.round(rect.w * scale), Math.round(rect.h * scale));
  canvas.getContext("2d")!.drawImage(bitmap, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No se pudo recortar la imagen."))), "image/jpeg", quality));
}

export type Tile = { rgba: Uint8ClampedArray; size: number };

// Pedazos cuadrados (con fondo blanco alrededor, sin estirar) de la franja de arriba, donde está la etiqueta escrita a mano.
// Los 5 primeros son ventanas anchas que se traslapan (así cada dato aparece entero en alguna); el último es la fecha.
const TILE_SIZE = 768;
const TILE_SPECS: Array<{ x: number; y0: number; y1: number; w: number }> = [
  { x: 0.2, y0: 0, y1: 0.1, w: 0.3 },
  { x: 0.3, y0: 0, y1: 0.1, w: 0.3 },
  { x: 0.42, y0: 0, y1: 0.1, w: 0.3 },
  { x: 0.54, y0: 0, y1: 0.1, w: 0.3 },
  { x: 0.66, y0: 0, y1: 0.1, w: 0.3 },
  { x: 0.03, y0: 0.058, y1: 0.1, w: 0.23 }
];

export function labelTiles(bitmap: ImageBitmap, rect: Rect): Tile[] {
  return TILE_SPECS.map((spec) => {
    const sx = rect.x + spec.x * rect.w;
    const sy = rect.y + spec.y0 * rect.h;
    const sw = spec.w * rect.w;
    const sh = (spec.y1 - spec.y0) * rect.h;
    const canvas = canvasOf(TILE_SIZE, TILE_SIZE);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, TILE_SIZE, TILE_SIZE);
    const k = Math.min(TILE_SIZE / sw, TILE_SIZE / sh);
    const dw = sw * k;
    const dh = sh * k;
    ctx.drawImage(bitmap, sx, sy, sw, sh, (TILE_SIZE - dw) / 2, (TILE_SIZE - dh) / 2, dw, dh);
    return { rgba: ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data, size: TILE_SIZE };
  });
}
