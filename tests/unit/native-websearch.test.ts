import { beforeEach, describe, expect, it } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import { saveProviderConfig, saveWebSearchConfig } from "../../src/storage/settings";
import { saveApiKey } from "../../src/storage/local";
import {
  augmentBodyForNativeWebSearch,
  supportsNativeWebSearch,
} from "../../src/providers/openai-compatible";
import { isBuiltinSearchTool } from "../../src/agent/tools";
import { createProvider } from "../../src/providers/factory";

describe("supportsNativeWebSearch", () => {
  it("supports openrouter and kimi only", () => {
    expect(supportsNativeWebSearch("openrouter")).toBe(true);
    expect(supportsNativeWebSearch("kimi")).toBe(true);
    expect(supportsNativeWebSearch("openai")).toBe(false);
    expect(supportsNativeWebSearch("deepseek")).toBe(false);
    expect(supportsNativeWebSearch("custom")).toBe(false);
    expect(supportsNativeWebSearch("copilot")).toBe(false);
  });
});

describe("augmentBodyForNativeWebSearch", () => {
  it("adds the web plugin for openrouter, preserving the model id", () => {
    const body = { model: "openai/gpt-4o", messages: [] };
    const result = augmentBodyForNativeWebSearch("openrouter", body);
    expect(result.model).toBe("openai/gpt-4o");
    expect(result.plugins).toEqual([{ id: "web" }]);
  });

  it("appends to an existing plugins array without duplicating", () => {
    const body = { model: "m", plugins: [{ id: "other" }] };
    expect(augmentBodyForNativeWebSearch("openrouter", body).plugins).toEqual([
      { id: "other" },
      { id: "web" },
    ]);
    const already = { model: "m", plugins: [{ id: "web" }] };
    expect(augmentBodyForNativeWebSearch("openrouter", already).plugins).toEqual([{ id: "web" }]);
  });

  it("declares the $web_search builtin tool for kimi", () => {
    const result = augmentBodyForNativeWebSearch("kimi", { model: "k2", messages: [] });
    expect(result.tools).toEqual([{ type: "builtin_function", function: { name: "$web_search" } }]);
  });

  it("preserves existing tools for kimi without duplicating the builtin", () => {
    const existing = { type: "function", function: { name: "readPage" } };
    const result = augmentBodyForNativeWebSearch("kimi", { model: "k2", tools: [existing] });
    expect(result.tools).toEqual([
      existing,
      { type: "builtin_function", function: { name: "$web_search" } },
    ]);
    const withBuiltin = {
      model: "k2",
      tools: [{ type: "builtin_function", function: { name: "$web_search" } }],
    };
    expect(augmentBodyForNativeWebSearch("kimi", withBuiltin).tools).toHaveLength(1);
  });

  it("leaves other providers untouched", () => {
    const body = { model: "m", messages: [] };
    expect(augmentBodyForNativeWebSearch("openai", body)).toEqual(body);
    expect(augmentBodyForNativeWebSearch("deepseek", body)).toEqual(body);
    expect(augmentBodyForNativeWebSearch("custom", body)).toEqual(body);
  });
});

describe("$web_search builtin tool echo", () => {
  it("identifies the builtin tool name", () => {
    expect(isBuiltinSearchTool("$web_search")).toBe(true);
    expect(isBuiltinSearchTool("webSearch")).toBe(false);
  });
});

describe("createProvider with llm-native web search", () => {
  beforeEach(async () => {
    installMockChrome();
    await saveApiKey("openrouter", "or-key");
    await saveApiKey("openai", "oa-key");
  });

  it("creates a provider for openrouter when llm-native is selected", async () => {
    await saveProviderConfig({
      method: "api",
      providerId: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openai/gpt-4o",
      apiKeyRef: "openrouter",
    });
    await saveWebSearchConfig({ enabled: true, providerId: "llm-native" });
    const provider = await createProvider();
    expect(provider.id).toBe("openrouter");
  });

  it("still creates a provider when llm-native is selected but unsupported", async () => {
    await saveProviderConfig({
      method: "api",
      providerId: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      apiKeyRef: "openai",
    });
    await saveWebSearchConfig({ enabled: true, providerId: "llm-native" });
    const provider = await createProvider();
    expect(provider.id).toBe("openai");
  });
});
