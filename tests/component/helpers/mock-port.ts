import { vi } from "vitest";

export interface MockPort {
  name: string;
  sent: unknown[];
  disconnected: boolean;
  postMessage(message: unknown): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
  disconnect(): void;
  emit(message: unknown): void;
  simulateDisconnect(): void;
}

export interface MockPortHarness extends MockPort {
  ports: MockPort[];
  latest(): MockPort;
  invalidateContext(): void;
}

function createMockPort(): MockPort {
  const messageListeners: Array<(message: unknown) => void> = [];
  const disconnectListeners: Array<() => void> = [];
  const port: MockPort = {
    name: "sancho-ui",
    sent: [],
    disconnected: false,
    postMessage(message: unknown) {
      if (port.disconnected) throw new Error("Attempting to use a disconnected port object");
      port.sent.push(message);
    },
    onMessage: {
      addListener(listener: (message: unknown) => void) {
        messageListeners.push(listener);
      },
    },
    onDisconnect: {
      addListener(listener: () => void) {
        disconnectListeners.push(listener);
      },
    },
    disconnect() {
      port.disconnected = true;
    },
    emit(message: unknown) {
      if (port.disconnected) return;
      messageListeners.forEach((listener) => listener(message));
    },
    simulateDisconnect() {
      if (port.disconnected) return;
      port.disconnected = true;
      disconnectListeners.forEach((listener) => listener());
    },
  };
  return port;
}

export function installMockPort(): MockPortHarness {
  const ports: MockPort[] = [createMockPort()];
  const runtime = {
    id: "test-extension" as string | undefined,
    connect: vi.fn(() => {
      const index = runtime.connect.mock.calls.length - 1;
      if (index >= ports.length) ports.push(createMockPort());
      return ports[index];
    }),
    openOptionsPage: vi.fn(),
  };
  vi.stubGlobal("chrome", { runtime });

  const first = ports[0] as MockPortHarness;
  first.ports = ports;
  first.latest = () => {
    const latest = ports[ports.length - 1];
    if (!latest) throw new Error("no mock ports created");
    return latest;
  };
  first.invalidateContext = () => {
    runtime.id = undefined;
  };
  return first;
}
