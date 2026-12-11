import { ApiError } from "@/shared/api/core/apiError";
import { elementKey } from "@/features/exploraciones/lib/elementKey";
import {
  createInteriorArea,
  createInteriorLabor,
  createInteriorLaboratory,
  createInteriorLevel,
  createInteriorObjective,
  createInteriorSampleWithResults,
  createSharedElement,
  createSurfaceArea,
  createSurfaceLabor,
  createSurfaceLaboratory,
  createSurfaceLevel,
  createSurfaceObjective,
  createSurfaceSampleWithResults,
  reportSyncFailures,
  updateInteriorSampleWithResults,
  updateSurfaceSampleWithResults
} from "@/features/exploraciones/api/proposalSamplesApi";
import {
  getCatalogActions,
  getPendingProposalActions,
  getProposalCatalogs,
  getSyncedCatalogIdPairs,
  markSeedProposalCatalogActionsAsSynced,
  markProposalActionAsSynced,
  markProposalActionSyncError,
  markProposalCatalogAsSynced,
  markProposalSampleAsSynced,
  markProposalSampleSyncError,
  type OfflineProposalAction,
  type OfflineProposalCatalog,
  type ProposalEntity,
  type ProposalPayload
} from "@/features/exploraciones/db/exploracionesDb";
import type {
  InteriorSampleWithResultsPayload,
  SampleCategory,
  SamplePriority,
  SampleResultPayload,
  SurfaceSampleWithResultsPayload
} from "@/features/exploraciones/model/proposalSamples.schema";

export interface SyncProposalSamplesResult {
  total: number;
  synced: number;
  failed: number;
  sampleTotal: number;
  sampleSynced: number;
  sampleFailed: number;
  catalogTotal: number;
  catalogSynced: number;
  catalogFailed: number;
  sampleErrors: string[];
}

export interface SyncProposalSamplesOptions {
  retryFailed?: boolean;
}

function isConnectivityIssue(error: unknown) {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (error instanceof ApiError) {
    if (!error.statusCode) return true;
    if (error.message.toLowerCase().includes("no se pudo conectar")) return true;
  }
  return false;
}

// Motivo real del fallo: lo que respondio el servidor, el codigo HTTP y el paso donde ocurrio.
function describeDetails(details: unknown) {
  if (!details || typeof details !== "object") return "";
  const data = details as Record<string, unknown>;
  const extra = data.issues ?? data.errors ?? data.details ?? data.fields;
  if (!extra) return "";
  try {
    const text = JSON.stringify(extra);
    return text.length > 240 ? `${text.slice(0, 240)}...` : text;
  } catch {
    return "";
  }
}

function toErrorMessage(error: unknown, step?: string) {
  const where = step ? ` (paso: ${step})` : "";
  if (error instanceof ApiError) {
    const status = error.statusCode ? ` [HTTP ${error.statusCode}]` : "";
    const details = describeDetails(error.details);
    return `${error.message}${status}${details ? ` Detalle: ${details}` : ""}${where}`;
  }
  if (error instanceof Error) return `${error.message}${where}`;
  return `Error desconocido al sincronizar exploraciones.${where}`;
}

function normalizeCatalogText(value?: unknown) {
  return typeof value === "string"
    ? value
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
    : "";
}

function sameCatalogValue(left?: unknown, right?: unknown) {
  const normalizedLeft = normalizeCatalogText(left);
  const normalizedRight = normalizeCatalogText(right);
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
}

function resolveId(value: unknown, idMap: Map<string, string>) {
  return typeof value === "string" && idMap.has(value) ? idMap.get(value) : value;
}

function resolvePayloadIds(payload: ProposalPayload, idMap: Map<string, string>): ProposalPayload {
  if (!payload || typeof payload !== "object") return payload;
  const source = payload as Record<string, unknown>;
  const next: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(source)) {
    if (Array.isArray(value)) {
      next[key] = value.map((item) =>
        item && typeof item === "object"
          ? resolvePayloadIds(item as ProposalPayload, idMap)
          : resolveId(item, idMap)
      );
      continue;
    }

    if (value && typeof value === "object") {
      next[key] = resolvePayloadIds(value as ProposalPayload, idMap);
      continue;
    }

    next[key] = key.endsWith("Id") ? resolveId(value, idMap) : value;
  }

  return next as ProposalPayload;
}

