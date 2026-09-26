import { expect, test } from "./fixtures";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

function sseToolCall(name: string, args: Record<string, unknown>): string {
  const chunk = {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: 0,
    model: "mock",
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [
            {
              index: 0,
              id: `call_${Date.now()}`,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
        finish_reason: null,
      },
    ],
  };
  const done = {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: 0,
    model: "mock",
    choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
  };
  return `data: ${JSON.stringify(chunk)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`;
}

function sseText(text: string): string {
  const chunk = {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: 0,
    model: "mock",
    choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
  };
  const done = {
    id: "chatcmpl-mock",
    object: "chat.completion.chunk",
    created: 0,
    model: "mock",
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
  };
  return `data: ${JSON.stringify(chunk)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`;
}

async function sendChat(panel: {
  evaluate: <T>(fn: (text: string) => Promise<T>, arg: string) => Promise<T>;
}): Promise<string> {
  const deltas = await panel.evaluate(async (messageText) => {
    return await new Promise<string[]>((resolve) => {
      const port = chrome.runtime.connect({ name: "sancho-ui" });
      const collected: string[] = [];
      const timeout = setTimeout(() => resolve(["TIMEOUT"]), 30_000);
      port.onMessage.addListener((message: { type: string; payload?: { text?: string } }) => {
        if (message.type === "chat.delta" && message.payload?.text) {
          collected.push(message.payload.text);
        }
        if (message.type === "chat.done") {
          clearTimeout(timeout);
          resolve(collected);
        }
      });
      void chrome.tabs.query({ active: true, currentWindow: true }).then(async (tabs) => {
        port.postMessage({
          kind: "request",
          type: "chat.send",
          id: crypto.randomUUID(),
          payload: {
            text: messageText,
            tabId: tabs[0]?.id ?? -1,
            conversationId: await new Promise<string>((resolveId) => {
              const probe = chrome.runtime.connect({ name: "sancho-ui" });
              probe.onMessage.addListener(
                (message: { type: string; payload?: { id?: string } }) => {
                  if (message.type === "conversation.state" && message.payload?.id) {
                    probe.disconnect();
                    resolveId(message.payload.id);
                  }
                },
              );
              probe.postMessage({
                kind: "request",
                type: "conversation.get",
                id: "probe",
                payload: {},
              });
            }),
          },
        });
      });
    });
  }, "search the web for the e2e marker");
  return deltas.join("");
}

test("web search: disabled by default, opt-in gated, live toggle", async ({
  context,
  extensionId,
}) => {
  let searchHits = 0;
  const server: Server = createServer((req, res) => {
    if (req.url?.startsWith("/search")) {
      searchHits += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          results: [
            { title: "Marker page", url: "http://127.0.0.1/marker", content: "e2e marker content" },
          ],
        }),
      );
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "access-control-allow-origin": "*",
      });
      let request: {
        messages?: { role?: string; content?: unknown }[];
        tools?: { function?: { name?: string } }[];
      };
      try {
        request = JSON.parse(body);
      } catch {
        res.end(sseText("empty request"));
        return;
      }
      const messages = request.messages ?? [];
      const last = messages[messages.length - 1];
      const toolNames = (request.tools ?? [])
        .map((tool) => tool.function?.name)
        .filter((name): name is string => typeof name === "string");
      if (last?.role === "tool") {
        res.end(sseText("search says: e2e marker content"));
        return;
      }
      if (toolNames.includes("webSearch")) {
        res.end(sseToolCall("webSearch", { query: "e2e marker" }));
        return;
      }
      res.end(sseText("I have no web search tool available"));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port: mockPort } = server.address() as AddressInfo;

  try {
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await panel.evaluate(async (endpoint) => {
      await chrome.storage.sync.set({
        providerConfig: {
          method: "api",
          providerId: "custom",
          baseUrl: endpoint,
          model: "mock-model",
          apiKeyRef: "mock",
        },
        webSearchConfig: { enabled: false },
      });
      await chrome.storage.local.set({ "apiKey:mock": { key: "sk-mock" } });
    }, `http://127.0.0.1:${mockPort}/v1`);

    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${mockPort}/marker-page`);
    await page.bringToFront();

    const disabledReply = await sendChat(panel);
    expect(disabledReply).toContain("no web search tool");
    expect(searchHits).toBe(0);

    await panel.evaluate(async (instance) => {
      await chrome.storage.sync.set({
        webSearchConfig: { enabled: true, providerId: "searxng", instanceUrl: instance },
      });
    }, `http://127.0.0.1:${mockPort}`);

    const enabledReply = await sendChat(panel);
    expect(enabledReply).toContain("search says: e2e marker content");
    expect(searchHits).toBe(1);

    await panel.evaluate(async () => {
      await chrome.storage.sync.set({
        webSearchConfig: { enabled: false, providerId: "searxng" },
      });
    });

    const toggledOffReply = await sendChat(panel);
    expect(toggledOffReply).toContain("no web search tool");
    expect(searchHits).toBe(1);
  } finally {
    server.close();
  }
});
