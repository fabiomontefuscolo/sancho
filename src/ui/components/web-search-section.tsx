import { useEffect, useRef, useState } from "react";
import {
  getWebSearchConfig,
  onWebSearchConfigChanged,
  saveWebSearchConfig,
} from "../../storage/settings";
import type { SearchProviderId } from "../../types";

const SAVE_DEBOUNCE_MS = 600;

export function WebSearchSection() {
  const [enabled, setEnabled] = useState(false);
  const [providerId, setProviderId] = useState<SearchProviderId>("searxng");
  const [instanceUrl, setInstanceUrl] = useState("");
  const [saved, setSaved] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    void getWebSearchConfig().then((config) => {
      if (!active) return;
      setEnabled(config.enabled);
      if (config.providerId === "searxng") setProviderId("searxng");
      setInstanceUrl(config.instanceUrl ?? "");
    });
    const unsubscribe = onWebSearchConfigChanged((config) => {
      if (!active) return;
      setEnabled(config.enabled);
      if (config.providerId === "searxng") setProviderId("searxng");
      setInstanceUrl(config.instanceUrl ?? "");
    });
    return () => {
      active = false;
      unsubscribe();
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  const persist = (next: {
    enabled: boolean;
    providerId: SearchProviderId;
    instanceUrl: string;
  }) => {
    void saveWebSearchConfig({
      enabled: next.enabled,
      providerId: next.providerId,
      instanceUrl: next.instanceUrl,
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
                onChange={(event) => setProviderId(event.target.value as SearchProviderId)}
              >
                <option value="searxng">SearXNG (self-hosted)</option>
              </select>
            </label>
            <label>
              Instance URL
              <input
                value={instanceUrl}
                placeholder="http://localhost:8080"
                onChange={(event) => changeInstanceUrl(event.target.value)}
                onBlur={blurInstanceUrl}
              />
            </label>
          </>
        )}
        <span className="saved-indicator" role="status">
          {saved ? "Saved" : ""}
        </span>
      </div>
    </section>
  );
}