const localIdPrefixes = [
  "seed-",
  "element-",
  "interior-area-",
  "interior-level-",
  "interior-labor-",
  "interior-objective-",
  "interior-laboratory-",
  "surface-area-",
  "surface-level-",
  "surface-labor-",
  "surface-objective-",
  "surface-laboratory-"
];

function isLocalOnlyId(value: unknown) {
  return (
    typeof value === "string" &&
    (value.includes("-local-") || localIdPrefixes.some((prefix) => value.startsWith(prefix)))
  );
}

function getFieldLabel(field: string) {
  const labels: Record<string, string> = {
    elementId: "elemento",
    interiorAreaId: "area",
    interiorLevelId: "nivel",
    interiorLaborId: "labor",
    interiorObjectiveId: "objetivo",
    interiorLaboratoryId: "laboratorio",
    surfaceAreaId: "area",
    surfaceLevelId: "nivel",
    surfaceLaborId: "labor",
    surfaceObjectiveId: "objetivo",
    surfaceLaboratoryId: "laboratorio"
  };
  return labels[field] ?? field;
}

function findUnresolvedLocalId(payload: unknown): string | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const unresolved = findUnresolvedLocalId(item);
      if (unresolved) return unresolved;
    }
    return undefined;
  }

  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (key.endsWith("Id") && isLocalOnlyId(value)) return getFieldLabel(key);
    const unresolved = findUnresolvedLocalId(value);
    if (unresolved) return unresolved;
  }

  return undefined;
}

function collectLocalIds(payload: unknown, localIds = new Set<string>()) {
  if (!payload || typeof payload !== "object") return localIds;
  if (Array.isArray(payload)) {
    payload.forEach((item) => collectLocalIds(item, localIds));
    return localIds;
  }

  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (key.endsWith("Id") && typeof value === "string" && isLocalOnlyId(value)) localIds.add(value);
    collectLocalIds(value, localIds);
  }

  return localIds;
}

const entitySyncRank: Record<ProposalEntity, number> = {
  element: 0,
  area: 1,
  level: 2,
  labor: 3,
  objective: 4,
  laboratory: 4,
  sample: 5
};

function orderActionsForSync(actions: OfflineProposalAction[]) {
  return [...actions].sort((left, right) => {
    const rankDiff = entitySyncRank[left.entity] - entitySyncRank[right.entity];
    if (rankDiff !== 0) return rankDiff;
    return (left.id ?? 0) - (right.id ?? 0);
  });
}

function shouldSyncAction(
  action: OfflineProposalAction,
  retryFailed: boolean,
  requiredLocalIds: Set<string>
) {
  if (retryFailed || !action.syncError) return true;
  return action.entity !== "sample" && requiredLocalIds.has(action.localId);
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const samplePriorities = new Set(["URGENT", "HIGH", "NORMAL", "LOW"]);
const sampleCategories = new Set(["EXPLORATION", "PRODUCTION"]);
const labSlots = new Set(["L1", "L2", "L3"]);

function isUuid(value: unknown) {
  return typeof value === "string" && uuidPattern.test(value);
}

function assertUuid(value: unknown, field: string) {
  if (!isUuid(value)) {
    throw new Error(`No se pudo sincronizar la muestra porque ${getFieldLabel(field)} no tiene un UUID valido.`);
  }
}

function normalizeOptionalNumber(value: unknown, field: string) {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(String(value).trim().replace(",", "."));
  if (!Number.isFinite(parsed)) {
    throw new Error(`No se pudo sincronizar la muestra porque ${field} debe ser numerico.`);
  }
  return parsed;
}

function normalizeOptionalDate(value: unknown) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new Error("No se pudo sincronizar la muestra porque la fecha de muestreo no es valida.");
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error("No se pudo sincronizar la muestra porque la fecha de muestreo no es valida.");
  }
  return date.toISOString();
}

