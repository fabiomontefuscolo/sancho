import { beforeEach, describe, expect, it } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import { saveWebSearchConfig } from "../../src/storage/settings";
import { saveApiKey } from "../../src/storage/local";
import { createSearchProvider, isWebSearchToolAvailable } from "../../src/search/factory";
import { SearchKeyMissingError, SearchNotConfiguredError } from "../../src/search/base";
import { BraveSearchProvider } from "../../src/search/brave";
import { SearxngSearchProvider } from "../../src/search/searxng";
import { SerpApiSearchProvider } from "../../src/search/serpapi";

describe("createSearchProvider", () => {
  beforeEach(() => installMockChrome());

  it("throws SearchNotConfiguredError (disabled) when the toggle is off", async () => {
    const error = await createSearchProvider().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SearchNotConfiguredError);
    expect((error as SearchNotConfiguredError).reason).toBe("disabled");
  });

  it("builds a SearXNG provider from the instance URL", async () => {
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
    expect(await createSearchProvider()).toBeInstanceOf(SearxngSearchProvider);
  });

  it("throws SearchNotConfiguredError (incomplete) when the instance URL is missing", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "searxng" });
    const error = await createSearchProvider().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SearchNotConfiguredError);
    expect((error as SearchNotConfiguredError).reason).toBe("incomplete");
  });

  it("builds a SerpAPI provider from the stored key", async () => {
    await saveApiKey("serpapi", "secret-key");
    await saveWebSearchConfig({ enabled: true, providerId: "serpapi", apiKeyRef: "serpapi" });
    expect(await createSearchProvider()).toBeInstanceOf(SerpApiSearchProvider);
  });

  it("throws SearchKeyMissingError when the referenced key is absent", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "serpapi", apiKeyRef: "serpapi" });
    await expect(createSearchProvider()).rejects.toBeInstanceOf(SearchKeyMissingError);
  });

  it("throws SearchNotConfiguredError (incomplete) when the key ref is absent", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "serpapi" });
    const error = await createSearchProvider().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SearchNotConfiguredError);
    expect((error as SearchNotConfiguredError).reason).toBe("incomplete");
  });

  it("builds a Brave provider from the stored key", async () => {
    await saveApiKey("brave", "secret-key");
    await saveWebSearchConfig({ enabled: true, providerId: "brave", apiKeyRef: "brave" });
    expect(await createSearchProvider()).toBeInstanceOf(BraveSearchProvider);
  });

  it("throws SearchKeyMissingError when the Brave key is absent", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "brave", apiKeyRef: "brave" });
    await expect(createSearchProvider()).rejects.toBeInstanceOf(SearchKeyMissingError);
  });

  it("treats llm-native as unsupported for the extension tool", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "llm-native" });
    const error = await createSearchProvider().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SearchNotConfiguredError);
    expect((error as SearchNotConfiguredError).reason).toBe("unsupported");
  });

  it("throws when no provider is selected", async () => {
    await saveWebSearchConfig({ enabled: true });
    const error = await createSearchProvider().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SearchNotConfiguredError);
    expect((error as SearchNotConfiguredError).reason).toBe("incomplete");
  });
});

describe("isWebSearchToolAvailable", () => {
  beforeEach(() => installMockChrome());

  it("is false while disabled", async () => {
    expect(await isWebSearchToolAvailable()).toBe(false);
  });

  it("is true for a configured SearXNG provider", async () => {
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
    expect(await isWebSearchToolAvailable()).toBe(true);
  });

  it("is false for SearXNG without an instance URL", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "searxng" });
    expect(await isWebSearchToolAvailable()).toBe(false);
  });

  it("is true for SerpAPI only when the key exists", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "serpapi", apiKeyRef: "serpapi" });
    expect(await isWebSearchToolAvailable()).toBe(false);
    await saveApiKey("serpapi", "secret-key");
    expect(await isWebSearchToolAvailable()).toBe(true);
  });

  it("is true for Brave only when the key exists", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "brave", apiKeyRef: "brave" });
    expect(await isWebSearchToolAvailable()).toBe(false);
    await saveApiKey("brave", "secret-key");
    expect(await isWebSearchToolAvailable()).toBe(true);
  });

  it("is false for llm-native", async () => {
    await saveWebSearchConfig({ enabled: true, providerId: "llm-native" });
    expect(await isWebSearchToolAvailable()).toBe(false);
  });
});
