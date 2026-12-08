import { describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useOptionsBridge } from "../../src/ui/hooks/useOptionsBridge";
import { installMockPort, type MockPort, type MockPortHarness } from "./helpers/mock-port";
import type { ProviderConfig } from "../../src/types";

const config: ProviderConfig = {
  method: "api",
  providerId: "kimi",
  baseUrl: "https://api.moonshot.ai/v1",
  model: "kimi-k2",
  apiKeyRef: "kimi",
};

describe("useOptionsBridge reconnection", () => {
  let harness: MockPortHarness;
  let port: MockPort;

  function setup() {
    harness = installMockPort();
    port = harness.ports[0] as MockPort;
    return renderHook(() => useOptionsBridge());
  }

  it("posts actions.list and settings.get on mount and again after a reconnect", async () => {
    setup();
    expect(port.sent).toContainEqual(expect.objectContaining({ type: "actions.list" }));
    expect(port.sent).toContainEqual(expect.objectContaining({ type: "settings.get" }));

    port.simulateDisconnect();
    await waitFor(() => expect(harness.ports.length).toBe(2));

    const reconnected = harness.latest();
    await waitFor(() =>
      expect(reconnected.sent).toContainEqual(expect.objectContaining({ type: "actions.list" })),
    );
    expect(reconnected.sent).toContainEqual(expect.objectContaining({ type: "settings.get" }));
  });

  it("delivers a settings save issued after a reconnect", async () => {
    const { result } = setup();
    port.simulateDisconnect();
    await waitFor(() => expect(harness.ports.length).toBe(2));

    act(() => result.current.saveSettings(config, "sk-test"));
    expect(harness.latest().sent).toContainEqual(
      expect.objectContaining({
        type: "settings.set",
        payload: expect.objectContaining({ apiKey: "sk-test" }),
      }),
    );
    expect(result.current.error).toBeNull();
  });

  it("surfaces a visible error when a save cannot be delivered", async () => {
    const { result } = setup();
    harness.invalidateContext();
    port.simulateDisconnect();
    await waitFor(() => expect(harness.ports.length).toBe(1));

    act(() => result.current.saveSettings(config));
    await waitFor(() =>
      expect(result.current.error).toMatch(/could not reach the background service/i),
    );
  });
});