function normalizeLaboratory(value: unknown) {
  if (!value || typeof value !== "object") return undefined;
  const source = value as Record<string, unknown>;
  const name = typeof source.name === "string" ? source.name.trim() : "";
  if (!name) return undefined;
  return {
    name,
    abbreviation: typeof source.abbreviation === "string" && source.abbreviation.trim()
      ? source.abbreviation.trim()
      : undefined,
    description: typeof source.description === "string" && source.description.trim()
      ? source.description.trim()
      : undefined
  };
}

function normalizeResults(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return undefined;
      const source = item as Record<string, unknown>;
      assertUuid(source.elementId, "elementId");
      return {
        elementId: source.elementId as string,
        value: normalizeOptionalNumber(source.value, "valor del resultado"),
        unit: typeof source.unit === "string" && source.unit.trim() ? source.unit.trim() : undefined,
        qualifier: typeof source.qualifier === "string" && source.qualifier.trim() ? source.qualifier.trim() : undefined,
        comments: typeof source.comments === "string" && source.comments.trim() ? source.comments.trim() : undefined
      };
    })
    .filter(Boolean) as SampleResultPayload[];
}

function sanitizeInteriorAssignments(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== "object") {
      throw new Error("No se pudo sincronizar la muestra porque un laboratorio asignado no es valido.");
    }
    const source = item as Record<string, unknown>;
    if (typeof source.slot !== "string" || !labSlots.has(source.slot)) {
      throw new Error("No se pudo sincronizar la muestra porque cada laboratorio interior debe tener slot L1, L2 o L3.");
    }
    const laboratory = normalizeLaboratory(source.laboratory);
    if (source.interiorLaboratoryId) assertUuid(source.interiorLaboratoryId, "interiorLaboratoryId");
    if (!source.interiorLaboratoryId && !laboratory?.name) {
      throw new Error("No se pudo sincronizar la muestra porque cada laboratorio asignado requiere laboratorio o nombre nuevo.");
    }
    return {
      slot: source.slot,
      interiorLaboratoryId: source.interiorLaboratoryId as string | undefined,
      laboratory,
      results: normalizeResults(source.results)
    };
  });
}

function sanitizeSurfaceAssignments(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== "object") {
      throw new Error("No se pudo sincronizar la muestra porque un laboratorio asignado no es valido.");
    }
    const source = item as Record<string, unknown>;
    const laboratory = normalizeLaboratory(source.laboratory);
    if (source.surfaceLaboratoryId) assertUuid(source.surfaceLaboratoryId, "surfaceLaboratoryId");
    if (!source.surfaceLaboratoryId && !laboratory?.name) {
      throw new Error("No se pudo sincronizar la muestra porque cada laboratorio asignado requiere laboratorio o nombre nuevo.");
    }
    return {
      surfaceLaboratoryId: source.surfaceLaboratoryId as string | undefined,
      laboratory,
      results: normalizeResults(source.results)
    };
  });
}

function readPlace(value: unknown) {
  if (!value || typeof value !== "object") return undefined;
  const source = value as Record<string, unknown>;
  const area = typeof source.area === "string" ? source.area.trim() : "";
  const level = typeof source.level === "string" ? source.level.trim() : "";
  const labor = typeof source.labor === "string" ? source.labor.trim() : "";
  return area && level && labor ? { area, level, labor } : undefined;
}

