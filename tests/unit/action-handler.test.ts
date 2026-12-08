import { beforeEach, describe, expect, it, vi } from "vitest";
import { installMockChrome } from "./helpers/mock-chrome";
import { BaseLLMProvider, type StreamEvents } from "../../src/providers/base";

vi.mock("../../src/providers/factory", async () => {
  const actual = await vi.importActual<typeof import("../../src/providers/factory")>(
    "../../src/providers/factory",
  );
  return { ...actual, createProvider: vi.fn() };
});

import { createProvider } from "../../src/providers/factory";
import {
  registerContextMenuClickListener,
  runActionById,
  setActiveUiPort,
} from "../../src/agent/action-handler";
import {
  handleActionDelete,
  handleActionsList,
  handleActionUpsert,
} from "../../src/agent/settings-handler";
import { saveActions } from "../../src/storage/settings";
import type { AnyEnvelope } from "../../src/bridge/messages";
import type { Action } from "../../src/types";

class ReplyProvider extends BaseLLMProvider {
  readonly id = "reply";
  async streamChat(_m: never[], _t: never[], events: StreamEvents) {
    events.onDelta("improved");
    events.onDone();
  }
}

function makePort() {
  const posted: AnyEnvelope[] = [];
  return {
    posted,
    postMessage: (message: unknown) => posted.push(message as AnyEnvelope),
  } as unknown as chrome.runtime.Port & { posted: AnyEnvelope[] };
}

const custom: Action = {
  id: "c1",
  name: "Improve it",
  prompt: "Improve: {{selection}}",
  builtin: false,
  enabled: true,
};

describe("runActionById", () => {
  beforeEach(() => {
    installMockChrome();
    vi.mocked(createProvider).mockResolvedValue(new ReplyProvider());
  });

  it("runs an action and reports the replacement", async () => {
    await saveActions([custom]);
    const port = makePort();
    await runActionById("c1", 3, port);
    expect(
      port.posted.some(
        (envelope) =>
          envelope.type === "action.result" && envelope.payload.replacement === "improved",
      ),
    ).toBe(true);
  });

  it("reports unknown actions as errors", async () => {
    const port = makePort();
    await runActionById("missing", 3, port);
    expect(port.posted.some((envelope) => envelope.type === "chat.error")).toBe(true);
  });

  it("reports provider errors as chat.error instead of throwing", async () => {
    await saveActions([custom]);
    vi.mocked(createProvider).mockRejectedValue(new Error("no provider configured"));
    const port = makePort();
    await runActionById("c1", 3, port);
    expect(port.posted.some((envelope) => envelope.type === "chat.error")).toBe(true);
  });

  it("surfaces failures via badge and notification when the panel is closed", async () => {
    const { chromeMock } = installMockChrome();
    await saveActions([custom]);
    vi.mocked(createProvider).mockRejectedValue(new Error("no provider configured"));
    await runActionById("c1", 3, null);
    expect(chromeMock.action.setBadgeText).toHaveBeenCalledWith({ text: "!" });
    expect(chromeMock.notifications.create).toHaveBeenCalled();
  });

  it("queues a badge for non-editable results when the panel is closed", async () => {
    const { chromeMock } = installMockChrome();
    await saveActions([custom]);
    vi.mocked(chromeMock.tabs.sendMessage).mockImplementation(async (_tabId, message) => {
      if ((message as { type: string }).type === "selection.get") {
        return { text: "sel", editable: false };
      }
      return { ok: true };
    });
    await runActionById("c1", 3, null);
    expect(chromeMock.action.setBadgeText).toHaveBeenCalledWith({ text: "1" });
  });

  it("opens the side panel and runs the action on a context-menu click", async () => {
    const { chromeMock } = installMockChrome();
    await saveActions([custom]);
    setActiveUiPort(makePort());
    registerContextMenuClickListener();
    const listener = chromeMock.contextMenus.onClicked.addListener.mock.calls[0]?.[0];
    expect(listener).toBeTypeOf("function");
    await listener({ menuItemId: "sancho-action:c1" }, { id: 3, windowId: 1 });
    expect(chromeMock.sidePanel.open).toHaveBeenCalledWith({ tabId: 3 });
  });

  it("clears the badge when a UI port connects", () => {
    const { chromeMock } = installMockChrome();
    const port = makePort();
    setActiveUiPort(port);
    expect(chromeMock.action.setBadgeText).toHaveBeenCalledWith({ text: "" });
  });
});

describe("action settings handlers", () => {
  beforeEach(() => installMockChrome());

  it("lists, upserts, and deletes actions over the port", async () => {
    const port = makePort();
    await handleActionsList(port);
    expect(port.posted[0]).toMatchObject({ type: "actions.state", payload: [] });

    await handleActionUpsert(custom, port);
    const afterUpsert = port.posted.findLast((envelope) => envelope.type === "actions.state");
    expect(afterUpsert?.payload).toHaveLength(1);

    await handleActionDelete("c1", port);
    const afterDelete = port.posted.findLast((envelope) => envelope.type === "actions.state");
    expect(afterDelete?.payload).toHaveLength(0);
  });

  it("surfaces validation errors from upsert", async () => {
    const port = makePort();
    await handleActionUpsert({ ...custom, name: "" }, port);
    expect(port.posted.some((envelope) => envelope.type === "chat.error")).toBe(true);
  });
});
