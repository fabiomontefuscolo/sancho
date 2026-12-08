import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  SettingsPanel,
  type ModelsBridgeState,
  type SettingsBridge,
} from "../../src/ui/components/settings-panel";
import type { CopilotAuthStatePayload } from "../../src/bridge/messages";
import type { ProviderConfig } from "../../src/types";

const savedConfig: ProviderConfig = {
  method: "api",
  providerId: "kimi",
  baseUrl: "https://api.moonshot.ai/v1",
  model: "kimi-k2",
  apiKeyRef: "kimi",
};

const copilotConfig: ProviderConfig = {
  method: "copilot",
  providerId: "copilot",
  baseUrl: "https://api.githubcopilot.com",
  model: "gpt-4.1",
  apiKeyRef: "copilot",
};

const emptyModels: ModelsBridgeState = {
  models: [],
  fetchedAt: null,
  error: null,
  loading: false,
};

function makeBridge(
  config: ProviderConfig | null = null,
  hasApiKey = false,
  copilotAuth: CopilotAuthStatePayload = { status: "disconnected" },
  models: ModelsBridgeState = emptyModels,
) {
  const listeners: Array<(state: { config: ProviderConfig | null; hasApiKey: boolean }) => void> =
    [];
  const bridge: SettingsBridge & {
    emitSettings: (config: ProviderConfig | null, hasApiKey: boolean) => void;
  } = {
    requestSettings: vi.fn(),
    saveSettings: vi.fn(),
    onSettings: (listener) => {
      listeners.push(listener);
      listener({ config, hasApiKey });
      return () => {};
    },
    emitSettings: (nextConfig, nextHasApiKey) => {
      listeners.forEach((listener) => listener({ config: nextConfig, hasApiKey: nextHasApiKey }));
    },
    copilotAuth,
    models,
    copilotAuthStart: vi.fn(),
    copilotAuthStatus: vi.fn(),
    copilotAuthDisconnect: vi.fn(),
    modelsList: vi.fn(),
  };
  return bridge;
}

