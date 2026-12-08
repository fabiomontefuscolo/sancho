import { expect, test } from "./fixtures";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { BrowserContext } from "@playwright/test";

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

async function restartServiceWorker(
  context: BrowserContext,
  extensionId: string,
): Promise<"revived" | "ineffective" | "not-revived"> {
  const worker = context
    .serviceWorkers()
    .find((candidate) => candidate.url().includes(extensionId));
  if (!worker) return "ineffective";
  await worker.evaluate(() => {
    (globalThis as Record<string, unknown>).__sanchoProbe = 42;
  });

  const internals = await context.newPage();
  try {
    await internals.goto("chrome://serviceworker-internals");
    // fresh test profile: the extension's worker is the only one listed
    await internals
      .getByRole("button", { name: "Stop", exact: true })
      .first()
      .click({ timeout: 5_000 });
  } catch {
    return "ineffective";
  } finally {
    await internals.close();
  }

  // the panel's auto-reconnect revives the worker almost immediately, so the
  // observable signal is the worker *instance* being replaced (marker gone)
  const deadline = Date.now() + 15_000;
  let sawGone = false;
  while (Date.now() < deadline) {
    const state = await worker
      .evaluate(() => (globalThis as Record<string, unknown>).__sanchoProbe ?? null)
      .then(
        (value) => (value === 42 ? "old" : "replaced"),
        () => "gone",
      );
    if (state === "replaced") return "revived";
    if (state === "gone") sawGone = true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return sawGone ? "not-revived" : "ineffective";
}

test("panel recovers and keeps chatting after the service worker is killed", async ({
  context,
  extensionId,
}) => {
  let completions = 0;
  const server: Server = createServer((req, res) => {
    if (req.url?.endsWith("/chat/completions")) {
      completions += 1;
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "access-control-allow-origin": "*",
      });
      res.end(sseText(`reply-${completions}`));
    } else {
      res.writeHead(404, { "access-control-allow-origin": "*" });
      res.end();
    }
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
      });
      await chrome.storage.local.set({ "apiKey:mock": { key: "sk-mock" } });
    }, `http://127.0.0.1:${mockPort}/v1`);

    const input = panel.getByRole("textbox", { name: /message/i });
    await input.fill("hello");
    await panel.getByRole("button", { name: /send/i }).click();
    await expect(panel.getByText("reply-1")).toBeVisible({ timeout: 15_000 });

    const outcome = await restartServiceWorker(context, extensionId);
    test.skip(outcome === "ineffective", "service-worker stop unavailable in this environment");
    if (outcome === "not-revived") {
      throw new Error("service worker was killed but the panel did not reconnect");
    }

    await input.fill("are you still there?");
    await panel.getByRole("button", { name: /send/i }).click();
    await expect(panel.getByText("reply-2")).toBeVisible({ timeout: 15_000 });

    await expect(panel.getByRole("button", { name: /send/i })).toBeVisible();
    await expect(panel.getByRole("status")).toHaveCount(0);
  } finally {
    server.close();
  }
});
