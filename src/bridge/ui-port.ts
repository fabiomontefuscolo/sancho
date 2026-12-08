import { isEnvelope, UI_PORT_NAME, type AnyEnvelope } from "./messages";

export type UiPortStatus = "connecting" | "connected" | "reconnecting" | "dead";

export type UiPortPost = (envelope: AnyEnvelope) => boolean;

export interface UiPortManagerOptions {
  onMessage: (envelope: AnyEnvelope) => void;
  /**
   * Called after every successful (re)connect. May fire synchronously during
   * createUiPortManager(); use the provided post function (not the manager
   * variable) to issue resync requests.
   */
  onConnect: (isReconnect: boolean, post: UiPortPost) => void;
  onStatusChange?: (status: UiPortStatus) => void;
}

export interface UiPortManager {
  post(envelope: AnyEnvelope): boolean;
  status(): UiPortStatus;
  dispose(): void;
}

const BACKOFF_MS = [0, 250, 1_000, 2_000, 5_000];
const STABLE_RESET_MS = 5_000;

function contextAvailable(): boolean {
  try {
    return (
      typeof chrome !== "undefined" &&
      typeof chrome.runtime?.id === "string" &&
      chrome.runtime.id.length > 0
    );
  } catch {
    return false;
  }
}

export function createUiPortManager(options: UiPortManagerOptions): UiPortManager {
  let currentStatus: UiPortStatus = "connecting";
  let port: chrome.runtime.Port | null = null;
  let attempt = 0;
  let everConnected = false;
  let disposed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let stableTimer: ReturnType<typeof setTimeout> | null = null;

  function setStatus(next: UiPortStatus): void {
    if (currentStatus === next) return;
    currentStatus = next;
    options.onStatusChange?.(next);
  }

  function clearReconnectTimer(): void {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function clearStableTimer(): void {
    if (stableTimer) {
      clearTimeout(stableTimer);
      stableTimer = null;
    }
  }

  function scheduleReconnect(): void {
    if (disposed || reconnectTimer) return;
    const delay = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] ?? 5_000;
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function handleDisconnect(): void {
    if (disposed) return;
    port = null;
    clearStableTimer();
    if (!contextAvailable()) {
      setStatus("dead");
      return;
    }
    setStatus("reconnecting");
    scheduleReconnect();
  }

  function connect(): chrome.runtime.Port | null {
    if (disposed) return null;
    if (port) return port;
    if (!contextAvailable()) {
      setStatus("dead");
      return null;
    }
    let next: chrome.runtime.Port;
    try {
      next = chrome.runtime.connect({ name: UI_PORT_NAME });
    } catch {
      setStatus("dead");
      return null;
    }
    port = next;
    next.onMessage.addListener((raw: unknown) => {
      if (disposed || !isEnvelope(raw)) return;
      options.onMessage(raw);
    });
    next.onDisconnect.addListener(() => {
      if (port === next) handleDisconnect();
    });
    setStatus("connected");
    stableTimer = setTimeout(() => {
      stableTimer = null;
      attempt = 0;
    }, STABLE_RESET_MS);
    options.onConnect(everConnected, post);
    everConnected = true;
    return next;
  }

  function post(envelope: AnyEnvelope): boolean {
    if (disposed || currentStatus === "dead") return false;
    if (port) {
      try {
        port.postMessage(envelope);
        return true;
      } catch {
        port = null;
      }
    }
    clearReconnectTimer();
    const live = connect();
    if (!live) return false;
    try {
      live.postMessage(envelope);
      return true;
    } catch {
      return false;
    }
  }

  function dispose(): void {
    disposed = true;
    clearReconnectTimer();
    clearStableTimer();
    const live = port;
    port = null;
    try {
      live?.disconnect();
    } catch {
      // port already gone
    }
  }

  connect();

  return { post, status: () => currentStatus, dispose };
}