describe("SettingsPanel", () => {
  it("shows only API fields when the api method is selected", async () => {
    render(<SettingsPanel bridge={makeBridge()} />);
    await userEvent.click(screen.getByRole("radio", { name: /api key/i }));
    expect(screen.getByLabelText(/^provider$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^api key$/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/native host/i)).not.toBeInTheDocument();
  });

  it("shows only ACP fields when the local agent method is selected", async () => {
    render(<SettingsPanel bridge={makeBridge()} />);
    await userEvent.click(screen.getByRole("radio", { name: /local agent/i }));
    expect(screen.getByLabelText(/native host/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^provider$/i)).not.toBeInTheDocument();
  });

  it("restores saved values on load", () => {
    render(<SettingsPanel bridge={makeBridge(savedConfig, true)} />);
    expect(screen.getByLabelText(/^provider$/i)).toHaveValue("kimi");
    expect(screen.getByLabelText(/model/i)).toHaveValue("kimi-k2");
    expect(screen.getByLabelText(/endpoint/i)).toHaveValue("https://api.moonshot.ai/v1");
  });

  it("saves the configuration including the api key", async () => {
    const bridge = makeBridge();
    render(<SettingsPanel bridge={bridge} />);
    await userEvent.click(screen.getByRole("radio", { name: /api key/i }));
    await userEvent.selectOptions(screen.getByLabelText(/^provider$/i), "deepseek");
    await userEvent.type(screen.getByLabelText(/model/i), "deepseek-chat");
    await userEvent.type(screen.getByLabelText(/^api key$/i), "sk-test");
    await userEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          method: "api",
          providerId: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-chat",
        }),
        "sk-test",
      ),
    );
  });

  it("prefills the default endpoint when switching providers", async () => {
    render(<SettingsPanel bridge={makeBridge()} />);
    await userEvent.click(screen.getByRole("radio", { name: /api key/i }));
    await userEvent.selectOptions(screen.getByLabelText(/^provider$/i), "openrouter");
    expect(screen.getByLabelText(/endpoint/i)).toHaveValue("https://openrouter.ai/api/v1");
  });

  it("shows the connect button and disclaimer for the copilot method", async () => {
    render(<SettingsPanel bridge={makeBridge()} />);
    await userEvent.click(screen.getByRole("radio", { name: /github copilot/i }));
    expect(screen.getByRole("button", { name: /connect with github/i })).toBeInTheDocument();
    expect(screen.getByText(/undocumented/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^provider$/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/native host/i)).not.toBeInTheDocument();
  });

  it("starts the device flow when connect is clicked", async () => {
    const bridge = makeBridge();
    render(<SettingsPanel bridge={bridge} />);
    await userEvent.click(screen.getByRole("radio", { name: /github copilot/i }));
    await userEvent.click(screen.getByRole("button", { name: /connect with github/i }));
    expect(bridge.copilotAuthStart).toHaveBeenCalled();
  });

  it("shows the verification code while the flow is pending", async () => {
    window.open = vi.fn();
    render(
      <SettingsPanel
        bridge={makeBridge(null, false, {
          status: "pending",
          userCode: "ABCD-EFGH",
          verificationUri: "https://github.com/login/device",
        })}
      />,
    );
    await userEvent.click(screen.getByRole("radio", { name: /github copilot/i }));
    expect(screen.getByText("ABCD-EFGH")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /github\.com\/login\/device/i })).toBeInTheDocument();
  });

  it("shows the model dropdown and disconnect when connected", async () => {
    render(
      <SettingsPanel
        bridge={makeBridge(
          null,
          false,
          { status: "connected" },
          { ...emptyModels, models: ["gpt-4.1", "claude-sonnet-4"] },
        )}
      />,
    );
    await userEvent.click(screen.getByRole("radio", { name: /github copilot/i }));
    expect(screen.getByText(/connected to github/i)).toBeInTheDocument();
    expect(screen.getByText(/undocumented/i)).toBeInTheDocument();
    const select = screen.getByLabelText(/model/i);
    await userEvent.selectOptions(select, "gpt-4.1");
    expect(select).toHaveValue("gpt-4.1");
  });

  it("falls back to a free-text model input when the model list is unavailable", async () => {
    render(
      <SettingsPanel
        bridge={makeBridge(null, false, { status: "connected" }, { ...emptyModels, error: "boom" })}
      />,
    );
    await userEvent.click(screen.getByRole("radio", { name: /github copilot/i }));
    const input = screen.getByLabelText(/model/i);
    expect(input.tagName).toBe("INPUT");
    await userEvent.type(input, "gpt-4.1");
    expect(input).toHaveValue("gpt-4.1");
  });

  it("preselects the saved copilot model and saves the copilot config", async () => {
    const bridge = makeBridge(
      { ...copilotConfig, model: "claude-sonnet-4" },
      false,
      { status: "connected" },
      { ...emptyModels, models: ["gpt-4.1", "claude-sonnet-4"] },
    );
    render(<SettingsPanel bridge={bridge} />);
    expect(screen.getByLabelText(/model/i)).toHaveValue("claude-sonnet-4");
    await userEvent.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() =>
      expect(bridge.saveSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          method: "copilot",
          providerId: "copilot",
          baseUrl: "https://api.githubcopilot.com",
          model: "claude-sonnet-4",
        }),
        undefined,
      ),
    );
  });

  it("disconnects via the bridge", async () => {
    const bridge = makeBridge(
      null,
      false,
      { status: "connected" },
      { ...emptyModels, models: ["gpt-4.1"] },
    );
    render(<SettingsPanel bridge={bridge} />);
    await userEvent.click(screen.getByRole("radio", { name: /github copilot/i }));
    await userEvent.click(screen.getByRole("button", { name: /disconnect/i }));
    expect(bridge.copilotAuthDisconnect).toHaveBeenCalled();
  });
});

