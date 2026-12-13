import { httpClient } from "@/shared/api/core/httpClient";
import { apiEndpoints } from "@/shared/api/endpoints";

const endpoints = apiEndpoints.sondajes;
const unwrap = (raw: unknown) => (raw && typeof raw === "object" && "data" in raw ? (raw as { data: unknown }).data : raw);

export type AnalysisHole = {
  id: string;
  code: string;
  status: string;
  // De dónde salieron las coordenadas: reporte geológico, ficha del pozo o lo programado.
  collarSource: "reporte" | "pozo" | "programada" | null;
  east: number | null;
  north: number | null;
  elevation: number | null;
  azimuth: number | null;
  dip: number | null;
  plannedEast: number | null;
  plannedNorth: number | null;
  plannedDepth: number | null;
  drilledDepth: number;
};

export type MineralEntry = { mineral?: string | null; pct?: string | number | null; style?: string | null };

export type AnalysisInterval = {
  holeId: string;
  fromDepth: number;
  toDepth: number;
  lithology: string | null;
  alteration1: string | null;
  alteration1Int: number | null;
  alteration2: string | null;
  alteration2Int: number | null;
  minerals: MineralEntry[] | null;
};

export type AnalysisData = {
  holes: AnalysisHole[];
  surveys: Array<{ holeId: string; depth: number; azimuth: number; dip: number }>;
  intervals: AnalysisInterval[];
};

export type HistoricHole = {
  id: string;
  code: string;
  east: number;
  north: number;
  depth: number;
  azimuth: number | null;
  dip: number | null;
  assayed: number;
  auMeters: number;
  agMeters: number;
  cuMeters: number;
  auMax: number | null;
  agMax: number | null;
  cuMax: number | null;
};

export async function getDrillingAnalysis() {
  return unwrap((await httpClient.get(endpoints.analysis, { timeout: 60_000 })).data) as AnalysisData;
}

export async function getHistoricDrilling() {
  return unwrap((await httpClient.get(endpoints.historic, { timeout: 60_000 })).data) as HistoricHole[];
}