function sanitizeSamplePayload(action: OfflineProposalAction, payload: ProposalPayload) {
  const source = payload as Record<string, unknown>;
  if (source.priority !== undefined && !samplePriorities.has(String(source.priority))) {
    throw new Error("No se pudo sincronizar la muestra porque la prioridad no es valida.");
  }
  if (source.category !== undefined && !sampleCategories.has(String(source.category))) {
    throw new Error("No se pudo sincronizar la muestra porque la categoria no es valida.");
  }

  const common = {
    name: typeof source.name === "string" && source.name.trim() ? source.name.trim() : undefined,
    category: (source.category as SampleCategory | undefined) ?? "EXPLORATION",
    priority: source.priority as SamplePriority | undefined,
    east: normalizeOptionalNumber(source.east, "este"),
    north: normalizeOptionalNumber(source.north, "norte"),
    elevation: normalizeOptionalNumber(source.elevation, "elevacion"),
    sampledAt: normalizeOptionalDate(source.sampledAt)
  };

  if (action.module === "interior") {
    const interiorPlace = readPlace(source.place);
    if (!interiorPlace) assertUuid(source.interiorLaborId, "interiorLaborId");
    assertUuid(source.interiorObjectiveId, "interiorObjectiveId");
    return {
      ...common,
      ...(interiorPlace ? { place: interiorPlace } : { interiorLaborId: source.interiorLaborId }),
      interiorObjectiveId: source.interiorObjectiveId,
      labAssignments: sanitizeInteriorAssignments(source.labAssignments)
    } as ProposalPayload;
  }

  if (action.module === "surface") {
    const surfacePlace = readPlace(source.place);
    if (!surfacePlace) assertUuid(source.surfaceLaborId, "surfaceLaborId");
    assertUuid(source.surfaceObjectiveId, "surfaceObjectiveId");
    return {
      ...common,
      ...(surfacePlace ? { place: surfacePlace } : { surfaceLaborId: source.surfaceLaborId }),
      surfaceObjectiveId: source.surfaceObjectiveId,
      labAssignments: sanitizeSurfaceAssignments(source.labAssignments)
    } as ProposalPayload;
  }

  return payload;
}

function preparePayloadForSync(action: OfflineProposalAction, payload: ProposalPayload) {
  if (action.entity !== "sample") return payload;

  const unresolvedField = findUnresolvedLocalId(payload);
  if (unresolvedField) {
    throw new Error(
      `No se pudo sincronizar la muestra porque el ${unresolvedField} aun es local. Con internet, vuelve a seleccionar ese catalogo y guarda la muestra.`
    );
  }

  return sanitizeSamplePayload(action, payload);
}

function getEntityLabel(entity: ProposalEntity) {
  const labels: Record<string, string> = {
    element: "el elemento",
    area: "el area",
    level: "el nivel",
    labor: "la labor",
    objective: "el objetivo",
    laboratory: "el laboratorio",
    sample: "la muestra"
  };
  return labels[entity] ?? entity;
}

function findExistingCatalog(
  action: OfflineProposalAction,
  payload: ProposalPayload,
  catalogs: OfflineProposalCatalog[],
  idMap: Map<string, string>
) {
  if (action.entity === "sample") return undefined;
  const source = payload as Record<string, unknown>;

  return catalogs.find((catalog) => {
    if (!catalog.synced || !catalog.remoteId) return false;
    if (catalog.module !== action.module || catalog.entity !== action.entity) return false;

    if (action.entity === "element") {
      // Mismo simbolo con otra unidad es otro elemento (ej. Ag en g/t y Ag en %): no se funden.
      const unit = (value: unknown) => normalizeCatalogText(value).replace(/\s+/g, "");
      if (unit(catalog.defaultUnit) !== unit(source.defaultUnit)) return false;
      return sameCatalogValue(catalog.symbol, source.symbol) || sameCatalogValue(catalog.name, source.name);
    }

    const sameName = sameCatalogValue(catalog.name, source.name);
    const sameAbbreviation = source.abbreviation
      ? sameCatalogValue(catalog.abbreviation, source.abbreviation)
      : true;
    if (!sameName || !sameAbbreviation) return false;

    if (action.entity === "level") {
      const parentId = resolveId(
        action.module === "surface" ? source.surfaceAreaId : source.interiorAreaId,
        idMap
      );
      return !parentId || catalog.parentRemoteId === parentId || catalog.parentLocalId === parentId;
    }

    if (action.entity === "labor") {
      const parentId = resolveId(
        action.module === "surface" ? source.surfaceLevelId : source.interiorLevelId,
        idMap
      );
      return !parentId || catalog.parentRemoteId === parentId || catalog.parentLocalId === parentId;
    }

    if (action.entity === "area" && source.category) {
      return catalog.category === source.category;
    }

    return true;
  });
}

