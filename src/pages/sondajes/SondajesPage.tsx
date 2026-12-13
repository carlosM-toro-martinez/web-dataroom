import { SondajesIcon } from "@/shared/ui/SondajesIcon";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { getHoleNotes } from "@/features/sondajes/api/holeNotesApi";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Boxes,
  CalendarClock,
  ClipboardList,
  CloudUpload,
  Compass,
  Eye,
  FileSpreadsheet,
  FlaskConical,
  FolderKanban,
  FolderPlus,
  NotebookPen,
  Microscope,
  Layers,
  LifeBuoy,
  MoreVertical,
  Pencil,
  Plus,
  Ruler,
  Search,
  Trash2,
  Users,
  X,
  Mic,
  ScanText
} from "lucide-react";
import { InternalHeader } from "@/shared/ui/InternalHeader";
import { useToast } from "@/shared/ui/toast/ToastProvider";
import {
  useCreateDrillingCampaignMutation,
  useCreateDrillingHoleMutation,
  useDeleteDrillingCampaignMutation,
  useDeleteDrillingHoleMutation,
  useDrillingCampaignsQuery,
  useDrillingHolesQuery,
  useImportDrillingHolesMutation,
  useUpdateDrillingCampaignMutation,
  useUpdateDrillingHoleMutation
} from "@/features/sondajes/hooks/useSondajes";
import {
  DRILLING_HOLE_STATUSES,
  type DrillingCampaign,
  type DrillingHole,
  type DrillingHoleStatus
} from "@/features/sondajes/model/sondajes.schema";
import { HOLE_STATUS_META, HoleStatusMenu, StatusProgressBar } from "@/features/sondajes/components/HoleStatus";
import { HoleFormModal } from "@/features/sondajes/components/HoleFormModal";
import { DrillingProgress } from "@/features/sondajes/components/DrillingProgress";
import { ObservationTag } from "@/features/sondajes/components/ObservationTag";
import { countByHole, useObservationsQuery } from "@/features/sondajes/lib/observations";
import { HoleDetailModal } from "@/features/sondajes/components/HoleDetailModal";
import { ProgramFormModal } from "@/features/sondajes/components/ProgramFormModal";
import { ImportProgramModal, type ImportRequest } from "@/features/sondajes/components/ImportProgramModal";
import { PersonnelModal } from "@/features/sondajes/components/PersonnelModal";
import { ObservationsModal } from "@/features/sondajes/components/geology/ObservationsModal";
import { RestorePhotosModal } from "@/features/sondajes/components/geology/RestorePhotosModal";
import { ShiftReportsBackupModal } from "@/features/sondajes/components/ShiftReportsBackupModal";
import { SyncBar } from "@/features/sondajes/components/SyncBar";
import { useShiftReportsSync } from "@/features/sondajes/hooks/useShiftReportsSync";
import { useGeologySync } from "@/features/sondajes/hooks/useGeology";
import { GeologyImportModal, describeImport } from "@/features/sondajes/components/geology/GeologyImportModal";
import { useAuth } from "@/features/auth/context/AuthContext";
import { DepthBar } from "@/features/sondajes/components/DepthBar";
import { HoleNotesModal } from "@/features/sondajes/components/HoleNotesModal";
import {
  Modal,
  dangerButton,
  fieldClass,
  formatMeters,
  formatNumber,
  iconButton,
  panelClass,
  primaryButton,
  secondaryButton
} from "@/features/sondajes/components/ui";

const pageShell = "space-y-6";
const ALL = "all";

// Funcionalidades siguientes; tablas y API ya existen.
const UPCOMING_FEATURES = [
  { icon: Compass, title: "Control de desviación", description: "Mediciones de azimut e inclinación del pozo." },
  { icon: Ruler, title: "Recuperación y RQD", description: "Corridas con recuperación y RQD." },
  { icon: Boxes, title: "Almacén de cajas", description: "Ubicación de cada caja de testigo en el almacén." },
  { icon: FlaskConical, title: "Muestras y laboratorio", description: "Lotes con folio, nota de remisión y resultados." }
];

type ConfirmState =
  | { kind: "hole"; hole: DrillingHole }
  | { kind: "program"; campaign: DrillingCampaign }
  | null;

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function countByStatus(holes: DrillingHole[]) {
  const counts: Partial<Record<DrillingHoleStatus, number>> = {};
  holes.forEach((hole) => {
    counts[hole.status] = (counts[hole.status] ?? 0) + 1;
  });
  return counts;
}

function sumPlanned(holes: DrillingHole[]) {
  return holes.reduce((sum, hole) => sum + (hole.plannedDepth ?? 0), 0);
}

// Metros realmente perforados (suma de lo avanzado en cada pozo), aunque superen lo programado.
function sumDrilled(holes: DrillingHole[]) {
  return holes.reduce((sum, hole) => sum + (hole.currentDepth ?? 0), 0);
}

