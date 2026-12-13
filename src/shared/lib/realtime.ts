import { useEffect, useRef } from "react";
import { env } from "@/shared/config/env";
import { getAuthToken } from "@/shared/lib/authToken";

// ─── Avisos en tiempo real ───────────────────────────────────────────────────
// Una sola conexión para toda la aplicación. El servidor solo manda «algo cambió en este canal»;
// quien escucha vuelve a pedir sus datos por la API normal. Para otro módulo: otro nombre de canal.
type Listener = { channel: string; notify: () => void };

const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let retryTimer: number | undefined;
let attempts = 0;

function socketUrl() {
  const base = env.VITE_API_BASE_URL.replace(/\/+$/, "").replace(/\/api$/, "");
  return `${base.replace(/^http/, "ws")}/api/realtime`;
}

function connect() {
  window.clearTimeout(retryTimer);
  const token = getAuthToken();
  if (socket || !token || listeners.size === 0 || !navigator.onLine) return;

  const current = new WebSocket(socketUrl());
  socket = current;
  current.onopen = () => current.send(JSON.stringify({ type: "auth", token: getAuthToken() }));
  current.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as { type: string; channel?: string; channels?: string[] };
    if (message.type === "ready") attempts = 0;
    for (const listener of listeners) {
      // Al (re)conectar también se refresca: pudo haber cambios mientras no había conexión.
      if (message.type === "ready" ? message.channels?.includes(listener.channel) : listener.channel === message.channel) listener.notify();
    }
  };
  current.onclose = (event) => {
    if (socket !== current) return;
    socket = null;
    if (listeners.size === 0 || event.code === 4403) return;
    // 4401: el token venció. Al volver a pedir los datos la API lo renueva y la reconexión usa el nuevo.
    if (event.code === 4401) for (const listener of listeners) listener.notify();
    attempts += 1;
    retryTimer = window.setTimeout(connect, Math.min(30_000, 1_000 * 2 ** Math.min(attempts, 5)));
  };
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    attempts = 0;
    connect();
  });
}

export function useRealtime(channel: string, onChange: () => void, enabled = true) {
  const handler = useRef(onChange);
  handler.current = onChange;

  useEffect(() => {
    if (!enabled) return;
    const listener = { channel, notify: () => handler.current() };
    listeners.add(listener);
    connect();
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        window.clearTimeout(retryTimer);
        socket?.close();
        socket = null;
      }
    };
  }, [channel, enabled]);
}