function findExistingCatalogForLocalCatalog(
  localCatalog: OfflineProposalCatalog,
  catalogs: OfflineProposalCatalog[],
  idMap: Map<string, string>
) {
  return findExistingCatalog(
    {
      localId: localCatalog.localId,
      module: localCatalog.module,
      entity: localCatalog.entity,
      payload: {
        name: localCatalog.name,
        abbreviation: localCatalog.abbreviation,
        symbol: localCatalog.symbol,
        interiorAreaId: localCatalog.parentLocalId ?? localCatalog.parentRemoteId,
        interiorLevelId: localCatalog.parentLocalId ?? localCatalog.parentRemoteId,
        surfaceAreaId: localCatalog.parentLocalId ?? localCatalog.parentRemoteId,
        surfaceLevelId: localCatalog.parentLocalId ?? localCatalog.parentRemoteId,
        category: localCatalog.category
      },
      synced: false,
      createdAt: localCatalog.createdAt,
      updatedAt: localCatalog.updatedAt
    },
    {
      name: localCatalog.name,
      abbreviation: localCatalog.abbreviation,
      symbol: localCatalog.symbol,
      defaultUnit: localCatalog.defaultUnit,
      interiorAreaId: localCatalog.parentLocalId ?? localCatalog.parentRemoteId,
      interiorLevelId: localCatalog.parentLocalId ?? localCatalog.parentRemoteId,
      surfaceAreaId: localCatalog.parentLocalId ?? localCatalog.parentRemoteId,
      surfaceLevelId: localCatalog.parentLocalId ?? localCatalog.parentRemoteId,
      category: localCatalog.category
    },
    catalogs,
    idMap
  );
}

function hydrateCatalogIdMap(catalogs: OfflineProposalCatalog[], idMap: Map<string, string>) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const catalog of catalogs) {
      if (catalog.remoteId || idMap.has(catalog.localId)) continue;
      const existing = findExistingCatalogForLocalCatalog(catalog, catalogs, idMap);
      if (existing?.remoteId) {
        idMap.set(catalog.localId, existing.remoteId);
        changed = true;
      }
    }
  }
}

async function runCreate(action: OfflineProposalAction, payload: ProposalPayload) {
  if (action.module === "shared" && action.entity === "element") {
    return createSharedElement(payload as { name: string; symbol: string; defaultUnit?: string; description?: string });
  }

  if (action.module === "interior") {
    if (action.entity === "area") {
      return createInteriorArea(
        payload as { name: string; abbreviation: string; category: SampleCategory; description?: string }
      );
    }
    if (action.entity === "level") {
      return createInteriorLevel(
        payload as {
          interiorAreaId: string;
          name: string;
          abbreviation: string;
          elevation?: number;
          description?: string;
        }
      );
    }
    if (action.entity === "labor") {
      return createInteriorLabor(
        payload as { interiorLevelId: string; name: string; abbreviation: string; description?: string }
      );
    }
    if (action.entity === "objective") {
      return createInteriorObjective(payload as { name: string; description?: string });
    }
    if (action.entity === "laboratory") {
      return createInteriorLaboratory(payload as { name: string; abbreviation?: string; description?: string });
    }
    if (action.entity === "sample") {
      if (action.remoteId) {
        return updateInteriorSampleWithResults(action.remoteId, payload as Partial<InteriorSampleWithResultsPayload>);
      }
      return createInteriorSampleWithResults(payload as InteriorSampleWithResultsPayload);
    }
  }

  if (action.module === "surface") {
    if (action.entity === "area") {
      return createSurfaceArea(
        payload as { name: string; abbreviation: string; category: SampleCategory; description?: string }
      );
    }
    if (action.entity === "level") {
      return createSurfaceLevel(
        payload as {
          surfaceAreaId: string;
          name: string;
          abbreviation: string;
          elevation?: number;
          description?: string;
        }
      );
    }
    if (action.entity === "labor") {
      return createSurfaceLabor(
        payload as { surfaceLevelId: string; name: string; abbreviation: string; description?: string }
      );
    }
    if (action.entity === "objective") {
      return createSurfaceObjective(payload as { name: string; description?: string });
    }
    if (action.entity === "laboratory") {
      return createSurfaceLaboratory(payload as { name: string; abbreviation?: string; description?: string });
    }
    if (action.entity === "sample") {
      if (action.remoteId) {
        return updateSurfaceSampleWithResults(action.remoteId, payload as Partial<SurfaceSampleWithResultsPayload>);
      }
      return createSurfaceSampleWithResults(payload as SurfaceSampleWithResultsPayload);
    }
  }

  throw new Error(`Accion offline no soportada: ${action.module}/${action.entity}`);
}

