import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Bell } from "lucide-react";
import { useAuth } from "@/features/auth/context/AuthContext";
import { getDrillingActivity, type DrillingActivity } from "@/features/sondajes/api/activityApi";
import { describeActivity } from "@/features/sondajes/lib/activity";
import { useRealtime } from "@/shared/lib/realtime";
import { useToast } from "@/shared/ui/toast/ToastProvider";

// Lo que se actualiza solo en pantalla cuando llega un cambio. Los formularios abiertos no se tocan.
const LIVE_KEYS = ["activity", "holes", "campaigns", "summary"];

const who = (item: DrillingActivity) => item.actorName ?? "Alguien";
// El pozo, o el nombre del programa, persona o equipo que cambió.
const subject = (item: DrillingActivity) => item.holeCode ?? item.label ?? "Sondajes";

export function ActivityBell() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { showSuccess } = useToast();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  const storageKey = `marte.sondajes.avisos.${user?.id ?? ""}`;
  const [seen, setSeen] = useState(() => Number(localStorage.getItem(storageKey) ?? 0));
  const query = useQuery({ queryKey: ["sondajes", "activity"], queryFn: getDrillingActivity, retry: false });
  const items = query.data ?? [];
  const isMine = (item: DrillingActivity) => item.actorId === user?.id;
  const unread = items.filter((item) => item.seq > seen && !isMine(item)).length;

  useRealtime("sondajes", () => {
    for (const key of LIVE_KEYS) void queryClient.invalidateQueries({ queryKey: ["sondajes", key] });
  });

  // Aviso emergente solo para lo que llega mientras la pantalla está abierta, no para lo ya existente.
  const announced = useRef<number | null>(null);
  useEffect(() => {
    if (!query.data) return;
    const previous = announced.current;
    announced.current = Math.max(previous ?? 0, ...query.data.map((item) => item.seq));
    if (previous === null) return;
    const fresh = query.data.filter((item) => item.seq > previous && item.actorId !== user?.id);
    if (fresh.length === 0) return;
    const [first] = fresh;
    showSuccess(fresh.length === 1 ? `${subject(first)}: ${who(first)} ${describeActivity(first)}` : `${fresh.length} cambios nuevos en Sondajes`);
  }, [query.data, showSuccess, user?.id]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Lo que era nuevo al abrir queda resaltado mientras la lista está a la vista.
  const [highlightFrom, setHighlightFrom] = useState(0);
  const toggle = () => {
    if (!open) {
      setHighlightFrom(seen);
      const newest = Math.max(seen, ...items.map((item) => item.seq));
      setSeen(newest);
      localStorage.setItem(storageKey, String(newest));
    }
    setOpen((value) => !value);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={toggle}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl text-[var(--color-on-surface-variant)] transition hover:bg-[var(--color-surface-container-high)] hover:text-[var(--color-on-surface)]"
        aria-label={unread ? `Avisos de Sondajes: ${unread} nuevos` : "Avisos de Sondajes"}
        aria-haspopup="true"
        aria-expanded={open}
        title="Avisos de Sondajes"
      >
        <Bell size={17} />
        {unread ? (
          <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="fixed inset-x-3 top-16 z-50 max-h-[70vh] overflow-y-auto rounded-xl border border-[var(--color-border-soft)] bg-[var(--color-surface-container-low)] p-1 shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96">
          <p className="px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-[var(--color-on-surface-variant)]">Sondajes · últimos 7 días</p>
          {query.isError ? <p className="px-3 pb-3 text-sm text-rose-600">No se pudieron cargar los avisos.</p> : null}
          {!query.isError && items.length === 0 ? (
            <p className="px-3 pb-3 text-sm text-[var(--color-on-surface-variant)]">{query.isLoading ? "Cargando…" : "No hay cambios recientes."}</p>
          ) : null}
          {items.map((item) => (
            <button
              key={item.seq}
              type="button"
              onClick={() => {
                setOpen(false);
                navigate(item.holeId ? `/sondajes/pozos/${item.holeId}` : "/sondajes");
              }}
              className={`block w-full rounded-lg px-3 py-2 text-left transition hover:bg-[var(--color-surface-container-high)] ${
                item.seq > highlightFrom && !isMine(item) ? "border-l-2 border-[var(--color-primary)]" : ""
              }`}
            >
              <span className="block text-sm text-[var(--color-on-surface)]">
                <strong>{subject(item)}</strong>: {isMine(item) ? "Tú" : who(item)} — {describeActivity(item)}
              </span>
              <span className="block text-[11px] text-[var(--color-on-surface-variant)]">
                {new Date(item.at).toLocaleString("es-BO", { dateStyle: "medium", timeStyle: "short" })}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
