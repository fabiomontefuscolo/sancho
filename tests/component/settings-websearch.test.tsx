import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WebSearchSection } from "../../src/ui/components/web-search-section";
import { installMockChrome } from "../unit/helpers/mock-chrome";

describe("WebSearchSection", () => {
  beforeEach(() => {
    installMockChrome();
  });

  it("renders the toggle disabled by default with the privacy notice", async () => {
    render(<WebSearchSection />);
    expect(await screen.findByRole("heading", { name: /web search/i })).toBeInTheDocument();
    const toggle = screen.getByRole("checkbox", { name: /let the agent search the web/i });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/search queries/i)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /instance url/i })).not.toBeInTheDocument();
  });

  it("persists enabling the toggle and reveals the instance URL field", async () => {
    const { stores } = installMockChrome();
    render(<WebSearchSection />);
    const toggle = await screen.findByRole("checkbox", { name: /let the agent search the web/i });
    await userEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.getByRole("textbox", { name: /instance url/i })).toBeInTheDocument();
    await waitFor(() =>
      expect(stores.sync.webSearchConfig).toMatchObject({ enabled: true, providerId: "searxng" }),
    );
  });

  it("persists the instance URL", async () => {
    const { stores } = installMockChrome();
    render(<WebSearchSection />);
    const toggle = await screen.findByRole("checkbox", { name: /let the agent search the web/i });
    await userEvent.click(toggle);
    const input = screen.getByRole("textbox", { name: /instance url/i });
    await userEvent.type(input, "http://localhost:8080");
    await waitFor(
      () =>
        expect(stores.sync.webSearchConfig).toMatchObject({
          enabled: true,
          instanceUrl: "http://localhost:8080",
        }),
      { timeout: 2000 },
    );
  });

  it("loads a stored config on mount", async () => {
    installMockChrome();
    await chrome.storage.sync.set({
      webSearchConfig: {
        enabled: true,
        providerId: "searxng",
        instanceUrl: "http://10.0.0.2:8888",
      },
    });
    render(<WebSearchSection />);
    const toggle = await screen.findByRole("checkbox", { name: /let the agent search the web/i });
    expect(toggle).toBeChecked();
    expect(screen.getByRole("textbox", { name: /instance url/i })).toHaveValue(
      "http://10.0.0.2:8888",
    );
  });

  it("reflects external changes to the stored config", async () => {
    render(<WebSearchSection />);
    const toggle = await screen.findByRole("checkbox", { name: /let the agent search the web/i });
    expect(toggle).not.toBeChecked();
    await chrome.storage.sync.set({
      webSearchConfig: {
        enabled: true,
        providerId: "searxng",
        instanceUrl: "http://127.0.0.1:9000",
      },
    });
    await waitFor(() => expect(toggle).toBeChecked());
    expect(screen.getByRole("textbox", { name: /instance url/i })).toHaveValue(
      "http://127.0.0.1:9000",
    );
  });

  it("offers all four providers once enabled", async () => {
    render(<WebSearchSection />);
    const toggle = await screen.findByRole("checkbox", { name: /let the agent search the web/i });
    await userEvent.click(toggle);
    const select = screen.getByRole("combobox", { name: /provider/i });
    const options = Array.from(select.querySelectorAll("option")).map((option) =>
      option.getAttribute("value"),
    );
    expect(options).toEqual(["searxng", "serpapi", "brave", "llm-native"]);
  });

  it("shows an API key field for SerpAPI and stores the key locally", async () => {
    const { stores } = installMockChrome();
    render(<WebSearchSection />);
    const toggle = await screen.findByRole("checkbox", { name: /let the agent search the web/i });
    await userEvent.click(toggle);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /provider/i }), "serpapi");
    const keyInput = screen.getByLabelText(/api key/i);
    await userEvent.type(keyInput, "secret-serpapi-key");
    await userEvent.tab();
    await waitFor(() =>
      expect(stores.local["apiKey:serpapi"]).toEqual({ key: "secret-serpapi-key" }),
    );
    expect(stores.sync.webSearchConfig).toMatchObject({
      providerId: "serpapi",
      apiKeyRef: "serpapi",
    });
    expect(JSON.stringify(stores.sync.webSearchConfig)).not.toContain("secret-serpapi-key");
  });

  it("shows an API key field for Brave Search and stores the key locally", async () => {
    const { stores } = installMockChrome();
    render(<WebSearchSection />);
    const toggle = await screen.findByRole("checkbox", { name: /let the agent search the web/i });
    await userEvent.click(toggle);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /provider/i }), "brave");
    const keyInput = screen.getByLabelText(/api key/i);
    await userEvent.type(keyInput, "secret-brave-key");
    await userEvent.tab();
    await waitFor(() => expect(stores.local["apiKey:brave"]).toEqual({ key: "secret-brave-key" }));
    expect(stores.sync.webSearchConfig).toMatchObject({ providerId: "brave", apiKeyRef: "brave" });
    expect(JSON.stringify(stores.sync.webSearchConfig)).not.toContain("secret-brave-key");
  });

  it("flags llm-native when the current connection lacks native search", async () => {
    installMockChrome();
    await chrome.storage.sync.set({
      providerConfig: {
        method: "api",
        providerId: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4o-mini",
        apiKeyRef: "openai",
      },
    });
    render(<WebSearchSection />);
    const toggle = await screen.findByRole("checkbox", { name: /let the agent search the web/i });
    await userEvent.click(toggle);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: /provider/i }),
      "llm-native",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /does not support native web search/i,
    );
  });

  it("does not flag llm-native for a supported connection", async () => {
    installMockChrome();
    await chrome.storage.sync.set({
      providerConfig: {
        method: "api",
        providerId: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "openai/gpt-4o",
        apiKeyRef: "openrouter",
      },
    });
    render(<WebSearchSection />);
    const toggle = await screen.findByRole("checkbox", { name: /let the agent search the web/i });
    await userEvent.click(toggle);
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: /provider/i }),
      "llm-native",
    );
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });
});
