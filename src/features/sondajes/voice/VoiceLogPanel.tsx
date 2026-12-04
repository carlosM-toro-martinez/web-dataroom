import { useSearchParams } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Plus, Save, Trash2, Wand2 } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";
import { useDrillingHolesQuery } from "@/features/sondajes/hooks/useSondajes";
import { useGeologyLogQuery, useGeologySync, useSaveGeologyLogMutation } from "@/features/sondajes/hooks/useGeology";
import { mergeGeologyLog, toLogPayload } from "@/features/sondajes/lib/geology";
import type { LogInterval } from "@/features/sondajes/model/geology.schema";
import { fieldClass, panelClass, primaryButton, secondaryButton } from "@/features/sondajes/components/ui";
import { useToast } from "@/shared/ui/toast/ToastProvider";
import { TERMS, type TermKind } from "@/features/sondajes/voice/glossary";
import { MAX_MINERALS, MAX_STRUCTURES, parseLog, validateRows, type LogRowDraft } from "@/features/sondajes/voice/parseLog";

const optionsOf = (kind: TermKind) => [...new Map(TERMS.filter((term) => term.kind === kind).map((term) => [term.code, term.label])).entries()];

function CodeInput({ value, onChange, list, placeholder }: { value: string; onChange: (value: string) => void; list: string; placeholder?: string }) {
  return <input className={`${fieldClass} px-2 py-1.5 text-xs`} value={value} list={list} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} />;
}

const emptyDraft = (from: string): LogRowDraft => ({
  fromDepth: from, toDepth: "", lithology: "", texture: "", support: "", alteration1: "", alteration1Int: "", alteration2: "", alteration2Int: "",
  minerals: [], structures: [], description: "", raw: "", notes: []
});

const number = (value: string) => {
  const parsed = Number(value);
  return value.trim() === "" || Number.isNaN(parsed) ? null : parsed;
};

function toInterval(row: LogRowDraft, dataSet: string | null, who: string | null): LogInterval {
  return {
    fromDepth: Number(row.fromDepth),
    toDepth: Number(row.toDepth),
    dataSet,
    lithology: row.lithology.trim() || null,
    texture: row.texture.trim() || null,
    support: row.support.trim() || null,
    alteration1: row.alteration1.trim() || null,
    alteration1Int: number(row.alteration1Int),
    alteration2: row.alteration2.trim() || null,
    alteration2Int: number(row.alteration2Int),
    minerals: row.minerals.filter((m) => m.mineral.trim()).map((m) => ({ mineral: m.mineral.trim(), pct: m.pct.trim() || null, style: m.style.trim() || null })),
    structures: row.structures.filter((s) => s.type.trim()).map((s) => ({ type: s.type.trim(), angle: number(s.angle), fracCount: number(s.fracCount) })),
    description: row.description.trim() || null,
    loggedBy: who,
    loggedAt: new Date().toISOString()
  } as LogInterval;
}