describe("SettingsPanel model list UX (copilot)", () => {
  it("renders the cached list immediately with an updated-at line", () => {
    render(
      <SettingsPanel
        bridge={makeBridge(
          copilotConfig,
          false,
          { status: "connected" },
          {
            models: ["gpt-4.1", "gpt-4o"],
            fetchedAt: 1733683200000,
            error: null,
            loading: false,
          },
        )}
      />,
    );
    expect(screen.getByLabelText(/model/i)).toHaveValue("gpt-4.1");
    expect(screen.getByText(/updated/i)).toBeInTheDocument();
  });

  it("requests the cached list and then a live refresh on mount", () => {
    const bridge = makeBridge(
      copilotConfig,
      false,
      { status: "connected" },
      {
        ...emptyModels,
        models: ["gpt-4.1"],
        fetchedAt: 1,
      },
    );
    render(<SettingsPanel bridge={bridge} />);
    expect(bridge.modelsList).toHaveBeenCalledWith(false);
    expect(bridge.modelsList).toHaveBeenCalledWith(true);
  });

  it("issues a forced refresh from the Refresh button", async () => {
    const bridge = makeBridge(
      copilotConfig,
      false,
      { status: "connected" },
      {
        ...emptyModels,
        models: ["gpt-4.1"],
        fetchedAt: 1,
      },
    );
    render(<SettingsPanel bridge={bridge} />);
    vi.mocked(bridge.modelsList).mockClear();
    await userEvent.click(screen.getByRole("button", { name: /refresh/i }));
    expect(bridge.modelsList).toHaveBeenCalledTimes(1);
    expect(bridge.modelsList).toHaveBeenCalledWith(true);
  });

  it("disables the Refresh button while a fetch is in flight", () => {
    render(
      <SettingsPanel
        bridge={makeBridge(
          copilotConfig,
          false,
          { status: "connected" },
          {
            ...emptyModels,
            models: ["gpt-4.1"],
            fetchedAt: 1,
            loading: true,
          },
        )}
      />,
    );
    expect(screen.getByRole("button", { name: /refresh/i })).toBeDisabled();
  });

  it("shows the error line while keeping the last-known list", () => {
    render(
      <SettingsPanel
        bridge={makeBridge(
          copilotConfig,
          false,
          { status: "connected" },
          {
            models: ["gpt-4.1"],
            fetchedAt: 1,
            error: "boom",
            loading: false,
          },
        )}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
    expect(screen.getByLabelText(/model/i)).toHaveValue("gpt-4.1");
  });

  it("keeps a saved selection that is missing from the list, marked unavailable", () => {
    render(
      <SettingsPanel
        bridge={makeBridge(
          { ...copilotConfig, model: "old-model" },
          false,
          { status: "connected" },
          {
            ...emptyModels,
            models: ["gpt-4.1"],
            fetchedAt: 1,
          },
        )}
      />,
    );
    const select = screen.getByLabelText(/model/i);
    expect(select).toHaveValue("old-model");
    expect(screen.getByRole("option", { name: "old-model (unavailable)" })).toBeInTheDocument();
  });
});

describe("SettingsPanel model list UX (api)", () => {
  const openaiConfig: ProviderConfig = {
    method: "api",
    providerId: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    apiKeyRef: "openai",
  };

  it("renders the picker with refresh and updated-at when a list is available", () => {
    render(
      <SettingsPanel
        bridge={makeBridge(
          openaiConfig,
          true,
          { status: "disconnected" },
          {
            models: ["gpt-4o-mini", "gpt-4.1"],
            fetchedAt: 1733683200000,
            error: null,
            loading: false,
          },
        )}
      />,
    );
    const select = screen.getByLabelText(/model/i);
    expect(select.tagName).toBe("SELECT");
    expect(select).toHaveValue("gpt-4o-mini");
    expect(screen.getByRole("button", { name: /refresh/i })).toBeInTheDocument();
    expect(screen.getByText(/updated/i)).toBeInTheDocument();
  });

  it("marks a saved selection missing from the api list as unavailable", () => {
    render(
      <SettingsPanel
        bridge={makeBridge(
          { ...openaiConfig, model: "retired-model" },
          true,
          { status: "disconnected" },
          {
            ...emptyModels,
            models: ["gpt-4o-mini"],
            fetchedAt: 1,
          },
        )}
      />,
    );
    const select = screen.getByLabelText(/model/i);
    expect(select).toHaveValue("retired-model");
    expect(screen.getByRole("option", { name: "retired-model (unavailable)" })).toBeInTheDocument();
  });

  it("keeps manual entry for custom endpoints even when a list loads", () => {
    const customConfig: ProviderConfig = {
      method: "api",
      providerId: "custom",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "my-model",
      apiKeyRef: "custom",
    };
    render(
      <SettingsPanel
        bridge={makeBridge(
          customConfig,
          true,
          { status: "disconnected" },
          {
            ...emptyModels,
            models: ["a", "b"],
            fetchedAt: 1,
          },
        )}
      />,
    );
    const input = screen.getByLabelText(/model/i);
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveValue("my-model");
    expect(document.querySelectorAll("#sancho-model-suggestions option")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /refresh/i })).toBeInTheDocument();
  });

  it("shows a free-text input with a save-key hint and issues no list request without a key", () => {
    const bridge = makeBridge(openaiConfig, false);
    render(<SettingsPanel bridge={bridge} />);
    expect(screen.getByLabelText(/model/i).tagName).toBe("INPUT");
    expect(screen.getByText(/save the API key to list models/i)).toBeInTheDocument();
    expect(bridge.modelsList).not.toHaveBeenCalled();
  });

  it("keeps the text input and shows the error line when listing fails", () => {
    render(
      <SettingsPanel
        bridge={makeBridge(
          openaiConfig,
          true,
          { status: "disconnected" },
          {
            models: [],
            fetchedAt: null,
            error: "model list request failed (404)",
            loading: false,
          },
        )}
      />,
    );
    expect(screen.getByLabelText(/model/i).tagName).toBe("INPUT");
    expect(screen.getByRole("alert")).toHaveTextContent("model list request failed (404)");
  });

  it("re-requests the list when the saved connection changes", () => {
    const bridge = makeBridge(openaiConfig, true);
    render(<SettingsPanel bridge={bridge} />);
    expect(bridge.modelsList).toHaveBeenCalledWith(false);
    expect(bridge.modelsList).toHaveBeenCalledWith(true);
    vi.mocked(bridge.modelsList).mockClear();

    act(() =>
      bridge.emitSettings(
        {
          method: "api",
          providerId: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-chat",
          apiKeyRef: "deepseek",
        },
        true,
      ),
    );
    expect(bridge.modelsList).toHaveBeenCalledWith(false);
    expect(bridge.modelsList).toHaveBeenCalledWith(true);
  });
});

