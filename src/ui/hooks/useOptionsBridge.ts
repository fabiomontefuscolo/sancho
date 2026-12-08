import { useEffect, useMemo, useRef, useState } from "react";
import {
  isEnvelope,
  makeEnvelope,
  type AnyEnvelope,
  type CopilotAuthStatePayload,
} from "../../bridge/messages";
import { createUiPortManager, type UiPortManager, type UiPortPost } from "../../bridge/ui-port";
import type { Action, ProviderConfig } from "../../types";

export interface ModelsBridgeState {
  models: string[];
  fetchedAt: number | null;
  error: string | null;
  loading: boolean;
}

interface ModelsInternalState extends ModelsBridgeState {
  key: string | null;
}

export interface OptionsState {
  actions: Action[];
  config: ProviderConfig | null;
  hasApiKey: boolean;
  error: string | null;
  copilotAuth: CopilotAuthStatePayload;
  models: ModelsInternalState;
}

const EMPTY_MODELS: ModelsInternalState = {
  models: [],
  fetchedAt: null,
  error: null,
  loading: false,
  key: null,
};

function connectionKey(config: ProviderConfig | null): string | null {
  return config ? `${config.providerId}|${config.baseUrl}` : null;
}

export function useOptionsBridge() {
  const [state, setState] = useState<OptionsState>({
    actions: [],
    config: null,
    hasApiKey: false,
    error: null,
    copilotAuth: { status: "disconnected" },
    models: EMPTY_MODELS,
  });
  const managerRef = useRef<UiPortManager | null>(null);
  const actionListeners = useRef(new Set<(actions: Action[]) => void>());
  const settingsListeners = useRef(
    new Set<(state: { config: ProviderConfig | null; hasApiKey: boolean }) => void>(),
  );

  useEffect(() => {
    const listener = (raw: unknown) => {
      if (!isEnvelope(raw)) return;
      const envelope = raw as AnyEnvelope;
      if (envelope.type === "actions.state") {
        setState((prev) => ({ ...prev, actions: envelope.payload }));
        actionListeners.current.forEach((fn) => fn(envelope.payload));
      } else if (envelope.type === "settings.state") {
        setState((prev) => ({
          ...prev,
          config: envelope.payload.config,
          hasApiKey: envelope.payload.hasApiKey,
        }));
        settingsListeners.current.forEach((fn) => fn(envelope.payload));
      } else if (envelope.type === "chat.error") {
        setState((prev) => ({ ...prev, error: envelope.payload.message }));
      } else if (envelope.type === "copilot.auth.state") {
        setState((prev) => ({ ...prev, copilotAuth: envelope.payload }));
      } else if (envelope.type === "settings.models.state") {
        setState((prev) => {
          const held = prev.models;
          const incoming = envelope.payload;
          if (
            incoming.fetchedAt !== null &&
            held.fetchedAt !== null &&
            incoming.fetchedAt < held.fetchedAt
          ) {
            return prev;
          }
          return {
            ...prev,
            models: {
              models: incoming.models,
              fetchedAt: incoming.fetchedAt,
              error: incoming.error ?? null,
              loading: false,
              key: connectionKey(prev.config),
            },
          };
        });
      }
    };
    const manager = createUiPortManager({
      onMessage: listener,
      onConnect: (_isReconnect, post: UiPortPost) => {
        post(makeEnvelope("request", "actions.list", {}));
        post(makeEnvelope("request", "settings.get", {}));
      },
    });
    managerRef.current = manager;
    return () => {
      managerRef.current = null;
      manager.dispose();
    };
  }, []);

  const postOrError = (envelope: AnyEnvelope, message?: string): boolean => {
    const delivered = managerRef.current?.post(envelope) ?? false;
    if (!delivered) {
      setState((prev) => ({
        ...prev,
        error: message ?? "could not reach the background service — change not saved; please retry",
      }));
    }
    return delivered;
  };

  return useMemo(
    () => ({
      ...state,
      upsertAction: (action: Action) =>
        postOrError(makeEnvelope("request", "actions.upsert", { action })),
      deleteAction: (actionId: string) =>
        postOrError(makeEnvelope("request", "actions.delete", { actionId })),
      saveSettings: (config: ProviderConfig, apiKey?: string) =>
        postOrError(
          makeEnvelope("request", "settings.set", {
            config,
            ...(apiKey !== undefined ? { apiKey } : {}),
          }),
        ),
      clearError: () => setState((prev) => ({ ...prev, error: null })),
      copilotAuthStart: () =>
        postOrError(
          makeEnvelope("request", "copilot.auth.start", {}),
          "could not reach the background service — please retry",
        ),
      copilotAuthStatus: () =>
        postOrError(
          makeEnvelope("request", "copilot.auth.status", {}),
          "could not reach the background service — please retry",
        ),
      copilotAuthDisconnect: () =>
        postOrError(
          makeEnvelope("request", "copilot.auth.disconnect", {}),
          "could not reach the background service — please retry",
        ),
      modelsList: (refresh = false) => {
        setState((prev) => {
          const key = connectionKey(prev.config);
          const reset = key !== null && prev.models.key !== null && key !== prev.models.key;
          return {
            ...prev,
            models: reset
              ? { models: [], fetchedAt: null, error: null, loading: true, key }
              : { ...prev.models, loading: true },
          };
        });
        const delivered = postOrError(
          makeEnvelope("request", "settings.models.list", { refresh }),
          "could not reach the background service — please retry",
        );
        if (!delivered) {
          setState((prev) => ({ ...prev, models: { ...prev.models, loading: false } }));
        }
      },
      subscribeActions: (listener: (actions: Action[]) => void) => {
        actionListeners.current.add(listener);
        listener(state.actions);
        return () => actionListeners.current.delete(listener);
      },
      subscribeSettings: (
        listener: (s: { config: ProviderConfig | null; hasApiKey: boolean }) => void,
      ) => {
        settingsListeners.current.add(listener);
        listener({ config: state.config, hasApiKey: state.hasApiKey });
        return () => settingsListeners.current.delete(listener);
      },
    }),
    [state],
  );
}

export type OptionsBridgeApi = ReturnType<typeof useOptionsBridge>;