type SyncContext = {
  catalogs: OfflineProposalCatalog[];
  catalogActions: OfflineProposalAction[];
  idMap: Map<string, string>;
};

type CatalogInfo = {
  entity: "area" | "level" | "labor";
  name: string;
  abbreviation?: string;
  description?: string;
  elevation?: number;
  category?: SampleCategory;
  parentId?: string;
};

const hierarchyParentField = {
  interior: { level: "interiorAreaId", labor: "interiorLevelId" },
  surface: { level: "surfaceAreaId", labor: "surfaceLevelId" }
} as const;

// Que se sabe de un ID temporal: primero el catalogo guardado en el equipo, luego la accion que lo creo.
function infoForLocalId(localId: string, ctx: SyncContext): CatalogInfo | undefined {
  const catalog = ctx.catalogs.find(
    (item) =>
      (item.localId === localId || item.remoteId === localId) &&
      (item.entity === "area" || item.entity === "level" || item.entity === "labor")
  );
  if (catalog) {
    return {
      entity: catalog.entity as CatalogInfo["entity"],
      name: catalog.name,
      abbreviation: catalog.abbreviation,
      description: catalog.description,
      elevation: catalog.elevation,
      category: catalog.category,
      parentId: catalog.parentLocalId ?? catalog.parentRemoteId
    };
  }
  const action = ctx.catalogActions.find(
    (item) => item.localId === localId && (item.entity === "area" || item.entity === "level" || item.entity === "labor")
  );
  if (!action) return undefined;
  const source = action.payload as Record<string, unknown>;
  const field = action.module === "interior" || action.module === "surface"
    ? hierarchyParentField[action.module][action.entity as "level" | "labor"]
    : undefined;
  return {
    entity: action.entity as CatalogInfo["entity"],
    name: String(source.name ?? ""),
    abbreviation: typeof source.abbreviation === "string" ? source.abbreviation : undefined,
    description: typeof source.description === "string" ? source.description : undefined,
    elevation: typeof source.elevation === "number" ? source.elevation : undefined,
    category: source.category as SampleCategory | undefined,
    parentId: field ? (source[field] as string | undefined) : undefined
  };
}

// Area, nivel y labor (por nombre) de un ID temporal, subiendo por sus padres.
function placeForLocalId(localId: string, ctx: SyncContext) {
  const labor = infoForLocalId(localId, ctx);
  if (!labor || labor.entity !== "labor" || !labor.parentId) return undefined;
  const level = infoForLocalId(labor.parentId, ctx);
  if (!level || level.entity !== "level" || !level.parentId) return undefined;
  const area = infoForLocalId(level.parentId, ctx);
  if (!area || area.entity !== "area") return undefined;
  return { area: area.name, level: level.name, labor: labor.name };
}

// Si el equipo ya no recuerda la labor, el nombre de la muestra ("AREA - NIVEL - LABOR - 3") la describe.
function placeFromSampleName(name: unknown) {
  if (typeof name !== "string") return undefined;
  const parts = name.split(" - ").map((part) => part.trim());
  if (parts.length < 4 || parts.some((part) => !part)) return undefined;
  return { area: parts[0]!, level: parts[1]!, labor: parts.slice(2, -1).join(" - ") };
}

