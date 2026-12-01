import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Download, Loader2, NotebookPen, Pencil, Plus, Trash2 } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";
import { useToast } from "@/shared/ui/toast/ToastProvider";
import {
  HOLE_NOTE_CATEGORIES,
  createHoleNote,
  deleteHoleNote,
  getHoleNotes,
  updateHoleNote,
  type HoleNote,
  type HoleNoteCategory,
  type HoleNotePayload
} from "@/features/sondajes/api/holeNotesApi";
import { useDrillingHolesQuery } from "@/features/sondajes/hooks/useSondajes";
import { Field, Modal, dangerButton, fieldClass, formatDate, formatMeters, panelClass, primaryButton, secondaryButton, toNumberOrNull } from "@/features/sondajes/components/ui";

const CATEGORY_LABEL = Object.fromEntries(HOLE_NOTE_CATEGORIES.map((category) => [category.value, category.label])) as Record<HoleNoteCategory, string>;

// La fecha se guarda al mediodía UTC para que se vea el mismo día en cualquier zona horaria.
const toIsoDay = (day: string) => `${day}T12:00:00.000Z`;
const today = () => new Date().toISOString().slice(0, 10);

type Draft = {
  id: string | null;
  holeId: string;
  date: string;
  category: HoleNoteCategory;
  title: string;
  change: string;
  reason: string;
  previousValue: string;
  newValue: string;
  atDepth: string;
  decidedBy: string;
};

const emptyDraft = (holeId: string): Draft => ({
  id: null,
  holeId,
  date: today(),
  category: "DEPTH",
  title: "",
  change: "",
  reason: "",
  previousValue: "",
  newValue: "",
  atDepth: "",
  decidedBy: ""
});

const draftFromNote = (note: HoleNote): Draft => ({
  id: note.id,
  holeId: note.holeId,
  date: note.date.slice(0, 10),
  category: note.category,
  title: note.title,
  change: note.change,
  reason: note.reason,
  previousValue: note.previousValue ?? "",
  newValue: note.newValue ?? "",
  atDepth: note.atDepth === null ? "" : String(note.atDepth),
  decidedBy: note.decidedBy ?? ""
});

const csvCell = (value: string) => `"${value.replace(/"/g, '""')}"`;

