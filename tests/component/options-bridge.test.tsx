import { describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useOptionsBridge } from "../../src/ui/hooks/useOptionsBridge";
import { makeEnvelope } from "../../src/bridge/messages";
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

describe("useOptionsBridge models state", () => {
  let harness: MockPortHarness;
  let port: MockPort;

  function setup(savedConfig: ProviderConfig | null = config) {
    harness = installMockPort();
    port = harness.ports[0] as MockPort;
    const rendered = renderHook(() => useOptionsBridge());
    if (savedConfig) {
      act(() =>
        port.emit(
          makeEnvelope("event", "settings.state", { config: savedConfig, hasApiKey: true }),
        ),
      );
    }
    return rendered;
  }

  it("posts settings.models.list and tracks loading until the state event arrives", () => {
    const { result } = setup();
    act(() => result.current.modelsList(true));
    expect(port.sent).toContainEqual(
      expect.objectContaining({ type: "settings.models.list", payload: { refresh: true } }),
    );
    expect(result.current.models.loading).toBe(true);

    act(() =>
      port.emit(makeEnvelope("event", "settings.models.state", { models: ["a"], fetchedAt: 100 })),
    );
    expect(result.current.models).toMatchObject({
      models: ["a"],
      fetchedAt: 100,
      error: null,
      loading: false,
    });
  });

  it("ignores a stale state whose fetchedAt is older than the one held", () => {
    const { result } = setup();
    act(() =>
      port.emit(
        makeEnvelope("event", "settings.models.state", { models: ["fresh"], fetchedAt: 200 }),
      ),
    );
    act(() =>
      port.emit(
        makeEnvelope("event", "settings.models.state", { models: ["stale"], fetchedAt: 100 }),
      ),
    );
    expect(result.current.models.models).toEqual(["fresh"]);
    expect(result.current.models.fetchedAt).toBe(200);
  });

  it("resets the list when a request targets a different saved connection", () => {
    const { result } = setup();
    act(() =>
      port.emit(
        makeEnvelope("event", "settings.models.state", { models: ["kimi-k2"], fetchedAt: 100 }),
      ),
    );
    expect(result.current.models.models).toEqual(["kimi-k2"]);

    act(() =>
      port.emit(
        makeEnvelope("event", "settings.state", {
          config: {
            method: "api",
            providerId: "openai",
            baseUrl: "https://api.openai.com/v1",
            model: "gpt-4o-mini",
            apiKeyRef: "openai",
          },
          hasApiKey: true,
        }),
      ),
    );
    act(() => result.current.modelsList(false));
    expect(result.current.models).toMatchObject({ models: [], fetchedAt: null, loading: true });
  });

  it("clears loading when the request cannot be delivered", async () => {
    const { result } = setup();
    harness.invalidateContext();
    port.simulateDisconnect();
    await waitFor(() => expect(harness.ports.length).toBe(1));

    act(() => result.current.modelsList(true));
    expect(result.current.models.loading).toBe(false);
    expect(result.current.error).toMatch(/could not reach the background service/i);
  });
});
