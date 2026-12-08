import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import {
  holdKeepAlive,
  isPersistentKeepAliveRunning,
  releaseKeepAlive,
  startKeepAlive,
  startPersistentKeepAlive,
  stopPersistentKeepAlive,
  touchKeepAlive,
} from "../../src/agent/keepalive";

describe("keepalive", () => {
  beforeEach(() => {
    installMockChrome();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("pings the runtime periodically to reset the service worker idle timer", async () => {
    const stop = startKeepAlive();
    expect(chrome.runtime.getPlatformInfo).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(chrome.runtime.getPlatformInfo).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(chrome.runtime.getPlatformInfo).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(chrome.runtime.getPlatformInfo).toHaveBeenCalledTimes(3);
  });
});

describe("keepalive holds", () => {
  const tokens: object[] = [];
  const token = (): object => {
    const t = {};
    tokens.push(t);
    return t;
  };

  beforeEach(() => {
    installMockChrome();
    vi.useFakeTimers();
  });

  afterEach(() => {
    for (const t of tokens.splice(0)) releaseKeepAlive(t);
    stopPersistentKeepAlive();
    vi.useRealTimers();
  });

  const pingCount = () => vi.mocked(chrome.runtime.getPlatformInfo).mock.calls.length;

  it("starts the liveness interval while a hold exists and stops after release", async () => {
    const t = token();
    holdKeepAlive(t);
    expect(isPersistentKeepAliveRunning()).toBe(true);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(pingCount()).toBe(2);

    releaseKeepAlive(t);
    expect(isPersistentKeepAliveRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(pingCount()).toBe(2);
  });

  it("keeps the interval running past the ACP grace expiry while held", async () => {
    startPersistentKeepAlive();
    const t = token();
    holdKeepAlive(t);

    await vi.advanceTimersByTimeAsync(16 * 60_000);
    expect(isPersistentKeepAliveRunning()).toBe(true);
    const before = pingCount();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(pingCount()).toBe(before + 1);
  });

  it("stops at grace expiry when the hold was already released", async () => {
    startPersistentKeepAlive();
    const t = token();
    holdKeepAlive(t);
    releaseKeepAlive(t);
    expect(isPersistentKeepAliveRunning()).toBe(true);

    await vi.advanceTimersByTimeAsync(16 * 60_000);
    expect(isPersistentKeepAliveRunning()).toBe(false);
  });

  it("treats duplicate holds of the same token as a single hold", async () => {
    const t = token();
    holdKeepAlive(t);
    holdKeepAlive(t);
    releaseKeepAlive(t);
    expect(isPersistentKeepAliveRunning()).toBe(false);
  });

  it("refcounts distinct tokens independently", async () => {
    const a = token();
    const b = token();
    holdKeepAlive(a);
    holdKeepAlive(b);
    releaseKeepAlive(a);
    expect(isPersistentKeepAliveRunning()).toBe(true);
    releaseKeepAlive(b);
    expect(isPersistentKeepAliveRunning()).toBe(false);
  });

  it("ignores releases of unknown tokens", () => {
    releaseKeepAlive({});
    expect(isPersistentKeepAliveRunning()).toBe(false);
  });

  it("does not leave a grace tail for non-ACP holds after release", async () => {
    const t = token();
    holdKeepAlive(t);
    touchKeepAlive();
    releaseKeepAlive(t);
    expect(isPersistentKeepAliveRunning()).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(isPersistentKeepAliveRunning()).toBe(false);
  });
});
