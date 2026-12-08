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
