import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import { isPersistentKeepAliveRunning, stopPersistentKeepAlive } from "../../src/agent/keepalive";
import background from "../../entrypoints/background";

interface FakeUiPort {
  name: string;
  postMessage: ReturnType<typeof vi.fn>;
  onMessage: { addListener: ReturnType<typeof vi.fn> };
  onDisconnect: { addListener(listener: () => void): void };
  fireDisconnect(): void;
}

function makeUiPort(name = "sancho-ui"): FakeUiPort {
  const disconnectListeners: Array<() => void> = [];
  return {
    name,
    postMessage: vi.fn(),
    onMessage: { addListener: vi.fn() },
    onDisconnect: {
      addListener(listener: () => void) {
        disconnectListeners.push(listener);
      },
    },
    fireDisconnect() {
      disconnectListeners.forEach((listener) => listener());
    },
  };
}

type OnConnectListener = (port: chrome.runtime.Port) => void;

function registeredOnConnectListener(): OnConnectListener {
  const addListener = vi.mocked(chrome.runtime.onConnect.addListener);
  const listener = addListener.mock.calls[0]?.[0];
  if (!listener) throw new Error("background did not register an onConnect listener");
  return listener as OnConnectListener;
}

describe("background keepalive wiring", () => {
  beforeEach(() => {
    installMockChrome();
    vi.useFakeTimers();
    const definition = background as unknown as { main?: () => void };
    if (typeof definition.main === "function") {
      definition.main();
    } else {
      (background as unknown as () => void)();
    }
  });

  afterEach(() => {
    stopPersistentKeepAlive();
    vi.useRealTimers();
  });

  it("holds the keepalive while a UI port is connected and releases it on disconnect", () => {
    const onConnect = registeredOnConnectListener();
    const port = makeUiPort();

    onConnect(port as unknown as chrome.runtime.Port);
    expect(isPersistentKeepAliveRunning()).toBe(true);

    port.fireDisconnect();
    expect(isPersistentKeepAliveRunning()).toBe(false);
  });

  it("keeps the keepalive running until the last UI port disconnects", () => {
    const onConnect = registeredOnConnectListener();
    const panel = makeUiPort();
    const options = makeUiPort();

    onConnect(panel as unknown as chrome.runtime.Port);
    onConnect(options as unknown as chrome.runtime.Port);
    panel.fireDisconnect();
    expect(isPersistentKeepAliveRunning()).toBe(true);

    options.fireDisconnect();
    expect(isPersistentKeepAliveRunning()).toBe(false);
  });

  it("ignores ports that are not UI ports", () => {
    const onConnect = registeredOnConnectListener();
    const other = makeUiPort("some-other-port");

    onConnect(other as unknown as chrome.runtime.Port);
    expect(isPersistentKeepAliveRunning()).toBe(false);
    other.fireDisconnect();
    expect(isPersistentKeepAliveRunning()).toBe(false);
  });
});