// Los resultados traen el elemento por su ID. Si es uno temporal (el de fabrica «seed-element-au» o uno creado sin
// internet), se cambia por el real del sistema (mismo elemento por simbolo/nombre) y, si no existe, se crea.
async function resolveElementIds(payload: Record<string, unknown>, ctx: SyncContext) {
  const assignments = payload.labAssignments;
  if (!Array.isArray(assignments)) return payload;
  const resolved = new Map<string, string>();
  const resolve = async (elementId: string) => {
    if (isUuid(elementId)) return elementId;
    const cached = resolved.get(elementId) ?? ctx.idMap.get(elementId);
    if (cached) return cached;
    const local = ctx.catalogs.find((item) => item.entity === "element" && (item.localId === elementId || item.remoteId === elementId));
    if (!local) {
      throw new Error(`El elemento de un resultado (ID temporal ${elementId}) no se encontro en este equipo. Edita la muestra y vuelve a elegir el elemento.`);
    }
    const key = elementKey({ name: local.name, symbol: local.symbol });
    const sameElement = ctx.catalogs.filter(
      (item) => item.entity === "element" && item.remoteId && isUuid(item.remoteId) && elementKey({ name: item.name, symbol: item.symbol }) === key
    );
    const unit = (value?: string) => (value ?? "").trim().toLowerCase().replace(/\s+/g, "");
    const real = sameElement.find((item) => unit(item.defaultUnit) === unit(local.defaultUnit)) ?? sameElement[0];
    let remoteId = real?.remoteId;
    if (!remoteId) {
      try {
        const created = await createSharedElement({
          name: local.name,
          symbol: local.symbol ?? local.name,
          ...(local.defaultUnit ? { defaultUnit: local.defaultUnit } : {})
        });
        remoteId = created?.id;
      } catch (error) {
        if (isConnectivityIssue(error)) throw error;
        throw new Error(`No se pudo crear el elemento «${local.symbol ?? local.name}» en el sistema: ${toErrorMessage(error)}`);
      }
      if (remoteId) {
        ctx.catalogs.push({
          localId: `cache-element-${remoteId}`, remoteId, module: "shared", entity: "element", name: local.name,
          symbol: local.symbol, defaultUnit: local.defaultUnit, synced: true,
          createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
        });
      }
    }
    if (!remoteId) throw new Error(`No se pudo ubicar el elemento «${local.symbol ?? local.name}» en el sistema.`);
    resolved.set(elementId, remoteId);
    return remoteId;
  };
  const next = [];
  for (const assignment of assignments) {
    const entry = { ...(assignment as Record<string, unknown>) };
    if (Array.isArray(entry.results)) {
      const rows = [];
      for (const row of entry.results) {
        const item = { ...(row as Record<string, unknown>) };
        if (typeof item.elementId === "string") item.elementId = await resolve(item.elementId);
        rows.push(item);
      }
      entry.results = rows;
    }
    next.push(entry);
  }
  return { ...payload, labAssignments: next };
}

// Una muestra cuya labor se creo sin internet viaja con los NOMBRES de area, nivel y labor: el servidor las busca
// y, si no existen, las crea en la misma peticion. Asi el servidor decide y el error que se ve es el suyo.
async function resolveSampleReferences(action: OfflineProposalAction, payload: ProposalPayload, ctx: SyncContext) {
  if (action.entity !== "sample" || (action.module !== "interior" && action.module !== "surface")) return payload;
  const next = await resolveElementIds({ ...(payload as Record<string, unknown>) }, ctx);
  const laborField = action.module === "interior" ? "interiorLaborId" : "surfaceLaborId";
  const current = next[laborField];
  if (!isLocalOnlyId(current)) return next as ProposalPayload;

  const place = placeForLocalId(current as string, ctx) ?? placeFromSampleName(next.name);
  if (!place) {
    throw new Error(
      `La labor de la muestra «${String(next.name ?? "sin nombre")}» (ID temporal ${String(current)}) no se encontro en este equipo ` +
        "y el nombre de la muestra no permite deducirla. Edita la muestra y vuelve a elegir la labor con internet."
    );
  }
  delete next[laborField];
  next.place = place;
  return next as ProposalPayload;
}

