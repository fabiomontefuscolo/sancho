import { describe, expect, it } from "vitest";
import {
  isEnvelope,
  makeEnvelope,
  postToPort,
  type BackgroundToUi,
  type UiToBackground,
} from "../../src/bridge/messages";

describe("message envelope", () => {
  it("creates envelopes with generated ids", () => {
    const envelope = makeEnvelope("request", "chat.send", { text: "hi", tabId: 1 });
    expect(envelope.kind).toBe("request");
    expect(envelope.type).toBe("chat.send");
    expect(envelope.id).toBeTruthy();
    expect(isEnvelope(envelope)).toBe(true);
  });

  it("round-trips through JSON serialization", () => {
    const envelope = makeEnvelope("event", "chat.delta", { messageId: "m1", text: "abc" }, "id-1");
    const parsed: unknown = JSON.parse(JSON.stringify(envelope));
    expect(isEnvelope(parsed)).toBe(true);
    expect(parsed).toEqual(envelope);
  });

  it("rejects malformed values", () => {
    expect(isEnvelope(null)).toBe(false);
    expect(isEnvelope({})).toBe(false);
    expect(isEnvelope({ kind: "nope", type: "x", id: "1", payload: {} })).toBe(false);
    expect(isEnvelope({ kind: "request", type: 5, id: "1", payload: {} })).toBe(false);
    expect(isEnvelope({ kind: "request", type: "x", payload: {} })).toBe(false);
  });
});

describe("settings.models envelopes", () => {
  it("accepts a settings.models.list request with an optional refresh flag", () => {
    const withFlag: UiToBackground = makeEnvelope("request", "settings.models.list", {
      refresh: true,
    });
    const withoutFlag: UiToBackground = makeEnvelope("request", "settings.models.list", {});
    expect(isEnvelope(withFlag)).toBe(true);
    expect(isEnvelope(withoutFlag)).toBe(true);
  });

  it("accepts a settings.models.state event with models, fetchedAt and optional error", () => {
    const fresh: BackgroundToUi = makeEnvelope("event", "settings.models.state", {
      models: ["gpt-4.1"],
      fetchedAt: 1733683200000,
    });
    const failed: BackgroundToUi = makeEnvelope("event", "settings.models.state", {
      models: [],
      fetchedAt: null,
      error: "boom",
    });
    expect(isEnvelope(fresh)).toBe(true);
    expect(isEnvelope(failed)).toBe(true);
  });

  it("no longer includes the copilot.models envelopes in the protocol", () => {
    // @ts-expect-error copilot.models.list was replaced by settings.models.list
    const list: UiToBackground = makeEnvelope("request", "copilot.models.list", {});
    // @ts-expect-error copilot.models.state was replaced by settings.models.state
    const state: BackgroundToUi = makeEnvelope("event", "copilot.models.state", { models: [] });
    expect(isEnvelope(list)).toBe(true);
    expect(isEnvelope(state)).toBe(true);
  });
});

describe("postToPort", () => {
  const envelope = makeEnvelope("event", "chat.state", {
    state: "done" as const,
    conversationId: "c1",
  });

  it("posts to a live port", () => {
    const sent: unknown[] = [];
    const port = { postMessage: (m: unknown) => sent.push(m) } as unknown as chrome.runtime.Port;
    postToPort(port, envelope);
    expect(sent).toEqual([envelope]);
  });

  it("ignores disconnected ports", () => {
    const port = {
      postMessage: () => {
        throw new Error("Attempting to use a disconnected port object");
      },
    } as unknown as chrome.runtime.Port;
    expect(() => postToPort(port, envelope)).not.toThrow();
  });

  it("rethrows unexpected postMessage errors", () => {
    const port = {
      postMessage: () => {
        throw new Error("something else");
      },
    } as unknown as chrome.runtime.Port;
    expect(() => postToPort(port, envelope)).toThrow("something else");
  });
});
