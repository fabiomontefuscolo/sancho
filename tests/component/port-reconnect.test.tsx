import { describe, expect, it, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatPanel } from "../../src/ui/components/chat";
import { installMockPort, type MockPort, type MockPortHarness } from "./helpers/mock-port";

function conversationState(id: string, text: string) {
  return {
    kind: "event",
    type: "conversation.state",
    id: `state-${id}`,
    payload: {
      id,
      title: "Test conversation",
      messages: [
        {
          id: `m-${id}`,
          role: "user",
          parts: [{ type: "text", text }],
          tabId: 7,
          createdAt: 1000,
        },
      ],
      screenshotConsent: false,
      diagnosticsConsent: false,
      acpSessionId: null,
      createdAt: 500,
      updatedAt: 900,
    },
  };
}

describe("ChatPanel port reconnection", () => {
  let harness: MockPortHarness;
  let port: MockPort;

  beforeEach(() => {
    harness = installMockPort();
    port = harness.ports[0] as MockPort;
  });

  it("reconnects after a disconnect and resynchronizes state on the new port", async () => {
    render(<ChatPanel tabId={7} />);
    expect(port.sent).toContainEqual(expect.objectContaining({ type: "conversation.get" }));
    expect(port.sent).toContainEqual(expect.objectContaining({ type: "conversations.list" }));

    port.emit(conversationState("c1", "first message"));
    await screen.findByText("first message");

    port.simulateDisconnect();
    await waitFor(() => expect(harness.ports.length).toBe(2));

    const reconnected = harness.latest();
    await waitFor(() =>
      expect(reconnected.sent).toContainEqual(
        expect.objectContaining({ type: "conversation.get" }),
      ),
    );
    expect(reconnected.sent).toContainEqual(
      expect.objectContaining({ type: "conversations.list" }),
    );
  });

  it("delivers a message sent after the reconnect on the new port", async () => {
    render(<ChatPanel tabId={7} />);
    port.emit(conversationState("c1", "first message"));
    await screen.findByText("first message");

    port.simulateDisconnect();
    await waitFor(() => expect(harness.ports.length).toBe(2));
    const reconnected = harness.latest();

    const input = screen.getByRole("textbox", { name: /message/i });
    await userEvent.type(input, "second message{Enter}");

    await waitFor(() =>
      expect(reconnected.sent).toContainEqual(
        expect.objectContaining({
          type: "chat.send",
          payload: expect.objectContaining({ text: "second message" }),
        }),
      ),
    );
    expect(port.sent.filter((m) => (m as { type: string }).type === "chat.send")).toHaveLength(0);
  });

  it("keeps the visible history without duplicates across a same-conversation resync", async () => {
    render(<ChatPanel tabId={7} />);
    port.emit(conversationState("c1", "first message"));
    await screen.findByText("first message");

    port.simulateDisconnect();
    await waitFor(() => expect(harness.ports.length).toBe(2));
    const reconnected = harness.latest();

    reconnected.emit(conversationState("c1", "first message"));
    await screen.findByText("first message");
    expect(screen.getAllByText("first message")).toHaveLength(1);
  });
});

describe("ChatPanel failure honesty", () => {
  let harness: MockPortHarness;
  let port: MockPort;

  beforeEach(() => {
    harness = installMockPort();
    port = harness.ports[0] as MockPort;
  });

  it("shows an inline error and keeps the composer usable when delivery fails", async () => {
    render(<ChatPanel tabId={7} />);
    harness.invalidateContext();
    port.simulateDisconnect();
    await waitFor(() => expect(harness.ports.length).toBe(1));

    const input = screen.getByRole("textbox", { name: /message/i });
    await userEvent.type(input, "doomed message{Enter}");

    await screen.findByText(/could not be delivered/i);
    expect(screen.getByRole("button", { name: /send/i })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("marks an in-flight reply as interrupted when the worker dies mid-run", async () => {
    render(<ChatPanel tabId={7} />);
    port.emit(conversationState("c1", "first message"));
    await screen.findByText("first message");

    const input = screen.getByRole("textbox", { name: /message/i });
    await userEvent.type(input, "second message{Enter}");
    port.emit({
      kind: "event",
      type: "chat.state",
      id: "s1",
      payload: { state: "planning", conversationId: "c1" },
    });
    port.emit({
      kind: "event",
      type: "chat.delta",
      id: "d1",
      payload: { messageId: "m-live", text: "Partial answer", conversationId: "c1" },
    });
    await screen.findByText(/Partial answer/);

    port.simulateDisconnect();
    await screen.findByText(/interrupted — the background service restarted; regenerate to retry/);
    expect(screen.queryByRole("status")).toBeNull();

    await waitFor(() => expect(harness.ports.length).toBe(2));
    const reconnected = harness.latest();
    reconnected.emit(conversationState("c1", "first message"));
    await waitFor(() => expect(screen.getAllByText(/Partial answer/)).toHaveLength(1));
  });

  it("shows reopen guidance when the extension context is permanently gone", async () => {
    render(<ChatPanel tabId={7} />);
    harness.invalidateContext();
    port.simulateDisconnect();

    await screen.findByText(/reopen this panel/i);
  });
});
