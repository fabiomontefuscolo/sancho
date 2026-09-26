import { getWebSearchConfig } from "../storage/settings";
import { getApiKey } from "../storage/local";
import { SearchKeyMissingError, SearchNotConfiguredError, type BaseSearchProvider } from "./base";
import { BraveSearchProvider } from "./brave";
import { SearxngSearchProvider } from "./searxng";
import { SerpApiSearchProvider } from "./serpapi";

export async function createSearchProvider(): Promise<BaseSearchProvider> {
  const config = await getWebSearchConfig();
  if (!config.enabled) {
    throw new SearchNotConfiguredError(
      "web search is disabled — the user can enable it in the extension settings",
      "disabled",
    );
  }
  if (config.providerId === "searxng") {
    if (!config.instanceUrl) {
      throw new SearchNotConfiguredError("SearXNG instance URL missing — set it in settings");
    }
    return new SearxngSearchProvider(config.instanceUrl);
  }
  if (config.providerId === "serpapi" || config.providerId === "brave") {
    const label = config.providerId === "serpapi" ? "SerpAPI" : "Brave Search";
    if (!config.apiKeyRef) {
      throw new SearchNotConfiguredError(`${label} key reference missing — set it in settings`);
    }
    const apiKey = await getApiKey(config.apiKeyRef);
    if (!apiKey) throw new SearchKeyMissingError(config.apiKeyRef);
    return config.providerId === "brave"
      ? new BraveSearchProvider(apiKey)
      : new SerpApiSearchProvider(apiKey);
  }
  if (config.providerId === "llm-native") {
    throw new SearchNotConfiguredError(
      "LLM-native web search runs inside the model provider, not as an extension tool",
      "unsupported",
    );
  }
  throw new SearchNotConfiguredError("no search provider selected — pick one in settings");
}

export async function isWebSearchToolAvailable(): Promise<boolean> {
  const config = await getWebSearchConfig();
  if (!config.enabled) return false;
  if (config.providerId === "searxng") return Boolean(config.instanceUrl);
  if (config.providerId === "serpapi" || config.providerId === "brave") {
    if (!config.apiKeyRef) return false;
    return (await getApiKey(config.apiKeyRef)) !== null;
  }
  return false;
}