export function SondajesPage() {
  const { showError, showSuccess } = useToast();
  const navigate = useNavigate();
  const { can } = useAuth();
  const canDrilling = can("sondajes");
  const canGeology = can("geologiaSondajes");
  const canCreate = can("sondajes", "create");
  const canUpdate = can("sondajes", "update");
  const canDelete = can("sondajes", "delete");
  const campaignsQuery = useDrillingCampaignsQuery();
  const holesQuery = useDrillingHolesQuery();
  const createCampaign = useCreateDrillingCampaignMutation();
  const updateCampaign = useUpdateDrillingCampaignMutation();
  const deleteCampaign = useDeleteDrillingCampaignMutation();
  const createHole = useCreateDrillingHoleMutation();
  const updateHole = useUpdateDrillingHoleMutation();
  const deleteHole = useDeleteDrillingHoleMutation();
  const importHoles = useImportDrillingHolesMutation();
  const sync = useShiftReportsSync();
  const geologySync = useGeologySync();
  const pendingByHole = useMemo(() => {
    const counts = new Map<string, number>();
    const add = (holeId: string) => counts.set(holeId, (counts.get(holeId) ?? 0) + 1);
    if (canDrilling) sync.queue.filter((item) => !item.synced).forEach((item) => add(item.holeId));
    if (canGeology) geologySync.queue.forEach((item) => add(item.holeId));
    return counts;
  }, [sync.queue, geologySync.queue, canDrilling, canGeology]);

  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(ALL);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<DrillingHoleStatus | typeof ALL>(ALL);
  const [holeForm, setHoleForm] = useState<{ open: boolean; hole: DrillingHole | null }>({ open: false, hole: null });
  const [programForm, setProgramForm] = useState<{ open: boolean; campaign: DrillingCampaign | null }>({ open: false, campaign: null });
  const [detailHoleId, setDetailHoleId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [personnelOpen, setPersonnelOpen] = useState(false);
  const [geologyImportOpen, setGeologyImportOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [observationsOpen, setObservationsOpen] = useState(false);
  const [observationsHole, setObservationsHole] = useState<string | undefined>(undefined);
  const observations = useObservationsQuery(undefined, canDrilling || canGeology);
  const observationCounts = useMemo(() => countByHole(observations.data?.items ?? []), [observations.data]);
  const openObservations = (holeId?: string) => {
    setObservationsHole(holeId);
    setObservationsOpen(true);
  };
  // Desde una observación se puede pedir editar el pozo: /sondajes?edit=<id>.
  const [pageParams, setPageParams] = useSearchParams();
  const editRequest = pageParams.get("edit");
  useEffect(() => {
    if (!editRequest) return;
    const target = holesQuery.data?.find((item) => item.id === editRequest);
    if (!target) return;
    if (can("sondajes", "update")) setHoleForm({ open: true, hole: target });
    setPageParams({}, { replace: true });
  }, [editRequest, holesQuery.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesHole, setNotesHole] = useState<string | undefined>(undefined);
  const [notesOnly, setNotesOnly] = useState(false);
  const notesQuery = useQuery({ queryKey: ["sondajes", "hole-notes", "all"], queryFn: () => getHoleNotes(), enabled: canDrilling || canGeology, staleTime: 30_000 });
  // Cuántas decisiones de la bitácora tiene cada pozo (para el filtro y la marca de la lista).
  const notesByHole = useMemo(() => {
    const counts = new Map<string, number>();
    (notesQuery.data ?? []).forEach((note) => counts.set(note.holeId, (counts.get(note.holeId) ?? 0) + 1));
    return counts;
  }, [notesQuery.data]);
  const openNotes = (holeId?: string) => {
    setNotesHole(holeId);
    setNotesOpen(true);
  };
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [statusSavingId, setStatusSavingId] = useState<string | null>(null);

  const campaigns = useMemo(
    () => [...(campaignsQuery.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, "es")),
    [campaignsQuery.data]
  );
  const allHoles = holesQuery.data ?? [];
  const campaignById = useMemo(() => new Map(campaigns.map((campaign) => [campaign.id, campaign])), [campaigns]);
  const selectedCampaign = selectedCampaignId === ALL ? undefined : campaignById.get(selectedCampaignId);

  const scopedHoles = useMemo(
    () => (selectedCampaignId === ALL ? allHoles : allHoles.filter((hole) => hole.campaignId === selectedCampaignId)),
    [allHoles, selectedCampaignId]
  );
  const statusCounts = useMemo(() => countByStatus(scopedHoles), [scopedHoles]);
  const visibleHoles = useMemo(() => {
    const term = search.trim().toLowerCase();
    return scopedHoles
      .filter((hole) => statusFilter === ALL || hole.status === statusFilter)
      .filter((hole) => !notesOnly || (notesByHole.get(hole.id) ?? 0) > 0)
      .filter((hole) => !term || `${hole.code} ${hole.sector ?? ""} ${hole.target ?? ""}`.toLowerCase().includes(term))
      .sort((a, b) => a.code.localeCompare(b.code, "es", { numeric: true }));
  }, [scopedHoles, statusFilter, search, notesOnly, notesByHole]);
  const holesWithNotes = useMemo(() => scopedHoles.filter((hole) => (notesByHole.get(hole.id) ?? 0) > 0).length, [scopedHoles, notesByHole]);

  const detailHole = detailHoleId ? allHoles.find((hole) => hole.id === detailHoleId) ?? null : null;
  const isLoading = campaignsQuery.isLoading || holesQuery.isLoading;
  const loadError = campaignsQuery.error ?? holesQuery.error;

  // ─── Acciones ──────────────────────────────────────────────────────────────
  async function changeStatus(hole: DrillingHole, status: DrillingHoleStatus) {
    setStatusSavingId(hole.id);
    try {
      await updateHole.mutateAsync({ id: hole.id, payload: { status } });
      showSuccess(`${hole.code}: ${HOLE_STATUS_META[status].label}`);
    } catch (error) {
      showError(errorMessage(error, "No se pudo cambiar el estado."));
    } finally {
      setStatusSavingId(null);
    }
  }

  async function saveHole(payload: Record<string, unknown>) {
    try {
      if (holeForm.hole) {
        await updateHole.mutateAsync({ id: holeForm.hole.id, payload });
        showSuccess("Pozo actualizado.");
      } else {
        await createHole.mutateAsync(payload);
        showSuccess("Pozo creado.");
      }
      setHoleForm({ open: false, hole: null });
    } catch (error) {
      showError(errorMessage(error, "No se pudo guardar el pozo."));
    }
  }

  async function saveProgram(payload: Record<string, unknown>) {
    try {
      if (programForm.campaign) {
        await updateCampaign.mutateAsync({ id: programForm.campaign.id, payload });
        showSuccess("Programa actualizado.");
      } else {
        const created = await createCampaign.mutateAsync(payload);
        setSelectedCampaignId(created.id);
        showSuccess("Programa creado.");
      }
      setProgramForm({ open: false, campaign: null });
    } catch (error) {
      showError(errorMessage(error, "No se pudo guardar el programa."));
    }
  }

  async function runImport(request: ImportRequest) {
    let createdCampaignId: string | undefined;
    try {
      let campaignId: string;
      if (request.target.mode === "new") {
        const created = await createCampaign.mutateAsync({
          name: request.target.name,
          code: request.target.code,
          area: request.target.area || null,
          status: "ACTIVE"
        });
        createdCampaignId = created.id;
        campaignId = created.id;
      } else {
        campaignId = request.target.campaignId;
      }
      const result = await importHoles.mutateAsync({ campaignId, holes: request.holes });
      setSelectedCampaignId(campaignId);
      setImportOpen(false);
      showSuccess(`${result.created} pozos importados.`);
    } catch (error) {
      // Si el programa se creó para esta importación y los pozos fallaron, no se deja vacío.
      if (createdCampaignId) await deleteCampaign.mutateAsync(createdCampaignId).catch(() => undefined);
      showError(errorMessage(error, "No se pudo importar el programa."));
    }
  }

  async function confirmDelete() {
    if (!confirm) return;
    try {
      if (confirm.kind === "hole") {
        await deleteHole.mutateAsync(confirm.hole.id);
        if (detailHoleId === confirm.hole.id) setDetailHoleId(null);
        showSuccess(`Pozo ${confirm.hole.code} eliminado.`);
      } else {
        await deleteCampaign.mutateAsync(confirm.campaign.id);
        if (selectedCampaignId === confirm.campaign.id) setSelectedCampaignId(ALL);
        showSuccess("Programa eliminado.");
      }
      setConfirm(null);
    } catch (error) {
      showError(errorMessage(error, "No se pudo eliminar."));
    }
  }

  const openNewHole = () => {
    if (campaigns.length === 0) {
      showError("Primero crea o importa un programa de perforación.");
      return;
    }
    setHoleForm({ open: true, hole: null });
  };

  // ─── Render ────────────────────────────────────────────────────────────────
  // Metros de más: lo perforado por encima de lo estimado, pozo por pozo (un pozo corto no compensa a uno que se pasó).
  const overHoles = scopedHoles.filter((hole) => hole.plannedDepth && (hole.currentDepth ?? 0) > hole.plannedDepth + 0.05);
  const overMeters = overHoles.reduce((sum, hole) => sum + (hole.currentDepth ?? 0) - (hole.plannedDepth ?? 0), 0);
  const stats: Array<{ label: string; value: string; tone: string; note?: string }> = [
    { label: "Pozos", value: scopedHoles.length.toString(), tone: "text-[var(--color-on-surface)]" },
    { label: "Proyectados", value: String(statusCounts.PLANNED ?? 0), tone: "text-slate-500" },
    { label: "En proceso", value: String(statusCounts.DRILLING ?? 0), tone: "text-amber-600" },
    { label: "Terminados", value: String(statusCounts.COMPLETED ?? 0), tone: "text-emerald-600" },
    { label: "Metros programados", value: formatMeters(sumPlanned(scopedHoles)), tone: "text-[var(--color-primary)]", note: "" },
    {
      label: "Metros perforados",
      value: formatMeters(sumDrilled(scopedHoles)),
      tone: "text-[var(--color-primary)]",
      note: overHoles.length ? `+${formatMeters(overMeters)} sobre lo estimado en ${overHoles.length} ${overHoles.length === 1 ? "pozo" : "pozos"}` : ""
    }
  ];

  return (
    <div className={pageShell}>
      <InternalHeader
        eyebrow="Sondajes"
        title="Programas de perforación"
        description="Pozos programados por área, su ubicación, orientación y estado de avance."
      />

      {canDrilling || can("geologiaSondajes", "create") ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <ToolsMenu
            items={[
              ...(can("geologiaSondajes", "create")
                ? [{ key: "geo", label: "Importar reportes geológicos", icon: <Microscope size={16} />, onClick: () => setGeologyImportOpen(true) }]
                : []),
              ...(canDrilling ? [{ key: "personnel", label: "Personal", icon: <Users size={16} />, onClick: () => setPersonnelOpen(true) }] : []),
              ...(canDrilling ? [{ key: "backup", label: "Respaldo de partes", icon: <ClipboardList size={16} />, onClick: () => setBackupOpen(true) }] : []),
              ...(canDrilling || canGeology ? [{ key: "notes", label: "Bitácora de cambios y decisiones", icon: <NotebookPen size={16} />, onClick: () => openNotes() }] : []),
              ...(canDrilling || canGeology ? [{ key: "observations", label: "Revisar observaciones", icon: <ClipboardList size={16} />, onClick: () => openObservations() }] : []),
              ...(can("geologiaSondajes", "update") ? [{ key: "restore", label: "Restaurar imágenes perdidas", icon: <LifeBuoy size={16} />, onClick: () => setRestoreOpen(true) }] : []),
              ...(canCreate ? [{ key: "import", label: "Importar Excel", icon: <FileSpreadsheet size={16} />, onClick: () => setImportOpen(true) }] : [])
            ]}
          />
          {canGeology ? (
            <ToolsMenu
              label="Experimental"
              icon={<FlaskConical size={16} />}
              items={[
                { key: "beta", label: "Gráficas, mapa y Leapfrog (beta)", icon: <Layers size={16} />, onClick: () => navigate("/sondajes/beta") },
                { key: "boxphotos", label: "Fotos de cajas con lectura automática", icon: <ScanText size={16} />, onClick: () => navigate("/sondajes/fotos-cajas") },
                { key: "daily", label: "Reporte diario completo (Excel)", icon: <FileSpreadsheet size={16} />, onClick: () => navigate("/sondajes/reporte-completo") },
                { key: "voice", label: "Logueo y prueba de voz", icon: <Mic size={16} />, onClick: () => navigate("/sondajes/prueba-voz") }
              ]}
            />
          ) : null}
          {canCreate ? (
            <>
              <button type="button" className={secondaryButton} onClick={() => setProgramForm({ open: true, campaign: null })}>
                <FolderPlus size={16} />
                Nuevo programa
              </button>
              <button type="button" className={primaryButton} onClick={openNewHole}>
                <Plus size={16} />
                Nuevo pozo
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {canDrilling ? <SyncBar sync={sync} /> : null}
      {canGeology && (!canDrilling || geologySync.pendingCount > 0) ? <SyncBar sync={geologySync} itemLabel="cambio(s) de geología" /> : null}

      {loadError ? (
        <div className={`${panelClass} p-6 text-sm text-rose-600`}>{errorMessage(loadError, "No se pudieron cargar los sondajes.")}</div>
      ) : null}

      {/* Indicadores */}
      <section className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {stats.map((stat) => (
          <div key={stat.label} className={`${panelClass} px-4 py-3.5`}>
            <p className="text-[10px] font-bold uppercase tracking-widest text-[var(--color-on-surface-variant)]">{stat.label}</p>
            <p className={`mt-1 text-2xl font-extrabold tabular-nums ${stat.tone}`}>{isLoading ? "—" : stat.value}</p>
            {stat.note ? <p className="mt-0.5 text-[11px] font-semibold text-amber-600">{stat.note}</p> : null}
          </div>
        ))}
      </section>

      {can("avanceSondajes") ? <DrillingProgress /> : null}

      {/* Programas */}
      <section className="flex gap-3 overflow-x-auto pb-1">
        <ProgramCard
          active={selectedCampaignId === ALL}
          title="Todos los programas"
          subtitle={`${campaigns.length} programa${campaigns.length === 1 ? "" : "s"}`}
          holes={allHoles}
          onSelect={() => setSelectedCampaignId(ALL)}
        />
        {campaigns.map((campaign) => (
          <ProgramCard
            key={campaign.id}
            active={selectedCampaignId === campaign.id}
            title={campaign.name}
            area={campaign.area}
            subtitle={campaign.category === "PRODUCTION" ? "Producción" : "Exploración"}
            holes={allHoles.filter((hole) => hole.campaignId === campaign.id)}
            onSelect={() => setSelectedCampaignId(campaign.id)}
            onEdit={canUpdate ? () => setProgramForm({ open: true, campaign }) : undefined}
            onDelete={canDelete ? () => setConfirm({ kind: "program", campaign }) : undefined}
          />
        ))}
      </section>

      {/* Pozos */}
      <section className={`${panelClass} overflow-hidden`}>
        <div className="flex flex-col gap-3 border-b border-[var(--color-border-soft)] p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-xs">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-on-surface-variant)]" />
            <input className={`${fieldClass} pl-9 pr-9`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar pozo" />
            {search ? (
              <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--color-on-surface-variant)]" onClick={() => setSearch("")} aria-label="Limpiar búsqueda">
                <X size={14} />
              </button>
            ) : null}
          </div>
          <div className="flex gap-1.5 overflow-x-auto">
            <FilterChip active={statusFilter === ALL} onClick={() => setStatusFilter(ALL)} label="Todos" count={scopedHoles.length} />
            {DRILLING_HOLE_STATUSES.map((status) => (
              <FilterChip
                key={status}
                active={statusFilter === status}
                onClick={() => setStatusFilter(status)}
                label={HOLE_STATUS_META[status].label}
                count={statusCounts[status] ?? 0}
                dot={HOLE_STATUS_META[status].dot}
              />
            ))}
            {canDrilling || canGeology ? (
              <>
                <span className="mx-1 w-px shrink-0 bg-[var(--color-border-soft)]" aria-hidden />
                <FilterChip active={notesOnly} onClick={() => setNotesOnly((current) => !current)} label="Con decisiones en bitácora" count={holesWithNotes} dot="bg-sky-400" />
              </>
            ) : null}
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="h-12 animate-pulse rounded-xl bg-[var(--color-surface-container-high)]" />
            ))}
          </div>
        ) : campaigns.length === 0 ? (
          <EmptyState canCreate={canCreate} onImport={() => setImportOpen(true)} onCreate={() => setProgramForm({ open: true, campaign: null })} />
        ) : visibleHoles.length === 0 ? (
          <p className="px-4 py-12 text-center text-sm text-[var(--color-on-surface-variant)]">
            {scopedHoles.length === 0 ? "Este programa aún no tiene pozos." : "No hay pozos con estos filtros."}
          </p>
        ) : (
          <>
            {/* Escritorio */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-[var(--color-surface-container-high)] text-[10px] font-bold uppercase tracking-widest text-[var(--color-on-surface-variant)]">
                  <tr>
                    <th className="px-4 py-3">Drillhole</th>
                    {selectedCampaignId === ALL ? <th className="px-4 py-3">Programa</th> : null}
                    <th className="px-4 py-3 text-right">X</th>
                    <th className="px-4 py-3 text-right">Y</th>
                    <th className="px-4 py-3 text-right">Z</th>
                    <th className="px-4 py-3 text-right">Az</th>
                    <th className="px-4 py-3 text-right">Dip</th>
                    <th className="px-4 py-3 text-right">Target</th>
                    <th className="px-4 py-3">Avance</th>
                    <th className="px-4 py-3">Estado</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-soft)]">
                  {visibleHoles.map((hole) => {
                    const campaign = campaignById.get(hole.campaignId);
                    return (
                      <tr key={hole.id} className="transition hover:bg-[var(--color-surface-container-high)]">
                        <td className="px-4 py-3">
                          <button type="button" className="text-left font-bold hover:text-[var(--color-primary)]" onClick={() => setDetailHoleId(hole.id)}>
                            {hole.code}
                          </button>
                          <span className="block text-[11px] text-[var(--color-on-surface-variant)]">{hole.type}</span>
                          <PendingTag count={pendingByHole.get(hole.id) ?? 0} />
                          <ObservationTag count={observationCounts.get(hole.id)} onClick={() => openObservations(hole.id)} />
                          <NotesTag count={notesByHole.get(hole.id)} onClick={() => openNotes(hole.id)} />
                        </td>
                        {selectedCampaignId === ALL ? (
                          <td className="px-4 py-3">
                            <span className="rounded-md bg-[var(--color-surface-container-high)] px-2 py-1 text-xs font-semibold">
                              {campaign?.area || campaign?.code || "—"}
                            </span>
                          </td>
                        ) : null}
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatNumber(hole.plannedEast)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatNumber(hole.plannedNorth)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatNumber(hole.plannedElevation)}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatNumber(hole.plannedAzimuth, 0)}°</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatNumber(hole.plannedDip, 0)}°</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{formatMeters(hole.plannedDepth)}</td>
                        <td className="px-4 py-3">
                          <DepthBar current={hole.currentDepth ?? 0} planned={hole.plannedDepth ?? null} />
                        </td>
                        <td className="px-4 py-3">
                          <HoleStatusMenu status={hole.status} disabled={statusSavingId === hole.id || !canUpdate} onChange={(status) => changeStatus(hole, status)} />
                        </td>
                        <td className="px-4 py-3">
                          <RowActions
                            holeId={hole.id}
                            openLabel={canDrilling ? "Partes diarios" : "Geología del pozo"}
                            onView={() => setDetailHoleId(hole.id)}
                            onEdit={canUpdate ? () => setHoleForm({ open: true, hole }) : undefined}
                            onDelete={canDelete ? () => setConfirm({ kind: "hole", hole }) : undefined}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Móvil */}
            <div className="divide-y divide-[var(--color-border-soft)] md:hidden">
              {visibleHoles.map((hole) => {
                const campaign = campaignById.get(hole.campaignId);
                return (
                  <article key={hole.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <button type="button" className="text-left" onClick={() => setDetailHoleId(hole.id)}>
                        <span className="block font-bold">{hole.code}</span>
                        <PendingTag count={pendingByHole.get(hole.id) ?? 0} />
                        <span className="text-xs text-[var(--color-on-surface-variant)]">
                          {campaign?.area || campaign?.name} · {formatMeters(hole.plannedDepth)}
                        </span>
                      </button>
                      <HoleStatusMenu status={hole.status} disabled={statusSavingId === hole.id || !canUpdate} onChange={(status) => changeStatus(hole, status)} />
                    </div>
                    <dl className="grid grid-cols-3 gap-2 text-xs">
                      {[
                        ["X", formatNumber(hole.plannedEast)],
                        ["Y", formatNumber(hole.plannedNorth)],
                        ["Z", formatNumber(hole.plannedElevation)],
                        ["Az", `${formatNumber(hole.plannedAzimuth, 0)}°`],
                        ["Dip", `${formatNumber(hole.plannedDip, 0)}°`],
                        ["Tipo", hole.type]
                      ].map(([label, value]) => (
                        <div key={label} className="rounded-lg bg-[var(--color-surface-container-high)] px-2 py-1.5">
                          <dt className="text-[10px] font-bold uppercase text-[var(--color-on-surface-variant)]">{label}</dt>
                          <dd className="font-mono font-semibold">{value}</dd>
                        </div>
                      ))}
                    </dl>
                    <DepthBar current={hole.currentDepth ?? 0} planned={hole.plannedDepth ?? null} />
                    <ObservationTag count={observationCounts.get(hole.id)} onClick={() => openObservations(hole.id)} />
                    <NotesTag count={notesByHole.get(hole.id)} onClick={() => openNotes(hole.id)} />
                    <RowActions
                      holeId={hole.id}
                      openLabel={canDrilling ? "Partes diarios" : "Geología del pozo"}
                      onView={() => setDetailHoleId(hole.id)}
                      onEdit={canUpdate ? () => setHoleForm({ open: true, hole }) : undefined}
                      onDelete={canDelete ? () => setConfirm({ kind: "hole", hole }) : undefined}
                    />
                  </article>
                );
              })}
            </div>
          </>
        )}
        {!isLoading && visibleHoles.length > 0 ? (
          <p className="border-t border-[var(--color-border-soft)] px-4 py-3 text-xs text-[var(--color-on-surface-variant)]">
            {visibleHoles.length} de {scopedHoles.length} pozos{selectedCampaign ? ` · ${selectedCampaign.name}` : ""}
          </p>
        ) : null}
      </section>

      {/* Próximamente */}
      <section className={`${panelClass} p-5`}>
        <div className="flex items-center gap-2">
          <SondajesIcon size={18} className="text-[var(--color-primary)]" />
          <h3 className="text-xs font-bold uppercase tracking-widest text-[var(--color-on-surface-variant)]">Próximamente en Sondajes</h3>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {UPCOMING_FEATURES.map(({ icon: Icon, title, description }) => (
            <div key={title} className="flex gap-3 rounded-xl border border-dashed border-[var(--color-border-soft)] p-3.5">
              <Icon size={18} className="mt-0.5 shrink-0 text-[var(--color-on-surface-variant)]" />
              <div>
                <h4 className="text-sm font-bold">{title}</h4>
                <p className="mt-0.5 text-xs text-[var(--color-on-surface-variant)]">{description}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <HoleFormModal
        open={holeForm.open}
        hole={holeForm.hole}
        defaultCampaignId={selectedCampaignId === ALL ? campaigns[0]?.id : selectedCampaignId}
        campaigns={campaigns}
        saving={createHole.isPending || updateHole.isPending}
        onClose={() => setHoleForm({ open: false, hole: null })}
        onSubmit={saveHole}
      />
      <ProgramFormModal
        open={programForm.open}
        campaign={programForm.campaign}
        saving={createCampaign.isPending || updateCampaign.isPending}
        onClose={() => setProgramForm({ open: false, campaign: null })}
        onSubmit={saveProgram}
      />
      <ImportProgramModal
        open={importOpen}
        campaigns={campaigns}
        saving={createCampaign.isPending || importHoles.isPending}
        onClose={() => setImportOpen(false)}
        onImport={runImport}
      />
      {canDrilling ? <PersonnelModal open={personnelOpen} onClose={() => setPersonnelOpen(false)} /> : null}
      {canDrilling || canGeology ? (
        <ObservationsModal key={observationsHole ?? "all"} open={observationsOpen} holeId={observationsHole} onClose={() => setObservationsOpen(false)} />
      ) : null}
      {canDrilling || canGeology ? <HoleNotesModal key={notesHole ?? "all"} open={notesOpen} onClose={() => setNotesOpen(false)} {...(notesHole ? { holeId: notesHole } : {})} /> : null}
      {can("geologiaSondajes", "update") ? <RestorePhotosModal open={restoreOpen} onClose={() => setRestoreOpen(false)} /> : null}
      {canDrilling ? (
        <ShiftReportsBackupModal
          open={backupOpen}
          holes={allHoles}
          canImport={canCreate}
          onClose={() => setBackupOpen(false)}
          onDone={showSuccess}
        />
      ) : null}
      {can("geologiaSondajes", "create") ? (
        <GeologyImportModal
          open={geologyImportOpen}
          holes={allHoles}
          onClose={() => setGeologyImportOpen(false)}
          onImported={async (result) => {
            setGeologyImportOpen(false);
            const text = describeImport(result);
            if (!navigator.onLine) {
              showSuccess(`Importado en este dispositivo (${text}). Se sincronizará cuando haya conexión.`);
              return;
            }
            const synced = await geologySync.runSync();
            if (synced?.failed) showError(`Guardado en el dispositivo, pero el servidor rechazó algo: ${synced.errors[0]}`);
            else showSuccess(`Importado: ${text}.`);
          }}
        />
      ) : null}
      <HoleDetailModal
        hole={detailHole}
        campaign={detailHole ? campaignById.get(detailHole.campaignId) : undefined}
        statusSaving={statusSavingId === detailHole?.id}
        onClose={() => setDetailHoleId(null)}
        onEdit={
          canUpdate
            ? (hole) => {
                setDetailHoleId(null);
                setHoleForm({ open: true, hole });
              }
            : undefined
        }
        onStatusChange={canUpdate ? changeStatus : undefined}
      />
      <Modal
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        size="md"
        icon={<Trash2 size={20} />}
        title={confirm?.kind === "program" ? "Eliminar programa" : "Eliminar pozo"}
        footer={
          <>
            <button type="button" className={secondaryButton} onClick={() => setConfirm(null)}>
              Cancelar
            </button>
            <button type="button" className={dangerButton} onClick={confirmDelete} disabled={deleteHole.isPending || deleteCampaign.isPending}>
              <Trash2 size={15} />
              Eliminar
            </button>
          </>
        }
      >
        <p className="text-sm">
          {confirm?.kind === "program"
            ? `¿Eliminar el programa "${confirm.campaign.name}"? Solo se puede si no tiene pozos.`
            : confirm?.kind === "hole"
              ? `¿Eliminar el pozo ${confirm.hole.code}? Solo se puede si aún no tiene partes, muestras ni otros registros.`
              : null}
        </p>
      </Modal>
    </div>
  );
}

function ProgramCard({
  active,
  title,
  area,
  subtitle,
  holes,
  onSelect,
  onEdit,
  onDelete
}: {
  active: boolean;
  title: string;
  area?: string | null;
  subtitle: string;
  holes: DrillingHole[];
  onSelect: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const counts = countByStatus(holes);
  const done = counts.COMPLETED ?? 0;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && onSelect()}
      className={`group relative w-64 shrink-0 cursor-pointer rounded-2xl border p-4 text-left transition ${
        active
          ? "border-[var(--color-primary)] bg-[var(--color-surface-container-high)] shadow-sm ring-1 ring-[var(--color-primary)]"
          : "border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] hover:border-[var(--color-primary)]"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--color-surface-container-highest)] text-[var(--color-primary)]">
          <FolderKanban size={17} />
        </span>
        {area ? (
          <span className="rounded-full bg-[var(--color-primary)] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--color-on-primary)]">
            {area}
          </span>
        ) : null}
      </div>
      <h3 className="mt-3 line-clamp-2 text-sm font-bold leading-snug">{title}</h3>
      <p className="mt-0.5 text-xs text-[var(--color-on-surface-variant)]">
        {subtitle} · {holes.length} pozo{holes.length === 1 ? "" : "s"} · {formatMeters(sumPlanned(holes))}
      </p>
      <div className="mt-3">
        <StatusProgressBar counts={counts} total={holes.length} />
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--color-on-surface-variant)]">
          {DRILLING_HOLE_STATUSES.filter((status) => counts[status]).map((status) => (
            <span key={status} className="inline-flex items-center gap-1">
              <span className={`h-1.5 w-1.5 rounded-full ${HOLE_STATUS_META[status].dot}`} />
              {counts[status]} {HOLE_STATUS_META[status].label.toLowerCase()}
            </span>
          ))}
          {holes.length > 0 ? <span className="ml-auto font-semibold">{Math.round((done / holes.length) * 100)}%</span> : null}
        </div>
      </div>
      {onEdit || onDelete ? (
        <div className="mt-3 flex gap-1 border-t border-[var(--color-border-soft)] pt-2">
          {onEdit ? (
            <button
              type="button"
              className={`${iconButton} h-8 w-8`}
              title="Editar programa"
              onClick={(event) => {
                event.stopPropagation();
                onEdit();
              }}
            >
              <Pencil size={14} />
            </button>
          ) : null}
          {onDelete ? (
            <button
              type="button"
              className={`${iconButton} h-8 w-8 hover:text-rose-600`}
              title="Eliminar programa"
              onClick={(event) => {
                event.stopPropagation();
                onDelete();
              }}
            >
              <Trash2 size={14} />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function FilterChip({ active, label, count, dot, onClick }: { active: boolean; label: string; count: number; dot?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
        active
          ? "border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-on-primary)]"
          : "border-[var(--color-border-soft)] text-[var(--color-on-surface-variant)] hover:border-[var(--color-primary)]"
      }`}
    >
      {dot ? <span className={`h-1.5 w-1.5 rounded-full ${dot}`} /> : null}
      {label}
      <span className={`tabular-nums ${active ? "opacity-80" : "opacity-60"}`}>{count}</span>
    </button>
  );
}

