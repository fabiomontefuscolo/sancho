import { listCopilotModels } from "../auth/copilot";
import type { ProviderConfig } from "../types";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const COPILOT_FALLBACK_PREFERENCE: readonly string[] = ["gpt-4.1", "gpt-4o", "gpt-4.1-mini"];

export async function listOpenAIModels(options: {
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  fetchImpl?: FetchLike;
}): Promise<string[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `${options.baseUrl.replace(/\/+$/, "")}/models`;
  const response = await fetchImpl(url, {
    headers: {
      ...(options.headers ?? {}),
      authorization: `Bearer ${options.apiKey}`,
    },
  });
  if (!response.ok) throw new Error(`model list request failed (${response.status})`);
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error("model list response was not valid JSON");
  }
  const entries = (data as { data?: unknown }).data;
  if (!Array.isArray(entries)) throw new Error("model list response is missing a data array");
  return entries
    .map((entry) => (entry as { id?: unknown }).id)
    .filter((id): id is string => typeof id === "string" && id.length > 0);
}

export async function listModelsForConfig(
  config: ProviderConfig,
  apiKey: string | null,
  fetchImpl?: FetchLike,
): Promise<string[]> {
  if (config.method === "acp") {
    throw new Error("model listing is not supported for the local agent (ACP)");
  }
  if (config.method === "copilot") {
    return listCopilotModels(fetchImpl ?? fetch);
  }
  if (!apiKey) {
    throw new Error("save the API key first — the model list needs it to authenticate");
  }
  return listOpenAIModels({
    baseUrl: config.baseUrl,
    apiKey,
    ...(fetchImpl ? { fetchImpl } : {}),
  });
}

export function orderFallbackCandidates(
  providerId: string,
  models: string[],
  exclude: ReadonlySet<string>,
): string[] {
  const remaining = [...new Set(models)].filter((id) => !exclude.has(id));
  if (providerId !== "copilot") return remaining;
  const preferred = COPILOT_FALLBACK_PREFERENCE.filter((id) => remaining.includes(id));
  return [...preferred, ...remaining.filter((id) => !preferred.includes(id))];
}
