import { useEffect, useMemo, useRef, useState } from "react";
import {
  isEnvelope,
  makeEnvelope,
  type AnyEnvelope,
  type CopilotAuthStatePayload,
  type CopilotModelsPayload,
} from "../../bridge/messages";
import { createUiPortManager, type UiPortManager, type UiPortPost } from "../../bridge/ui-port";
import type { Action, ProviderConfig } from "../../types";

export interface OptionsState {
  actions: Action[];
  config: ProviderConfig | null;
  hasApiKey: boolean;
  error: string | null;
  copilotAuth: CopilotAuthStatePayload;
  copilotModels: CopilotModelsPayload;
}

export function useOptionsBridge() {
  const [state, setState] = useState<OptionsState>({
    actions: [],
    config: null,
    hasApiKey: false,
    error: null,
    copilotAuth: { status: "disconnected" },
    copilotModels: { models: [] },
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
      } else if (envelope.type === "copilot.models.state") {
        setState((prev) => ({ ...prev, copilotModels: envelope.payload }));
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

  const postOrError = (envelope: AnyEnvelope, message?: string): void => {
    const delivered = managerRef.current?.post(envelope) ?? false;
    if (!delivered) {
      setState((prev) => ({
        ...prev,
        error: message ?? "could not reach the background service — change not saved; please retry",
      }));
    }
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
      copilotModelsList: () =>
        postOrError(
          makeEnvelope("request", "copilot.models.list", {}),
          "could not reach the background service — please retry",
        ),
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
