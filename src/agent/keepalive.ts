import { logEvent } from "./log";

const KEEPALIVE_INTERVAL_MS = 20_000;
export const KEEPALIVE_GRACE_MS = 15 * 60_000;

export function startKeepAlive(): () => void {
  const interval = setInterval(() => {
    void chrome.runtime.getPlatformInfo();
  }, KEEPALIVE_INTERVAL_MS);
  return () => clearInterval(interval);
}

let persistentInterval: ReturnType<typeof setInterval> | null = null;
let graceTimer: ReturnType<typeof setTimeout> | null = null;
let acpGraceEnabled = false;
const holds = new Set<object>();

function ensureInterval(): void {
  if (persistentInterval) return;
  persistentInterval = setInterval(() => {
    void chrome.runtime.getPlatformInfo();
  }, KEEPALIVE_INTERVAL_MS);
  logEvent("persistent keep-alive started");
}

function stopIntervalIfUnneeded(): void {
  if (holds.size > 0 || graceTimer) return;
  if (persistentInterval) {
    clearInterval(persistentInterval);
    persistentInterval = null;
    logEvent("persistent keep-alive stopped");
  }
}

export function holdKeepAlive(token: object): void {
  holds.add(token);
  ensureInterval();
}

export function releaseKeepAlive(token: object): void {
  holds.delete(token);
  stopIntervalIfUnneeded();
}

export function startPersistentKeepAlive(): void {
  acpGraceEnabled = true;
  ensureInterval();
  touchKeepAlive();
}

export function touchKeepAlive(): void {
  if (!acpGraceEnabled || !persistentInterval) return;
  if (graceTimer) clearTimeout(graceTimer);
  graceTimer = setTimeout(() => {
    graceTimer = null;
    stopIntervalIfUnneeded();
  }, KEEPALIVE_GRACE_MS);
}

export function stopPersistentKeepAlive(): void {
  acpGraceEnabled = false;
  if (graceTimer) {
    clearTimeout(graceTimer);
    graceTimer = null;
  }
  stopIntervalIfUnneeded();
}

export function isPersistentKeepAliveRunning(): boolean {
  return persistentInterval !== null;
}