export async function syncPendingProposalSamples(
  options: SyncProposalSamplesOptions = {}
): Promise<SyncProposalSamplesResult> {
  await markSeedProposalCatalogActionsAsSynced();
  const allPending = await getPendingProposalActions(500);
  const requiredLocalIds = allPending.reduce((ids, action) => {
    if (action.entity === "sample" && (options.retryFailed || !action.syncError)) {
      collectLocalIds(action.payload, ids);
    }
    return ids;
  }, new Set<string>());
  const pending = orderActionsForSync(
    allPending.filter((action) => shouldSyncAction(action, Boolean(options.retryFailed), requiredLocalIds))
  );
  const catalogs = await getProposalCatalogs();
  const idMap = new Map<string, string>();
  catalogs.forEach((item) => {
    if (item.remoteId) idMap.set(item.localId, item.remoteId);
  });
  // Catalogos ya sincronizados cuyo ID temporal ya no esta en el cache local
  (await getSyncedCatalogIdPairs()).forEach(({ localId, remoteId }) => {
    if (!idMap.has(localId)) idMap.set(localId, remoteId);
  });
  hydrateCatalogIdMap(catalogs, idMap);
  const ctx: SyncContext = { catalogs, catalogActions: await getCatalogActions(), idMap };

  let synced = 0;
  let failed = 0;
  let sampleSynced = 0;
  let sampleFailed = 0;
  let catalogSynced = 0;
  let catalogFailed = 0;
  const sampleErrors: string[] = [];
  const failedReports: Array<{ localId: string; name?: string; module?: string; message: string }> = [];

  for (const action of pending) {
    if (!action.id) continue;
    let step = "preparando la muestra";
    try {
      const payload = preparePayloadForSync(
        action,
        await resolveSampleReferences(action, resolvePayloadIds(action.payload, idMap), ctx)
      );
      const existingCatalog = findExistingCatalog(action, payload, catalogs, idMap);
      if (existingCatalog?.remoteId) {
        await markProposalActionAsSynced(action.id, existingCatalog.remoteId);
        await markProposalCatalogAsSynced(action.localId, existingCatalog.remoteId);
        idMap.set(action.localId, existingCatalog.remoteId);
        synced += 1;
        catalogSynced += 1;
        continue;
      }

      step = action.entity === "sample" ? "enviando la muestra al sistema" : `creando ${getEntityLabel(action.entity)} «${String((payload as Record<string, unknown>).name ?? "")}» en el sistema`;
      const response = await runCreate(action, payload);
      const remoteId = response?.id;
      const code = "code" in response && typeof response.code === "string" ? response.code : undefined;

      await markProposalActionAsSynced(action.id, remoteId);
      if (remoteId) idMap.set(action.localId, remoteId);

      if (action.entity === "sample") {
        await markProposalSampleAsSynced(action.localId, remoteId, code);
        sampleSynced += 1;
      } else {
        await markProposalCatalogAsSynced(action.localId, remoteId);
        catalogSynced += 1;
      }
      synced += 1;
    } catch (error) {
      if (isConnectivityIssue(error)) continue;
      failed += 1;
      const message = toErrorMessage(error, step);
      if (action.entity === "sample") {
        sampleFailed += 1;
        sampleErrors.push(message);
        failedReports.push({
          localId: action.localId,
          name: typeof (action.payload as Record<string, unknown>).name === "string" ? ((action.payload as Record<string, unknown>).name as string) : undefined,
          module: action.module,
          message
        });
        await markProposalSampleSyncError(action.localId, message);
      } else {
        catalogFailed += 1;
      }
      await markProposalActionSyncError(action.id, message);
    }
  }

  // El motivo real tambien queda en el sistema; si esto falla no afecta la sincronizacion.
  if (failedReports.length > 0) await reportSyncFailures(failedReports).catch(() => undefined);

  return {
    total: pending.length,
    synced,
    failed,
    sampleTotal: pending.filter((action) => action.entity === "sample").length,
    sampleSynced,
    sampleFailed,
    catalogTotal: pending.filter((action) => action.entity !== "sample").length,
    catalogSynced,
    catalogFailed,
    sampleErrors
  };
}
