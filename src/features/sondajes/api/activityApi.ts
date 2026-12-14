import { httpClient } from "@/shared/api/core/httpClient";
import { apiEndpoints } from "@/shared/api/endpoints";

const endpoints = apiEndpoints.sondajes;

function list<T>(raw: unknown): T[] {
  const data = raw && typeof raw === "object" && "data" in raw ? (raw as { data: unknown }).data : raw;
  return Array.isArray(data) ? (data as T[]) : [];
}

export type DrillingActivity = {
  table: string;
  holeId: string | null;
  holeCode: string | null;
  // Nombre del registro (programa, persona, equipo…) cuando el cambio no es de un pozo.
  label: string | null;
  actorId: number | null;
  actorName: string | null;
  at: string;
  // Número en la bitácora: sirve para saber qué es nuevo.
  seq: number;
  inserted: number;
  updated: number;
  deleted: number;
  depthBefore: number | null;
  depthAfter: number | null;
};

export type HoleProgress = {
  holeId: string;
  code: string;
  status: string;
  drilled: number;
  realDepth: number | null;
  realDepthAt: string | null;
  realDepthBy: string | null;
  shiftDepth: number;
  logged: number;
  geologyDepth: number;
  lastLoggedAt: string | null;
};

export async function getDrillingActivity() {
  return list<DrillingActivity>((await httpClient.get(endpoints.activity)).data);
}

export async function setRealDepth(holeId: string, depth: number | null) {
  await httpClient.patch(endpoints.realDepth(holeId), { depth });
}

export async function getDrillingProgress() {
  return list<HoleProgress>((await httpClient.get(endpoints.progress)).data);
}