type ToolItem = { key: string; label: string; icon: React.ReactNode; onClick: () => void };

// Marca en la lista: el pozo tiene decisiones registradas en la bitácora.
function NotesTag({ count, onClick }: { count: number | undefined; onClick: () => void }) {
  if (!count) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-1 inline-flex items-center gap-1 rounded-full border border-sky-400/40 bg-sky-400/10 px-2 py-0.5 text-[11px] font-bold text-sky-300 transition hover:bg-sky-400/20"
      title="Ver las decisiones de este pozo en la bitácora"
    >
      <NotebookPen size={11} />
      {count} en bitácora
    </button>
  );
}

// Acciones poco frecuentes agrupadas en un solo botón para no llenar la pantalla de botones.
function ToolsMenu({ items, label = "Más acciones", icon = <MoreVertical size={16} /> }: { items: ToolItem[]; label?: string; icon?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  if (items.length === 0) return null;
  return (
    <div className="relative" ref={ref}>
      <button type="button" className={secondaryButton} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        {icon}
        {label}
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 top-full z-40 mt-1 w-72 overflow-hidden rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] p-1 shadow-2xl">
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-semibold text-[var(--color-on-surface)] transition hover:bg-[var(--color-surface-container-high)]"
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function RowActions({
  holeId,
  openLabel,
  onView,
  onEdit,
  onDelete
}: {
  holeId: string;
  openLabel: string;
  onView: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // El menú va en un portal con posición fija: dentro de la tabla (overflow) quedaba recortado
  // cuando había pocas filas. Si no cabe debajo del botón, se abre hacia arriba.
  function placeMenu() {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return false;
    const menuHeight = menuRef.current?.offsetHeight ?? 180;
    const menuWidth = 192;
    const below = rect.bottom + 4;
    const top = below + menuHeight > window.innerHeight - 8 ? Math.max(8, rect.top - menuHeight - 4) : below;
    setPosition({ top, left: Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)) });
    return rect.bottom > 0 && rect.top < window.innerHeight;
  }

  // Reubica con la altura real del menú ya montado.
  useLayoutEffect(() => {
    if (open) placeMenu();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleClick(event: Event) {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    const follow = () => {
      if (!placeMenu()) setOpen(false);
    };
    document.addEventListener("pointerdown", handleClick);
    document.addEventListener("keydown", handleKey);
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      document.removeEventListener("pointerdown", handleClick);
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
    };
  }, [open]);

  const item = (icon: React.ReactNode, label: string, onClick: () => void, danger = false) => (
    <button
      type="button"
      className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition hover:bg-[var(--color-surface-container-high)] ${
        danger ? "text-rose-500 hover:text-rose-600" : "text-[var(--color-on-surface)] hover:text-[var(--color-primary)]"
      }`}
      onClick={() => { onClick(); setOpen(false); }}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="flex justify-end">
      <button
        ref={buttonRef}
        type="button"
        className={iconButton}
        title="Acciones"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (!open) placeMenu();
          setOpen((v) => !v);
        }}
      >
        <MoreVertical size={16} />
      </button>

      {open && position ? createPortal(
        <div
          ref={menuRef}
          role="menu"
          style={{ top: position.top, left: position.left }}
          className="fixed z-[110] w-48 overflow-hidden rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container)] py-1 shadow-xl"
        >
          <Link
            to={`/sondajes/pozos/${holeId}`}
            className="flex items-center gap-2.5 px-3 py-2 text-sm transition hover:bg-[var(--color-surface-container-high)] hover:text-[var(--color-primary)]"
            onClick={() => setOpen(false)}
          >
            <ClipboardList size={15} />
            {openLabel}
          </Link>
          {item(<Eye size={15} />, "Ver detalle", onView)}
          {onEdit ? item(<Pencil size={15} />, "Editar pozo", onEdit) : null}
          {onDelete ? (
            <>
              <div className="my-1 border-t border-[var(--color-border-soft)]" />
              {item(<Trash2 size={15} />, "Eliminar pozo", onDelete, true)}
            </>
          ) : null}
        </div>,
        document.body
      ) : null}
    </div>
  );
}

function PendingTag({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-600">
      <CloudUpload size={11} />
      {count} cambio{count === 1 ? "" : "s"} sin enviar
    </span>
  );
}

function EmptyState({ canCreate, onImport, onCreate }: { canCreate: boolean; onImport: () => void; onCreate: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 px-6 py-14 text-center">
      <span className="inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--color-primary)] text-[var(--color-on-primary)]">
        <SondajesIcon size={32} />
      </span>
      <div>
        <h3 className="text-lg font-extrabold">Aún no hay programas de perforación</h3>
        <p className="mt-1 max-w-md text-sm text-[var(--color-on-surface-variant)]">
          {canCreate
            ? "Importa el Excel del programa DDH (Mosa, Lipeña…) o crea un programa y agrega sus pozos uno a uno."
            : "Cuando el equipo de perforación cargue los programas, aparecerán aquí."}
        </p>
      </div>
      <div className={`flex flex-wrap justify-center gap-2 ${canCreate ? "" : "hidden"}`}>
        <button type="button" className={primaryButton} onClick={onImport}>
          <FileSpreadsheet size={16} />
          Importar Excel
        </button>
        <button type="button" className={secondaryButton} onClick={onCreate}>
          <FolderPlus size={16} />
          Crear programa
        </button>
      </div>
    </div>
  );
}