function downloadCsv(notes: HoleNote[]) {
  const rows = [
    ["Pozo", "Fecha", "Tipo", "Título", "Qué se cambió o se hizo", "Por qué se tomó la decisión", "Antes", "Después", "Profundidad (m)", "Decidido por", "Registrado por"],
    ...notes.map((note) => [
      note.holeCode,
      note.date.slice(0, 10),
      CATEGORY_LABEL[note.category],
      note.title,
      note.change,
      note.reason,
      note.previousValue ?? "",
      note.newValue ?? "",
      note.atDepth === null ? "" : String(note.atDepth),
      note.decidedBy ?? "",
      note.createdByName ?? ""
    ])
  ];
  const blob = new Blob([`﻿${rows.map((row) => row.map(csvCell).join(";")).join("\r\n")}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `bitacora_pozos_${today()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

type Props = { open: boolean; onClose: () => void; holeId?: string };

// Bitácora de cambios y decisiones por pozo: qué se hizo y, sobre todo, por qué.
export function HoleNotesModal({ open, onClose, holeId }: Props) {
  const { can } = useAuth();
  const { showError, showSuccess } = useToast();
  const queryClient = useQueryClient();
  const holes = useDrillingHolesQuery();
  const [selected, setSelected] = useState(holeId ?? "all");
  const [category, setCategory] = useState<HoleNoteCategory | "all">("all");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [triedSave, setTriedSave] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const allowed = (action: "create" | "update" | "delete") => can("sondajes", action) || can("geologiaSondajes", action);

  const notesQuery = useQuery({
    queryKey: ["sondajes", "hole-notes", holeId ?? "all"],
    queryFn: () => getHoleNotes(holeId),
    enabled: open,
    staleTime: 0
  });

  const sortedHoles = useMemo(() => [...(holes.data ?? [])].sort((a, b) => a.code.localeCompare(b.code)), [holes.data]);
  const all = notesQuery.data ?? [];
  const visible = all.filter((note) => (selected === "all" || note.holeId === selected) && (category === "all" || note.category === category));

  const refresh = () => {
    // Una nota puede justificar una observación: también se vuelve a revisar.
    void queryClient.invalidateQueries({ queryKey: ["sondajes", "geology-observations"] });
    return queryClient.invalidateQueries({ queryKey: ["sondajes", "hole-notes"] });
  };

  const save = useMutation({
    mutationFn: async (value: Draft) => {
      const atDepth = toNumberOrNull(value.atDepth);
      const payload: HoleNotePayload = {
        date: toIsoDay(value.date),
        category: value.category,
        title: value.title.trim(),
        change: value.change.trim(),
        reason: value.reason.trim(),
        previousValue: value.previousValue.trim() || null,
        newValue: value.newValue.trim() || null,
        atDepth: atDepth !== null && Number.isNaN(atDepth) ? null : atDepth,
        decidedBy: value.decidedBy.trim() || null
      };
      return value.id ? updateHoleNote(value.id, payload) : createHoleNote(value.holeId, payload);
    },
    onSuccess: async (_note, value) => {
      await refresh();
      showSuccess(value.id ? "Nota actualizada." : "Nota guardada en la bitácora.");
      setDraft(null);
      setTriedSave(false);
    },
    onError: (error) => showError(error instanceof Error ? error.message : "No se pudo guardar la nota.")
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteHoleNote(id),
    onSuccess: async () => {
      await refresh();
      showSuccess("Nota eliminada.");
      setConfirmDelete(null);
    },
    onError: (error) => showError(error instanceof Error ? error.message : "No se pudo eliminar la nota.")
  });

  const missing = (value: string) => triedSave && value.trim().length < 3;
  const invalid = (value: Draft) => !value.holeId || !value.date || value.title.trim().length < 3 || value.change.trim().length < 3 || value.reason.trim().length < 3;

  function submit() {
    if (!draft) return;
    setTriedSave(true);
    if (invalid(draft)) return;
    save.mutate(draft);
  }

  function closeAll() {
    setDraft(null);
    setTriedSave(false);
    setConfirmDelete(null);
    onClose();
  }

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => (current ? { ...current, [key]: value } : current));
  const fixedHole = holeId ? sortedHoles.find((hole) => hole.id === holeId) : undefined;

  return (
    <Modal
      open={open}
      onClose={closeAll}
      size="xl"
      icon={<NotebookPen size={20} />}
      title="Bitácora de cambios y decisiones"
      subtitle="Deja escrito qué se cambió en cada pozo y por qué: más metros de lo estimado, cambios de ángulo, de equipo, etc."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <button type="button" className={secondaryButton} disabled={!visible.length} onClick={() => downloadCsv(visible)}>
            <Download size={15} />
            Descargar (Excel/CSV)
          </button>
          <button type="button" className={primaryButton} onClick={closeAll}>
            Cerrar
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Pozo" className="min-w-[200px] flex-1 sm:max-w-xs">
            {holeId ? (
              <p className={`${fieldClass} font-bold`}>{fixedHole?.code ?? "…"}</p>
            ) : (
              <select className={fieldClass} value={selected} onChange={(event) => setSelected(event.target.value)}>
                <option value="all">Todos los pozos</option>
                {sortedHoles.map((hole) => (
                  <option key={hole.id} value={hole.id}>
                    {hole.code}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Tipo de cambio" className="min-w-[200px] flex-1 sm:max-w-xs">
            <select className={fieldClass} value={category} onChange={(event) => setCategory(event.target.value as HoleNoteCategory | "all")}>
              <option value="all">Todos</option>
              {HOLE_NOTE_CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>
          {allowed("create") && !draft ? (
            <button
              type="button"
              className={primaryButton}
              onClick={() => {
                setTriedSave(false);
                setDraft(emptyDraft(holeId ?? (selected !== "all" ? selected : "")));
              }}
            >
              <Plus size={16} />
              Nueva nota
            </button>
          ) : null}
        </div>

        {draft ? (
          <section className={`${panelClass} space-y-4 border-[var(--color-primary)] p-4`}>
            <p className="text-sm font-bold">{draft.id ? "Editar nota" : "Nueva nota"}</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Pozo" required error={triedSave && !draft.holeId ? "Elige el pozo." : undefined}>
                {holeId || draft.id ? (
                  <p className={`${fieldClass} font-bold`}>{sortedHoles.find((hole) => hole.id === draft.holeId)?.code ?? "…"}</p>
                ) : (
                  <select className={fieldClass} value={draft.holeId} onChange={(event) => set("holeId", event.target.value)}>
                    <option value="">Elegir pozo…</option>
                    {sortedHoles.map((hole) => (
                      <option key={hole.id} value={hole.id}>
                        {hole.code}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Fecha de la decisión" required>
                <input type="date" className={fieldClass} value={draft.date} onChange={(event) => set("date", event.target.value)} />
              </Field>
              <Field label="Tipo de cambio" required hint={HOLE_NOTE_CATEGORIES.find((item) => item.value === draft.category)?.hint}>
                <select className={fieldClass} value={draft.category} onChange={(event) => set("category", event.target.value as HoleNoteCategory)}>
                  {HOLE_NOTE_CATEGORIES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Título" required error={missing(draft.title) ? "Escribe un título corto." : undefined}>
              <input className={fieldClass} maxLength={160} placeholder="Ej.: Se profundizó el pozo de 200 m a 260 m" value={draft.title} onChange={(event) => set("title", event.target.value)} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Qué se cambió o se hizo" required error={missing(draft.change) ? "Describe qué se hizo." : undefined}>
                <textarea className={`${fieldClass} min-h-[110px]`} value={draft.change} onChange={(event) => set("change", event.target.value)} />
              </Field>
              <Field label="Por qué se tomó la decisión" required error={missing(draft.reason) ? "Explica el motivo." : undefined}>
                <textarea className={`${fieldClass} min-h-[110px]`} value={draft.reason} onChange={(event) => set("reason", event.target.value)} />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Antes (opcional)" hint="Ej.: 200 m">
                <input className={fieldClass} maxLength={200} value={draft.previousValue} onChange={(event) => set("previousValue", event.target.value)} />
              </Field>
              <Field label="Después (opcional)" hint="Ej.: 260 m">
                <input className={fieldClass} maxLength={200} value={draft.newValue} onChange={(event) => set("newValue", event.target.value)} />
              </Field>
              <Field label="A qué profundidad (m)" hint="Opcional">
                <input className={fieldClass} inputMode="decimal" value={draft.atDepth} onChange={(event) => set("atDepth", event.target.value)} />
              </Field>
              <Field label="Decidido / autorizado por" hint="Opcional">
                <input className={fieldClass} maxLength={200} value={draft.decidedBy} onChange={(event) => set("decidedBy", event.target.value)} />
              </Field>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className={secondaryButton}
                disabled={save.isPending}
                onClick={() => {
                  setDraft(null);
                  setTriedSave(false);
                }}
              >
                Cancelar
              </button>
              <button type="button" className={primaryButton} disabled={save.isPending} onClick={submit}>
                {save.isPending ? <Loader2 size={16} className="animate-spin" /> : null}
                Guardar nota
              </button>
            </div>
          </section>
        ) : null}

        {notesQuery.isLoading ? (
          <p className="flex items-center gap-2 text-sm">
            <Loader2 size={16} className="animate-spin" /> Cargando la bitácora…
          </p>
        ) : null}
        {notesQuery.isError ? <p className="rounded-xl bg-rose-500/10 px-3 py-2 text-sm font-semibold text-rose-600">No se pudo cargar la bitácora. Revisa tu conexión.</p> : null}
        {notesQuery.data && !visible.length ? (
          <p className="rounded-2xl border border-dashed border-[var(--color-border-soft)] px-4 py-8 text-center text-sm text-[var(--color-on-surface-variant)]">
            {all.length ? "No hay notas con ese filtro." : "Todavía no hay notas. Usa «Nueva nota» para dejar escrito un cambio y su motivo."}
          </p>
        ) : null}

        <div className="space-y-3">
          {visible.map((note) => (
            <article key={note.id} className={`${panelClass} space-y-3 p-4`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider">
                    <span className="rounded-md bg-[var(--color-surface-container-high)] px-1.5 py-0.5">{note.holeCode}</span>
                    <span className="rounded-md bg-[color-mix(in_srgb,var(--color-primary)_12%,transparent)] px-1.5 py-0.5 text-[var(--color-primary)]">{CATEGORY_LABEL[note.category]}</span>
                    <span className="text-[var(--color-on-surface-variant)]">{formatDate(note.date)}</span>
                  </p>
                  <h3 className="mt-1 text-sm font-extrabold leading-snug">{note.title}</h3>
                  {note.automatic ? (
                    <span className="mt-1 inline-block rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-600">Cambio registrado por el sistema</span>
                  ) : note.observationKey ? (
                    <span className="mt-1 inline-block rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-600">Justifica una observación</span>
                  ) : null}
                </div>
                {!note.automatic && (allowed("update") || allowed("delete")) && confirmDelete !== note.id ? (
                  <div className="flex shrink-0 gap-1">
                    {allowed("update") ? (
                      <button
                        type="button"
                        className={secondaryButton}
                        onClick={() => {
                          setTriedSave(false);
                          setDraft(draftFromNote(note));
                        }}
                      >
                        <Pencil size={14} />
                        Editar
                      </button>
                    ) : null}
                    {allowed("delete") ? (
                      <button type="button" className={secondaryButton} onClick={() => setConfirmDelete(note.id)} aria-label="Eliminar nota">
                        <Trash2 size={14} />
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {confirmDelete === note.id ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-xs font-semibold">¿Eliminar esta nota?</span>
                    <button type="button" className={dangerButton} disabled={remove.isPending} onClick={() => remove.mutate(note.id)}>
                      Sí, eliminar
                    </button>
                    <button type="button" className={secondaryButton} onClick={() => setConfirmDelete(null)}>
                      No
                    </button>
                  </div>
                ) : null}
              </div>

              {note.previousValue || note.newValue || note.atDepth !== null ? (
                <p className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                  {note.previousValue || note.newValue ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-surface-container-high)] px-2 py-1 font-mono">
                      {note.previousValue ?? "—"}
                      <ArrowRight size={12} />
                      {note.newValue ?? "—"}
                    </span>
                  ) : null}
                  {note.atDepth !== null ? <span className="text-[var(--color-on-surface-variant)]">a {formatMeters(note.atDepth)}</span> : null}
                </p>
              ) : null}

              <div className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--color-on-surface-variant)]">Qué se cambió o se hizo</p>
                  <p className="mt-1 whitespace-pre-wrap">{note.change}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[var(--color-on-surface-variant)]">Por qué se decidió</p>
                  <p className="mt-1 whitespace-pre-wrap">{note.reason}</p>
                </div>
              </div>

              <p className="text-[11px] text-[var(--color-on-surface-variant)]">
                {note.decidedBy ? `Decidido por ${note.decidedBy} · ` : ""}
                Registrado por {note.createdByName ?? "—"} el {formatDate(note.createdAt)}
                {note.updatedByName && note.updatedAt !== note.createdAt ? ` · editado por ${note.updatedByName}` : ""}
              </p>
            </article>
          ))}
        </div>
      </div>
    </Modal>
  );
}
