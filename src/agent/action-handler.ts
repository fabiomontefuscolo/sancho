import { makeEnvelope, postToPort } from "../bridge/messages";
import { createProvider } from "../providers/factory";
import { listActions } from "../storage/settings";
import { getActiveConversation, saveConversationRecord } from "../storage/conversations";
import { sendToContent } from "./inject";
import { menuIdForAction } from "./menus";
import { runSelectionAction } from "./actions";
import { startKeepAlive } from "./keepalive";

const SIDE_PANEL_WAIT_MS = 2000;

let activePort: chrome.runtime.Port | null = null;
const portWaiters = new Set<(port: chrome.runtime.Port | null) => void>();

export function setActiveUiPort(port: chrome.runtime.Port | null): void {
  activePort = port;
  if (port) {
    void chrome.action.setBadgeText({ text: "" });
    for (const finish of [...portWaiters]) {
      portWaiters.delete(finish);
      finish(port);
    }
  }
}

function waitForActiveUiPort(timeoutMs: number): Promise<chrome.runtime.Port | null> {
  if (activePort) return Promise.resolve(activePort);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (port: chrome.runtime.Port | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      portWaiters.delete(finish);
      resolve(port);
    };
    const timer = setTimeout(() => finish(activePort), timeoutMs);
    portWaiters.add(finish);
  });
}

async function openSidePanelForTab(tabId: number): Promise<void> {
  try {
    await chrome.sidePanel.open({ tabId });
  } catch (error) {
    console.warn("could not open side panel", error);
  }
}

function setErrorBadge(): void {
  void chrome.action.setBadgeText({ text: "!" });
}

function setResultBadge(): void {
  void chrome.action.setBadgeText({ text: "1" });
}

function notifyFailure(message: string): void {
  void chrome.notifications.create({
    type: "basic",
    iconUrl: chrome.runtime.getURL("icon/48.png"),
    title: "Sancho action",
    message,
  });
}

function reportFailure(port: chrome.runtime.Port | null, message: string): void {
  if (port) {
    postToPort(port, makeEnvelope("event", "chat.error", { message }));
  } else {
    setErrorBadge();
    notifyFailure(message);
  }
}

export async function runActionById(
  actionId: string,
  tabId: number,
  port: chrome.runtime.Port | null,
): Promise<void> {
  const actions = await listActions();
  const action = actions.find((candidate) => candidate.id === actionId);
  if (!action) {
    reportFailure(port, "unknown action");
    return;
  }

  let outcome: Awaited<ReturnType<typeof runSelectionAction>>;
  try {
    const provider = await createProvider();
    const stopKeepAlive = startKeepAlive();
    try {
      outcome = await runSelectionAction(action, tabId, {
        provider,
        getSelection: (target) =>
          sendToContent(target, { type: "selection.get" }) as Promise<{
            text: string;
            editable: boolean;
          }>,
        replaceSelection: (target, replacement) =>
          sendToContent(target, { type: "selection.replace", replacement }) as Promise<{
            ok: boolean;
            error?: string;
          }>,
        appendToConversation: async (text) => {
          const conversation = await getActiveConversation();
          conversation.messages.push({
            id: crypto.randomUUID(),
            role: "assistant",
            parts: [{ type: "text", text }],
            tabId,
            createdAt: Date.now(),
          });
          await saveConversationRecord(conversation);
          if (port) {
            postToPort(port, makeEnvelope("event", "conversation.state", conversation));
          }
        },
      });
    } finally {
      stopKeepAlive();
    }
  } catch (error) {
    outcome = {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  if (outcome.ok) {
    if (outcome.replacement !== undefined) {
      if (port) {
        postToPort(
          port,
          makeEnvelope("event", "action.result", {
            actionId,
            replacement: outcome.replacement,
            actionName: action.name,
          }),
        );
      }
    } else if (outcome.text !== undefined) {
      if (port) {
        postToPort(
          port,
          makeEnvelope("event", "action.result", {
            actionId,
            text: outcome.text,
            actionName: action.name,
          }),
        );
      } else {
        setResultBadge();
      }
    }
    if (port) void chrome.action.setBadgeText({ text: "" });
  } else {
    reportFailure(port, outcome.error ?? "action failed");
  }
}

export function registerContextMenuClickListener(): void {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id) return;
    const menuId = String(info.menuItemId);
    if (!menuId.startsWith("sancho-action:")) return;
    const actionId = menuId.slice(menuIdForAction("").length);
    void openSidePanelForTab(tab.id)
      .then(() => waitForActiveUiPort(SIDE_PANEL_WAIT_MS))
      .then((port) => runActionById(actionId, tab.id as number, port))
      .catch((error: unknown) => {
        console.error("action failed", error);
      });
  });
}
