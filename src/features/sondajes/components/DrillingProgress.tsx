import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Pencil } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";
import { getDrillingProgress, setRealDepth, type HoleProgress } from "@/features/sondajes/api/activityApi";
import { Field, Modal, fieldClass, primaryButton, secondaryButton, toNumberOrNull } from "@/features/sondajes/components/ui";
import { useRealtime } from "@/shared/lib/realtime";
import { useToast } from "@/shared/ui/toast/ToastProvider";

const meters = (value: number) => `${(Math.round(value * 10) / 10).toLocaleString("es-BO")} m`;

const isOpen = (hole: HoleProgress) => hole.status !== "COMPLETED" && hole.status !== "ABANDONED";

// Lo que falta respecto a lo perforado. En un pozo terminado sin número a mano, los partes no se
// exigen: se toma lo que ya muestra.
function lag(hole: HoleProgress) {
  const strict = isOpen(hole) || hole.realDepth !== null;
  const behind = (value: number) => Math.max(0, Math.round((hole.drilled - value) * 10) / 10);
  return { shift: strict ? behind(hole.shiftDepth) : 0, geology: strict ? behind(hole.geologyDepth) : 0, logged: behind(hole.logged) };
}

// Avance en tiempo real: lo perforado de verdad contra los partes, el reporte geológico y el logueo.
export function DrillingProgress() {
  const queryClient = useQueryClient();
  const { can } = useAuth();
  const canEdit = can("avanceSondajes", "update");
  const query = useQuery({ queryKey: ["sondajes", "progress"], queryFn: getDrillingProgress, retry: false });
  const refresh = () => {
    for (const key of ["progress", "holes", "campaigns", "summary"]) void queryClient.invalidateQueries({ queryKey: ["sondajes", key] });
  };
  useRealtime("sondajes", refresh);
  // null: cerrado; "": abierto sin pozo elegido.
  const [editing, setEditing] = useState<string | null>(null);

  const holes = query.data;
  // Sin conexión no se muestra: el conteo se calcula en el servidor.
  if (!holes || holes.length === 0) return null;

  const drilled = holes.reduce((sum, hole) => sum + hole.drilled, 0);
  const sum = (key: keyof ReturnType<typeof lag>) => holes.reduce((total, hole) => total + lag(hole)[key], 0);
  const totals = [
    { label: "Perforado real", value: drilled, missing: null },
    { label: "Partes de perforación", value: drilled - sum("shift"), missing: sum("shift") },
    { label: "Reporte geológico", value: drilled - sum("geology"), missing: sum("geology") },
    { label: "Logueado", value: drilled - sum("logged"), missing: sum("logged") }
  ];
  // Los pozos en movimiento: en perforación o con algo atrasado.
  const active = holes
    .filter((hole) => hole.status === "DRILLING" || Object.values(lag(hole)).some((value) => value >= 1))
    .sort((a, b) => Number(b.status === "DRILLING") - Number(a.status === "DRILLING") || a.code.localeCompare(b.code));
  const muted = "text-[var(--color-on-surface-variant)]";

  return (
    <section className="rounded-2xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] p-4 shadow-sm">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-2">
          <h2 className="flex items-center gap-2 font-headline text-base font-extrabold text-[var(--color-on-surface)]">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" aria-hidden />
            Avance en tiempo real
          </h2>
          {canEdit ? (
            <button type="button" className={secondaryButton} onClick={() => setEditing("")}>
              <Pencil size={14} />
              Actualizar metros perforados
            </button>
          ) : null}
        </div>
        <dl className="flex flex-wrap gap-6">
          {totals.map((total) => (
            <div key={total.label}>
              <dt className={`text-[10px] font-bold uppercase tracking-widest ${muted}`}>{total.label}</dt>
              <dd className={`text-2xl font-extrabold tabular-nums ${total.missing === null ? "text-[var(--color-primary)]" : "text-[var(--color-on-surface)]"}`}>{meters(total.value)}</dd>
              {total.missing !== null ? (
                <dd className={`text-xs font-bold tabular-nums ${total.missing >= 1 ? "text-amber-600" : "text-emerald-600"}`}>{total.missing >= 1 ? `faltan ${meters(total.missing)}` : "al día"}</dd>
              ) : null}
            </div>
          ))}
        </dl>
      </div>
      {active.length ? (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {active.map((hole) => {
            const missing = lag(hole);
            const rows = [
              { label: "Partes", value: hole.shiftDepth, missing: missing.shift },
              { label: "Rep. geológico", value: hole.geologyDepth, missing: missing.geology },
              { label: "Logueo", value: hole.logged, missing: missing.logged }
            // En un terminado sin número a mano solo se mira el logueo.
            ].filter((row) => row.label === "Logueo" || isOpen(hole) || hole.realDepth !== null);
            return (
              <li key={hole.holeId} className="rounded-xl bg-[var(--color-surface-container-high)] px-3 py-2 text-[var(--color-on-surface)]">
                <div className="flex items-baseline justify-between gap-2">
                  <Link to={`/sondajes/pozos/${hole.holeId}`} className="text-sm font-bold hover:text-[var(--color-primary)]">{hole.code}</Link>
                  <span className={`text-[11px] ${muted}`}>{hole.status === "DRILLING" ? "En perforación" : ""}</span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="text-lg font-extrabold tabular-nums text-[var(--color-primary)]">{meters(hole.drilled)}</span>
                  {canEdit ? (
                    <button type="button" onClick={() => setEditing(hole.holeId)} className="inline-flex items-center gap-1 text-xs font-bold text-[var(--color-primary)]">
                      <Pencil size={12} />
                      Actualizar
                    </button>
                  ) : null}
                </div>
                <p className={`text-[11px] ${muted}`}>
                  {hole.realDepth !== null && hole.realDepthAt
                    ? `Anotado el ${new Date(hole.realDepthAt).toLocaleDateString("es-BO", { day: "2-digit", month: "2-digit" })}${hole.realDepthBy ? ` por ${hole.realDepthBy}` : ""}`
                    : "Según los partes"}
                </p>
                {rows.map((row) => (
                  <div key={row.label} className="mt-1.5">
                    <div className="flex justify-between gap-2 text-xs tabular-nums">
                      <span>{row.label} {meters(row.value)}</span>
                      <span className={row.missing >= 1 ? "font-bold text-amber-600" : "text-emerald-600"}>{row.missing >= 1 ? `faltan ${meters(row.missing)}` : "✓"}</span>
                    </div>
                    <span className="mt-0.5 block h-1.5 overflow-hidden rounded-full bg-[var(--color-border-soft)]" aria-hidden>
                      <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${hole.drilled ? Math.max(0, 100 - (row.missing / hole.drilled) * 100) : 0}%` }} />
                    </span>
                  </div>
                ))}
              </li>
            );
          })}
        </ul>
      ) : null}
      {editing !== null ? <RealDepthModal holes={holes} initial={editing} onClose={() => setEditing(null)} onSaved={refresh} /> : null}
    </section>
  );
}

function RealDepthModal({ holes, initial, onClose, onSaved }: { holes: HoleProgress[]; initial: string; onClose: () => void; onSaved: () => void }) {
  const { showError, showSuccess } = useToast();
  const [holeId, setHoleId] = useState(initial);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const hole = holes.find((item) => item.holeId === holeId);
  // Los terminados no se ofrecen en la lista: se quedan con lo que ya muestran.
  const options = holes.filter((item) => isOpen(item) || item.holeId === initial).sort((a, b) => Number(b.status === "DRILLING") - Number(a.status === "DRILLING") || a.code.localeCompare(b.code));
  const reported = hole ? Math.max(hole.shiftDepth, hole.geologyDepth) : 0;
  const depth = toNumberOrNull(value);
  const valid = hole !== undefined && depth !== null && !Number.isNaN(depth) && depth > 0 && depth >= reported;

  async function save(next: number | null) {
    if (!hole) return;
    setBusy(true);
    try {
      await setRealDepth(hole.holeId, next);
      showSuccess(next === null ? `${hole.code}: vuelve a contar según los partes.` : `${hole.code}: ${meters(next)} perforados.`);
      onSaved();
      onClose();
    } catch (error) {
      const message = (error as { response?: { data?: { error?: string } } }).response?.data?.error;
      showError(message ?? "No se pudo guardar. Se necesita conexión.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      icon={<Pencil size={20} />}
      title="Actualizar metros perforados"
      subtitle="Lo que realmente lleva el pozo, desde la boca"
      footer={
        <>
          {hole && hole.realDepth !== null ? (
            <button type="button" className={`${secondaryButton} mr-auto`} disabled={busy} onClick={() => save(null)}>
              Quitar el número a mano
            </button>
          ) : null}
          <button type="button" className={secondaryButton} onClick={onClose}>Cancelar</button>
          <button type="button" className={primaryButton} disabled={busy || !valid} onClick={() => save(depth as number)}>Guardar</button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Pozo" required>
          <select className={fieldClass} value={holeId} onChange={(event) => { setHoleId(event.target.value); setValue(""); }}>
            <option value="">Elija un pozo</option>
            {options.map((item) => (
              <option key={item.holeId} value={item.holeId}>{item.code}{item.status === "DRILLING" ? " (en perforación)" : ""}</option>
            ))}
          </select>
        </Field>
        {hole ? (
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            Ahora muestra {meters(hole.drilled)}. Partes de perforación: {meters(hole.shiftDepth)} · Reporte geológico: {meters(hole.geologyDepth)} · Logueo: {meters(hole.logged)}.
          </p>
        ) : null}
        <Field label="Metros perforados reales (total)" required>
          <input className={`${fieldClass} font-mono text-lg`} inputMode="decimal" value={value} onChange={(event) => setValue(event.target.value)} placeholder={hole ? String(hole.drilled) : ""} />
        </Field>
        {hole && depth !== null && !Number.isNaN(depth) && depth < reported ? (
          <p className="text-xs font-bold text-rose-600">No puede ser menos que lo que ya dicen los partes ({meters(reported)}). Si ese número está mal, corrija el parte.</p>
        ) : null}
      </div>
    </Modal>
  );
}
