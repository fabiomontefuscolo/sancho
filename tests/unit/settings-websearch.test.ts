import { beforeEach, describe, expect, it } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import {
  getWebSearchConfig,
  onWebSearchConfigChanged,
  saveWebSearchConfig,
} from "../../src/storage/settings";

describe("web search config storage (sync)", () => {
  beforeEach(() => installMockChrome());

  it("defaults to disabled with no provider", async () => {
    expect(await getWebSearchConfig()).toEqual({ enabled: false });
  });

  it("round-trips a searxng config", async () => {
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
    expect(await getWebSearchConfig()).toEqual({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "http://localhost:8080",
    });
  });

  it("drops unknown provider ids on read", async () => {
    await chrome.storage.sync.set({
      webSearchConfig: { enabled: true, providerId: "altavista" },
    });
    expect(await getWebSearchConfig()).toEqual({ enabled: true });
  });

  it("coerces non-true enabled values to false", async () => {
    await chrome.storage.sync.set({
      webSearchConfig: { enabled: "yes", providerId: "searxng", instanceUrl: "https://x.test" },
    });
    expect(await getWebSearchConfig()).toEqual({
      enabled: false,
      providerId: "searxng",
      instanceUrl: "https://x.test",
    });
  });

  it("trims instanceUrl and drops it when empty", async () => {
    await saveWebSearchConfig({
      enabled: true,
      providerId: "searxng",
      instanceUrl: "  http://localhost:8080  ",
    });
    expect((await getWebSearchConfig()).instanceUrl).toBe("http://localhost:8080");
    await saveWebSearchConfig({ enabled: true, providerId: "searxng", instanceUrl: "   " });
    expect(await getWebSearchConfig()).toEqual({ enabled: true, providerId: "searxng" });
  });

  it("notifies listeners with normalized config", async () => {
    const seen: unknown[] = [];
    const unsubscribe = onWebSearchConfigChanged((config) => seen.push(config));
    await saveWebSearchConfig({ enabled: true, providerId: "serpapi", apiKeyRef: "serpapi" });
    expect(seen).toEqual([{ enabled: true, providerId: "serpapi", apiKeyRef: "serpapi" }]);
    unsubscribe();
    await saveWebSearchConfig({ enabled: false });
    expect(seen).toHaveLength(1);
  });
});