describe("Appearance placement", () => {
  it("does not render appearance settings inside the connection section", async () => {
    render(<SettingsPanel bridge={makeBridge()} />);
    expect(screen.queryByRole("heading", { name: /appearance/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /font size/i })).not.toBeInTheDocument();
  });
});

vi.mock("../../src/ui/hooks/useOptionsBridge", () => ({
  useOptionsBridge: () => ({
    actions: [],
    config: null,
    hasApiKey: false,
    error: null,
    copilotAuth: { status: "disconnected" },
    models: { models: [], fetchedAt: null, error: null, loading: false },
    upsertAction: vi.fn(),
    deleteAction: vi.fn(),
    saveSettings: vi.fn(),
    clearError: vi.fn(),
    copilotAuthStart: vi.fn(),
    copilotAuthStatus: vi.fn(),
    copilotAuthDisconnect: vi.fn(),
    modelsList: vi.fn(),
    subscribeActions: (listener: (actions: never[]) => void) => {
      listener([]);
      return () => {};
    },
    subscribeSettings: (listener: (state: { config: null; hasApiKey: boolean }) => void) => {
      listener({ config: null, hasApiKey: false });
      return () => {};
    },
  }),
}));

import { OptionsPage } from "../../entrypoints/options/main";

function installOptionsStorageMock() {
  const storage = {
    sync: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
    local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  };
  vi.stubGlobal("chrome", { storage });
}

describe("OptionsPage navigation", () => {
  it("links to a Custom instructions section between Appearance and Actions", async () => {
    installOptionsStorageMock();
    render(<OptionsPage />);
    const nav = document.querySelector(".options-nav");
    if (!nav) throw new Error("missing nav");
    const hrefs = Array.from(nav.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual([
      "#connection",
      "#websearch",
      "#appearance",
      "#instructions",
      "#actions",
      "#about",
    ]);
    expect(document.getElementById("instructions")).not.toBeNull();
    expect(
      await screen.findByRole("heading", { name: /custom instructions/i }),
    ).toBeInTheDocument();
  });
});
