import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEnvelope, type AnyEnvelope } from "../../src/bridge/messages";
import { createUiPortManager, type UiPortManager } from "../../src/bridge/ui-port";

interface FakePort {
  name: string;
  sent: unknown[];
  disconnected: boolean;
  postMessage(message: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
  disconnect(): void;
  emit(message: unknown): void;
  drop(): void;
}

function makeFakePort(): FakePort {
  const messageListeners: Array<(message: unknown) => void> = [];
  const disconnectListeners: Array<() => void> = [];
  const port: FakePort = {
    name: "sancho-ui",
    sent: [],
    disconnected: false,
    postMessage(message: unknown) {
      if (port.disconnected) throw new Error("Attempting to use a disconnected port object");
      port.sent.push(message);
    },
    onMessage: {
      addListener(listener) {
        messageListeners.push(listener);
      },
    },
    onDisconnect: {
      addListener(listener) {
        disconnectListeners.push(listener);
      },
    },
    disconnect() {
      port.disconnected = true;
    },
    emit(message: unknown) {
      messageListeners.forEach((listener) => listener(message));
    },
    drop() {
      if (port.disconnected) return;
      port.disconnected = true;
      disconnectListeners.forEach((listener) => listener());
    },
  };
  return port;
}

function installChromeRuntime(options: { id?: string | undefined } = {}) {
  const ports: FakePort[] = [];
  const runtime = {
    id: "id" in options ? options.id : ("test-extension" as string | undefined),
    connect: vi.fn(() => {
      const port = makeFakePort();
      ports.push(port);
      return port as unknown as chrome.runtime.Port;
    }),
  };
  vi.stubGlobal("chrome", { runtime });
  return { ports, runtime };
}

function portAt(ports: FakePort[], index: number): FakePort {
  const port = ports[index];
  if (!port) throw new Error(`expected a fake port at index ${index}`);
  return port;
}

function chatSendEnvelope(): AnyEnvelope {
  return makeEnvelope("request", "chat.send", { text: "hi", tabId: 1, conversationId: "" });
}

describe("createUiPortManager", () => {
  let managers: UiPortManager[];

  const track = (manager: UiPortManager): UiPortManager => {
    managers.push(manager);
    return manager;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    managers = [];
  });

  afterEach(() => {
    for (const manager of managers) manager.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("connects on creation and reports the first connect as non-reconnect", () => {
    const { ports } = installChromeRuntime();
    const onConnect = vi.fn();
    const manager = track(createUiPortManager({ onMessage: vi.fn(), onConnect }));

    expect(ports).toHaveLength(1);
    expect(manager.status()).toBe("connected");
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(onConnect).toHaveBeenCalledWith(false, expect.any(Function));
  });

  it("routes well-formed envelopes to onMessage and drops malformed ones", () => {
    const { ports } = installChromeRuntime();
    const onMessage = vi.fn();
    track(createUiPortManager({ onMessage, onConnect: vi.fn() }));

    const envelope = makeEnvelope("event", "chat.done", {
      messageId: "m1",
      conversationId: "c1",
    });
    portAt(ports, 0).emit(envelope);
    portAt(ports, 0).emit({ definitely: "not an envelope" });

    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMessage).toHaveBeenCalledWith(envelope);
  });

  it("reconnects immediately after a disconnect and reports a reconnect", () => {
    const { ports } = installChromeRuntime();
    const onConnect = vi.fn();
    const onStatusChange = vi.fn();
    const manager = track(createUiPortManager({ onMessage: vi.fn(), onConnect, onStatusChange }));

    portAt(ports, 0).drop();
    expect(manager.status()).toBe("reconnecting");
    expect(onStatusChange).toHaveBeenCalledWith("reconnecting");

    vi.advanceTimersByTime(0);
    expect(ports).toHaveLength(2);
    expect(manager.status()).toBe("connected");
    expect(onConnect).toHaveBeenNthCalledWith(2, true, expect.any(Function));
  });

  it("backs off 0/250/1000/2000/5000ms while connections stay unstable", () => {
    const { ports } = installChromeRuntime();
    track(createUiPortManager({ onMessage: vi.fn(), onConnect: vi.fn() }));

    const dropAndAdvance = (ms: number, expectedConnects: number) => {
      ports[ports.length - 1]?.drop();
      if (ms > 1) {
        vi.advanceTimersByTime(ms - 1);
        expect(ports.length).toBe(expectedConnects - 1);
      }
      vi.advanceTimersByTime(1);
      expect(ports.length).toBe(expectedConnects);
    };

    dropAndAdvance(0, 2);
    dropAndAdvance(250, 3);
    dropAndAdvance(1_000, 4);
    dropAndAdvance(2_000, 5);
    dropAndAdvance(5_000, 6);
    dropAndAdvance(5_000, 7);
  });

  it("resets the backoff after a connection stays stable", () => {
    const { ports } = installChromeRuntime();
    track(createUiPortManager({ onMessage: vi.fn(), onConnect: vi.fn() }));

    portAt(ports, 0).drop();
    vi.advanceTimersByTime(0);
    expect(ports).toHaveLength(2);

    vi.advanceTimersByTime(5_000);
    portAt(ports, 1).drop();
    vi.advanceTimersByTime(0);
    expect(ports).toHaveLength(3);
  });

  it("posts envelopes on the live port and returns true", () => {
    const { ports } = installChromeRuntime();
    const manager = track(createUiPortManager({ onMessage: vi.fn(), onConnect: vi.fn() }));

    const envelope = chatSendEnvelope();
    expect(manager.post(envelope)).toBe(true);
    expect(portAt(ports, 0).sent).toContainEqual(envelope);
  });

  it("reconnects immediately when post() races a pending reconnect", () => {
    const { ports } = installChromeRuntime();
    const manager = track(createUiPortManager({ onMessage: vi.fn(), onConnect: vi.fn() }));

    portAt(ports, 0).drop();
    const envelope = chatSendEnvelope();
    expect(manager.post(envelope)).toBe(true);
    expect(ports).toHaveLength(2);
    expect(portAt(ports, 1).sent).toContainEqual(envelope);

    vi.advanceTimersByTime(10_000);
    expect(ports).toHaveLength(2);
  });

  it("retries once on a stale port whose postMessage throws", () => {
    const { ports } = installChromeRuntime();
    const manager = track(createUiPortManager({ onMessage: vi.fn(), onConnect: vi.fn() }));

    portAt(ports, 0).disconnected = true;
    const envelope = chatSendEnvelope();
    expect(manager.post(envelope)).toBe(true);
    expect(ports).toHaveLength(2);
    expect(portAt(ports, 1).sent).toContainEqual(envelope);
  });

  it("goes dead on context invalidation: no reconnects, post() returns false", () => {
    const { ports, runtime } = installChromeRuntime();
    const onStatusChange = vi.fn();
    const manager = track(
      createUiPortManager({ onMessage: vi.fn(), onConnect: vi.fn(), onStatusChange }),
    );

    runtime.id = undefined;
    portAt(ports, 0).drop();

    expect(manager.status()).toBe("dead");
    expect(onStatusChange).toHaveBeenCalledWith("dead");
    vi.advanceTimersByTime(60_000);
    expect(ports).toHaveLength(1);
    expect(manager.post(chatSendEnvelope())).toBe(false);
    expect(runtime.connect).toHaveBeenCalledTimes(1);
  });

  it("goes dead when chrome.runtime.connect throws", () => {
    const { runtime } = installChromeRuntime();
    runtime.connect.mockImplementation(() => {
      throw new Error("Extension context invalidated.");
    });
    const onConnect = vi.fn();
    const manager = track(createUiPortManager({ onMessage: vi.fn(), onConnect }));

    expect(manager.status()).toBe("dead");
    expect(onConnect).not.toHaveBeenCalled();
    expect(manager.post(chatSendEnvelope())).toBe(false);
  });

  it("dispose cancels a pending reconnect and silences the port", () => {
    const { ports } = installChromeRuntime();
    const onMessage = vi.fn();
    const manager = createUiPortManager({ onMessage, onConnect: vi.fn() });

    portAt(ports, 0).drop();
    manager.dispose();
    vi.advanceTimersByTime(60_000);
    expect(ports).toHaveLength(1);
    expect(manager.post(chatSendEnvelope())).toBe(false);
    expect(manager.status()).not.toBe("connected");
  });

  it("dispose disconnects a live port and ignores late messages", () => {
    const { ports } = installChromeRuntime();
    const onMessage = vi.fn();
    const manager = createUiPortManager({ onMessage, onConnect: vi.fn() });

    manager.dispose();
    expect(portAt(ports, 0).disconnected).toBe(true);
    portAt(ports, 0).emit(
      makeEnvelope("event", "chat.done", { messageId: "m", conversationId: "c" }),
    );
    expect(onMessage).not.toHaveBeenCalled();
    expect(manager.post(chatSendEnvelope())).toBe(false);
  });
});