// Del texto dictado a las filas del logueo: se revisa y se corrige a mano, y solo entonces se guarda en el pozo.
export function VoiceLogPanel({ text }: { text: string }) {
  const { user, can } = useAuth();
  const { showError, showSuccess } = useToast();
  const holes = useDrillingHolesQuery();
  const [urlParams] = useSearchParams();
  const [holeId, setHoleId] = useState(urlParams.get("hole") ?? "");
  const logQuery = useGeologyLogQuery(holeId, Boolean(holeId));
  const sync = useGeologySync();
  const saveLog = useSaveGeologyLogMutation();
  const [draft, setDraft] = useState<LogRowDraft[]>([]);
  const [confirming, setConfirming] = useState(false);

  const log = useMemo(() => (holeId ? mergeGeologyLog(holeId, logQuery.data ?? [], sync.queue) : null), [holeId, logQuery.data, sync.queue]);
  const loggedTo = log && log.rows.length ? Math.max(...log.rows.map((row) => row.toDepth)) : null;
  const preview = useMemo(() => parseLog(text, loggedTo), [text, loggedTo]);
  const problems = useMemo(() => validateRows(draft, loggedTo), [draft, loggedTo]);
  const canSave = can("geologiaSondajes", "update") || can("geologiaSondajes", "create");
  const hole = holes.data?.find((item) => item.id === holeId);

  useEffect(() => setConfirming(false), [draft, holeId]);

  const lithologies = useMemo(() => optionsOf("lithology"), []);
  const alterations = useMemo(() => optionsOf("alteration"), []);
  const minerals = useMemo(() => optionsOf("mineral"), []);
  const styles = useMemo(() => optionsOf("style"), []);
  const textures = useMemo(() => optionsOf("texture"), []);
  const supports = useMemo(() => optionsOf("support"), []);
  const structures = useMemo(() => optionsOf("structure"), []);

  const update = (index: number, patch: Partial<LogRowDraft>) => setDraft((rows) => rows.map((row, position) => (position === index ? { ...row, ...patch } : row)));

  async function save() {
    if (!holeId || !log || draft.length === 0 || problems.length) return;
    const dataSet = log.rows.at(-1)?.dataSet ?? "LIP";
    const added = draft.map((row) => toInterval(row, dataSet, user?.nombre ?? null));
    try {
      await saveLog.mutateAsync({ holeId, rows: [...log.rows, ...added].map(toLogPayload) });
      if (navigator.onLine) {
        const result = await sync.runSync();
        if (result?.failed) showError(`Guardado en el dispositivo, pero el servidor lo rechazó: ${result.errors[0]}`);
        else showSuccess(`${added.length} tramo(s) agregados al logueo de ${hole?.code ?? "el pozo"}.`);
      } else {
        showSuccess("Guardado en este dispositivo: se enviará cuando haya conexión.");
      }
      setDraft([]);
      setConfirming(false);
    } catch (error) {
      showError(error instanceof Error ? error.message : "No se pudo guardar el logueo.");
    }
  }

  return (
    <section className={`${panelClass} space-y-3 p-4`}>
      <h2 className="text-base font-extrabold">4 · Del dictado al logueo (experimental)</h2>
      <p className="text-xs text-[var(--color-on-surface-variant)]">
        Así se ordenaría lo dictado en las filas del quick log. Solo se muestra lo que se dijo: no se inventa ningún dato. Revise y corrija, y solo entonces guarde.
      </p>

      <label className="block text-xs font-bold">
        Pozo donde se guardaría
        <select className={`${fieldClass} mt-1 font-normal`} value={holeId} onChange={(event) => setHoleId(event.target.value)}>
          <option value="">— elija un pozo —</option>
          {(holes.data ?? []).map((item) => (
            <option key={item.id} value={item.id}>
              {item.code}
            </option>
          ))}
        </select>
      </label>
      {holeId ? (
        <p className="text-xs text-[var(--color-on-surface-variant)]">
          {logQuery.isLoading ? "Leyendo el logueo del pozo…" : loggedTo !== null ? `Este pozo ya está logueado hasta ${loggedTo} m. Lo nuevo debe empezar ahí.` : "Este pozo todavía no tiene logueo."}
        </p>
      ) : null}

      {preview.warnings.length ? (
        <ul className="list-disc space-y-1 rounded-xl bg-amber-500/10 py-2 pl-7 pr-3 text-xs text-amber-700">
          {preview.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      {preview.rows.length ? (
        <div className="overflow-x-auto rounded-xl border border-[var(--color-border-soft)]">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="bg-[var(--color-surface-container-high)] text-[10px] uppercase tracking-wider text-[var(--color-on-surface-variant)]">
              <tr>
                <th className="px-3 py-2">Desde</th>
                <th className="px-3 py-2">Hasta</th>
                <th className="px-3 py-2">Litología</th>
                <th className="px-3 py-2">Alteraciones</th>
                <th className="px-3 py-2">Minerales</th>
                <th className="px-3 py-2">Textura / soporte / estructura</th>
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((row, index) => (
                <tr key={index} className="border-t border-[var(--color-border-soft)] align-top">
                  <td className="px-3 py-2 font-mono">{row.fromDepth || "—"}</td>
                  <td className="px-3 py-2 font-mono">{row.toDepth || "—"}</td>
                  <td className="px-3 py-2 font-bold">{row.lithology || "—"}</td>
                  <td className="px-3 py-2">{[row.alteration1 && `${row.alteration1}${row.alteration1Int ? ` ${row.alteration1Int}` : ""}`, row.alteration2 && `${row.alteration2}${row.alteration2Int ? ` ${row.alteration2Int}` : ""}`].filter(Boolean).join(", ") || "—"}</td>
                  <td className="px-3 py-2">{row.minerals.map((m) => `${m.mineral}${m.pct ? ` ${m.pct}%` : ""}${m.style ? ` ${m.style}` : ""}`).join(", ") || "—"}</td>
                  <td className="px-3 py-2">{[row.texture, row.support, ...row.structures.map((s) => `${s.type}${s.angle ? ` ${s.angle}°` : ""}`)].filter(Boolean).join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-[var(--color-on-surface-variant)]">Cuando haya texto aparecerán aquí las filas.</p>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" className={secondaryButton} disabled={!preview.rows.length} onClick={() => setDraft(preview.rows.map((row) => ({ ...row })))}>
          <Wand2 size={15} /> Pasar a revisión
        </button>
        {draft.length ? (
          <button type="button" className={secondaryButton} onClick={() => setDraft([])}>
            Descartar
          </button>
        ) : null}
      </div>

      {draft.length ? (
        <div className="space-y-3 rounded-2xl border border-[var(--color-primary)]/40 p-3">
          <p className="text-sm font-extrabold">Revisión: corrija lo que haga falta</p>
          <datalist id="vl-lith">{lithologies.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</datalist>
          <datalist id="vl-alt">{alterations.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</datalist>
          <datalist id="vl-min">{minerals.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</datalist>
          <datalist id="vl-style">{styles.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</datalist>
          <datalist id="vl-tex">{textures.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</datalist>
          <datalist id="vl-sup">{supports.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</datalist>
          <datalist id="vl-str">{structures.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</datalist>

          {draft.map((row, index) => (
            <article key={index} className="space-y-2 rounded-xl border border-[var(--color-border-soft)] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold">Tramo {index + 1}</span>
                <button type="button" className="text-rose-600" aria-label="Quitar tramo" onClick={() => setDraft((rows) => rows.filter((_, position) => position !== index))}>
                  <Trash2 size={15} />
                </button>
              </div>
              {row.raw ? <p className="rounded-lg bg-[var(--color-surface-container-high)] px-2 py-1 text-[11px] text-[var(--color-on-surface-variant)]">Dictado: «{row.raw}»</p> : null}
              {row.notes.map((note) => (
                <p key={note} className="text-[11px] text-amber-700">{note}</p>
              ))}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="text-[10px] font-bold uppercase">Desde<input className={`${fieldClass} px-2 py-1.5 text-xs`} inputMode="decimal" value={row.fromDepth} onChange={(event) => update(index, { fromDepth: event.target.value })} /></label>
                <label className="text-[10px] font-bold uppercase">Hasta<input className={`${fieldClass} px-2 py-1.5 text-xs`} inputMode="decimal" value={row.toDepth} onChange={(event) => update(index, { toDepth: event.target.value })} /></label>
                <label className="text-[10px] font-bold uppercase">Litología<CodeInput value={row.lithology} list="vl-lith" onChange={(value) => update(index, { lithology: value })} /></label>
                <label className="text-[10px] font-bold uppercase">Textura<CodeInput value={row.texture} list="vl-tex" onChange={(value) => update(index, { texture: value })} /></label>
                <label className="text-[10px] font-bold uppercase">Soporte<CodeInput value={row.support} list="vl-sup" onChange={(value) => update(index, { support: value })} /></label>
                <label className="text-[10px] font-bold uppercase">Alteración 1<CodeInput value={row.alteration1} list="vl-alt" onChange={(value) => update(index, { alteration1: value })} /></label>
                <label className="text-[10px] font-bold uppercase">Intens. 1 (1–5)<input className={`${fieldClass} px-2 py-1.5 text-xs`} inputMode="numeric" value={row.alteration1Int} onChange={(event) => update(index, { alteration1Int: event.target.value })} /></label>
                <label className="text-[10px] font-bold uppercase">Alteración 2<CodeInput value={row.alteration2} list="vl-alt" onChange={(value) => update(index, { alteration2: value })} /></label>
                <label className="text-[10px] font-bold uppercase">Intens. 2 (1–5)<input className={`${fieldClass} px-2 py-1.5 text-xs`} inputMode="numeric" value={row.alteration2Int} onChange={(event) => update(index, { alteration2Int: event.target.value })} /></label>
              </div>
              <p className="text-[10px] font-bold uppercase">Minerales (hasta {MAX_MINERALS})</p>
              {row.minerals.map((mineral, position) => (
                <div key={position} className="grid grid-cols-[1fr_70px_1fr_auto] items-end gap-2">
                  <CodeInput value={mineral.mineral} list="vl-min" placeholder="Mineral" onChange={(value) => update(index, { minerals: row.minerals.map((m, k) => (k === position ? { ...m, mineral: value } : m)) })} />
                  <input className={`${fieldClass} px-2 py-1.5 text-xs`} placeholder="%" value={mineral.pct} onChange={(event) => update(index, { minerals: row.minerals.map((m, k) => (k === position ? { ...m, pct: event.target.value } : m)) })} />
                  <CodeInput value={mineral.style} list="vl-style" placeholder="Estilo" onChange={(value) => update(index, { minerals: row.minerals.map((m, k) => (k === position ? { ...m, style: value } : m)) })} />
                  <button type="button" className="px-1 text-rose-600" aria-label="Quitar mineral" onClick={() => update(index, { minerals: row.minerals.filter((_, k) => k !== position) })}>
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              {row.minerals.length < MAX_MINERALS ? (
                <button type="button" className="text-xs font-semibold text-[var(--color-primary)]" onClick={() => update(index, { minerals: [...row.minerals, { mineral: "", pct: "", style: "" }] })}>
                  + Agregar mineral
                </button>
              ) : null}
              <p className="text-[10px] font-bold uppercase">Estructuras (hasta {MAX_STRUCTURES})</p>
              {row.structures.map((structure, position) => (
                <div key={position} className="grid grid-cols-[1fr_80px_80px_auto] items-end gap-2">
                  <CodeInput value={structure.type} list="vl-str" placeholder="Tipo" onChange={(value) => update(index, { structures: row.structures.map((s, k) => (k === position ? { ...s, type: value } : s)) })} />
                  <input className={`${fieldClass} px-2 py-1.5 text-xs`} placeholder="Ángulo" value={structure.angle} onChange={(event) => update(index, { structures: row.structures.map((s, k) => (k === position ? { ...s, angle: event.target.value } : s)) })} />
                  <input className={`${fieldClass} px-2 py-1.5 text-xs`} placeholder="N.º frac." value={structure.fracCount} onChange={(event) => update(index, { structures: row.structures.map((s, k) => (k === position ? { ...s, fracCount: event.target.value } : s)) })} />
                  <button type="button" className="px-1 text-rose-600" aria-label="Quitar estructura" onClick={() => update(index, { structures: row.structures.filter((_, k) => k !== position) })}>
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              {row.structures.length < MAX_STRUCTURES ? (
                <button type="button" className="text-xs font-semibold text-[var(--color-primary)]" onClick={() => update(index, { structures: [...row.structures, { type: "", angle: "", fracCount: "" }] })}>
                  + Agregar estructura
                </button>
              ) : null}
              <label className="block text-[10px] font-bold uppercase">
                Observaciones
                <input className={`${fieldClass} px-2 py-1.5 text-xs font-normal normal-case`} value={row.description} onChange={(event) => update(index, { description: event.target.value })} />
              </label>
            </article>
          ))}

          <button type="button" className={secondaryButton} onClick={() => setDraft((rows) => [...rows, emptyDraft(rows.at(-1)?.toDepth ?? "")])}>
            <Plus size={15} /> Agregar tramo
          </button>

          {problems.length ? (
            <ul className="list-disc space-y-1 rounded-xl bg-rose-500/10 py-2 pl-7 pr-3 text-xs font-semibold text-rose-600">
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600">
              <CheckCircle2 size={14} /> Todo en orden para guardar.
            </p>
          )}

          {!holeId ? <p className="text-xs font-semibold text-amber-700">Elija el pozo para poder guardar.</p> : null}
          {!canSave ? <p className="text-xs font-semibold text-amber-700">Su usuario no tiene permiso para editar el logueo.</p> : null}
          {!confirming ? (
            <button type="button" className={primaryButton} disabled={!holeId || !canSave || problems.length > 0 || saveLog.isPending} onClick={() => setConfirming(true)}>
              <Save size={16} /> Guardar en el logueo del pozo
            </button>
          ) : (
            <div className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3">
              <p className="flex items-start gap-2 text-sm font-semibold">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                Se agregarán {draft.length} tramo(s) al logueo real de {hole?.code}, firmados con su nombre. Esto no es una simulación.
              </p>
              <div className="flex gap-2">
                <button type="button" className={primaryButton} disabled={saveLog.isPending || sync.isSyncing} onClick={() => void save()}>
                  {saveLog.isPending || sync.isSyncing ? "Guardando…" : "Sí, guardar"}
                </button>
                <button type="button" className={secondaryButton} onClick={() => setConfirming(false)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
