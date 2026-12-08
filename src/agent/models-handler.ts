import {
  makeEnvelope,
  postToPort,
  type ModelsListPayload,
  type ModelsStatePayload,
} from "../bridge/messages";
import { listModelsForConfig } from "../providers/models";
import { getApiKey, getModelsCacheEntry, saveModelsCacheEntry } from "../storage/local";
import { getProviderConfig } from "../storage/settings";

export interface ModelsHandlerDeps {
  listModels?: typeof listModelsForConfig;
}

export interface ModelsHandlers {
  handleModelsList(payload: ModelsListPayload, port: chrome.runtime.Port): Promise<void>;
}

export function makeModelsHandlers(deps: ModelsHandlerDeps = {}): ModelsHandlers {
  const listModels = deps.listModels ?? listModelsForConfig;

  return {
    async handleModelsList(payload, port) {
      const post = (state: ModelsStatePayload) =>
        postToPort(port, makeEnvelope("event", "settings.models.state", state));

      const config = await getProviderConfig();
      if (!config) {
        post({
          models: [],
          fetchedAt: null,
          error: "no provider configured — save the settings first",
        });
        return;
      }
      if (config.method === "acp") {
        post({
          models: [],
          fetchedAt: null,
          error: "model listing is not supported for the local agent (ACP)",
        });
        return;
      }

      const cacheKey = `${config.providerId}|${config.baseUrl}`;
      const cached = await getModelsCacheEntry(cacheKey);

      const apiKey = config.method === "api" ? await getApiKey(config.apiKeyRef) : null;
      if (config.method === "api" && !apiKey) {
        post({
          models: cached?.models ?? [],
          fetchedAt: cached?.fetchedAt ?? null,
          error: "save the API key first — the model list needs it to authenticate",
        });
        return;
      }

      if (!payload.refresh && cached) {
        post({ models: cached.models, fetchedAt: cached.fetchedAt });
        return;
      }

      try {
        const models = await listModels(config, apiKey);
        const entry = await saveModelsCacheEntry(cacheKey, models);
        post({ models: entry.models, fetchedAt: entry.fetchedAt });
      } catch (error) {
        post({
          models: cached?.models ?? [],
          fetchedAt: cached?.fetchedAt ?? null,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}
