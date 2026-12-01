import { httpClient } from "@/shared/api/core/httpClient";
import { apiEndpoints } from "@/shared/api/endpoints";

const endpoints = apiEndpoints.sondajes;

function unwrap(raw: unknown) {
  return raw && typeof raw === "object" && "data" in raw ? (raw as { data: unknown }).data : raw;
}

// ─── Bitácora del pozo: cambios y decisiones ─────────────────────────────────
export const HOLE_NOTE_CATEGORIES = [
  { value: "DEPTH", label: "Profundidad", hint: "Se perforó más o menos de lo estimado" },
  { value: "TRAJECTORY", label: "Trayectoria", hint: "Cambio de azimut o inclinación" },
  { value: "LOCATION", label: "Ubicación", hint: "Se movió la plataforma o el collar" },
  { value: "EQUIPMENT", label: "Equipo y método", hint: "Diámetro, método, máquina, revestimiento" },
  { value: "GEOLOGY", label: "Geología", hint: "Hallazgos que motivaron un cambio" },
  { value: "SAMPLING", label: "Muestreo", hint: "Cambios en cómo se toman o envían muestras" },
  { value: "SCHEDULE", label: "Programa y plazos", hint: "Pausas, prioridades, reprogramación" },
  { value: "OTHER", label: "Otro", hint: "Cualquier otra decisión" }
] as const;

export type HoleNoteCategory = (typeof HOLE_NOTE_CATEGORIES)[number]["value"];

export type HoleNote = {
  id: string;
  holeId: string;
  holeCode: string;
  date: string;
  category: HoleNoteCategory;
  title: string;
  change: string;
  reason: string;
  previousValue: string | null;
  newValue: string | null;
  atDepth: number | null;
  decidedBy: string | null;
  createdAt: string;
  updatedAt: string;
  createdByName: string | null;
  // Nota que justifica una observación del sistema.
  observationKey: string | null;
  // true: la registró el sistema al cambiar un dato protegido; no se edita ni se elimina.
  automatic: boolean;
  updatedByName: string | null;
};

export type HoleNotePayload = {
  date: string;
  category: HoleNoteCategory;
  title: string;
  change: string;
  reason: string;
  previousValue: string | null;
  newValue: string | null;
  atDepth: number | null;
  decidedBy: string | null;
};

export async function getHoleNotes(holeId?: string) {
  const response = await httpClient.get(endpoints.holeNotes, { params: holeId ? { holeId } : undefined });
  const data = unwrap(response.data);
  return Array.isArray(data) ? (data as HoleNote[]) : [];
}

export async function createHoleNote(holeId: string, payload: HoleNotePayload & { observationKey?: string }) {
  const response = await httpClient.post(endpoints.holeNotesByHole(holeId), payload);
  return unwrap(response.data) as HoleNote;
}

export async function updateHoleNote(id: string, payload: Partial<HoleNotePayload>) {
  const response = await httpClient.patch(endpoints.holeNoteById(id), payload);
  return unwrap(response.data) as HoleNote;
}

export async function deleteHoleNote(id: string) {
  await httpClient.delete(endpoints.holeNoteById(id));
}
