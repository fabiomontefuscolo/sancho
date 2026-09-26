import { useEffect, useRef, useState } from "react";
import {
  getProviderConfig,
  getWebSearchConfig,
  onWebSearchConfigChanged,
  saveWebSearchConfig,
} from "../../storage/settings";
import { getApiKey, saveApiKey } from "../../storage/local";
import { supportsNativeWebSearch } from "../../providers/openai-compatible";
import type { SearchProviderId } from "../../types";

const SAVE_DEBOUNCE_MS = 600;

function keyRefFor(providerId: SearchProviderId): string | null {
  return providerId === "serpapi" || providerId === "brave" ? providerId : null;
}

export function WebSearchSection() {
  const [enabled, setEnabled] = useState(false);
  const [providerId, setProviderId] = useState<SearchProviderId>("searxng");
  const [instanceUrl, setInstanceUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  const [nativeSupported, setNativeSupported] = useState(false);
  const [saved, setSaved] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    const apply = (config: {
      enabled: boolean;
      providerId?: SearchProviderId;
      instanceUrl?: string;
    }) => {
      if (!active) return;
      setEnabled(config.enabled);
      if (config.providerId) setProviderId(config.providerId);
      setInstanceUrl(config.instanceUrl ?? "");
    };
    void getWebSearchConfig().then(apply);
    void getProviderConfig().then((config) => {
      if (active)
        setNativeSupported(config?.method === "api" && supportsNativeWebSearch(config.providerId));
    });
    const unsubscribe = onWebSearchConfigChanged(apply);
    return () => {
      active = false;
      unsubscribe();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const ref = keyRefFor(providerId);
    if (!ref) {
      setHasApiKey(false);
      return;
    }
    void getApiKey(ref).then((key) => {
      if (active) setHasApiKey(key !== null);
    });
    return () => {
      active = false;
    };
  }, [providerId]);

  const persist = (next: {
    enabled: boolean;
    providerId: SearchProviderId;
    instanceUrl: string;
  }) => {
    const ref = keyRefFor(next.providerId);
    void saveWebSearchConfig({
      enabled: next.enabled,
      providerId: next.providerId,
      ...(next.providerId === "searxng" ? { instanceUrl: next.instanceUrl } : {}),
      ...(ref ? { apiKeyRef: ref } : {}),
    }).then(() => {
      setSaved(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setSaved(false), 2000);
    });
  };

  const changeEnabled = (value: boolean) => {
    setEnabled(value);
    persist({ enabled: value, providerId, instanceUrl });
  };

  const changeProvider = (value: SearchProviderId) => {
    setProviderId(value);
    persist({ enabled, providerId: value, instanceUrl });
  };

  const changeInstanceUrl = (value: string) => {
    setInstanceUrl(value);
    setSaved(false);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(
      () => persist({ enabled, providerId, instanceUrl: value }),
      SAVE_DEBOUNCE_MS,
    );
  };

  const blurInstanceUrl = () => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
      persist({ enabled, providerId, instanceUrl });
    }
  };

  const blurApiKey = () => {
    const ref = keyRefFor(providerId);
    if (!apiKey || !ref) return;
    void saveApiKey(ref, apiKey).then(() => {
      setApiKey("");
      setHasApiKey(true);
      persist({ enabled, providerId, instanceUrl });
    });
  };

  return (
    <section aria-label="Web search" className="options-section">
      <h2>Web search</h2>
      <div className="settings-grid">
        <label>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => changeEnabled(event.target.checked)}
          />
          Let the agent search the web
        </label>
        <p className="web-search-notice">
          When enabled, search queries — which may include content from the page or this
          conversation — are sent to the selected search service.
        </p>
        {enabled && (
          <>
            <label>
              Provider
              <select
                value={providerId}
                onChange={(event) => changeProvider(event.target.value as SearchProviderId)}
              >
                <option value="searxng">SearXNG (self-hosted)</option>
                <option value="serpapi">SerpAPI (hosted, API key)</option>
                <option value="brave">Brave Search (hosted, API key)</option>
                <option value="llm-native">LLM-native (current connection)</option>
              </select>
            </label>
            {providerId === "searxng" && (
              <label>
                Instance URL
                <input
                  value={instanceUrl}
                  placeholder="http://localhost:8080"
                  onChange={(event) => changeInstanceUrl(event.target.value)}
                  onBlur={blurInstanceUrl}
                />
              </label>
            )}
            {(providerId === "serpapi" || providerId === "brave") && (
              <label>
                API key
                <input
                  type="password"
                  value={apiKey}
                  placeholder={hasApiKey ? "Key stored — enter a new one to replace" : "Required"}
                  onChange={(event) => setApiKey(event.target.value)}
                  onBlur={blurApiKey}
                />
              </label>
            )}
            {providerId === "llm-native" && !nativeSupported && (
              <p className="web-search-unsupported" role="alert">
                The current connection does not support native web search. Choose SearXNG, SerpAPI,
                or Brave Search, or connect via OpenRouter or Kimi.
              </p>
            )}
          </>
        )}
        <span className="saved-indicator" role="status">
          {saved ? "Saved" : ""}
        </span>
      </div>
    </section>
  );
}
