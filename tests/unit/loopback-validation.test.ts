import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { OpenAICompatibleProvider } from "../../src/providers/openai-compatible";
import { listOpenAIModels, orderFallbackCandidates } from "../../src/providers/models";
import type { StreamEvents } from "../../src/providers/base";

let server: Server;
let baseUrl = "";
const chatCalls: string[] = [];
let modelsPayload: { data: { id: string }[] } = { data: [{ id: "good-model" }] };

function sse(text: string): string {
  const chunk = {
    id: "x",
    object: "chat.completion.chunk",
    created: 0,
    model: "m",
    choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
  };
  const done = {
    id: "x",
    object: "chat.completion.chunk",
    created: 0,
    model: "m",
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
  };
  return `data: ${JSON.stringify(chunk)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`;
}

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(modelsPayload));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      let body = "";
      req.on("data", (part) => (body += part));
      req.on("end", () => {
        const model = (JSON.parse(body) as { model: string }).model;
        chatCalls.push(model);
        if (model === "dead-model") {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              error: { message: "The model 'dead-model' does not exist", code: "model_not_found" },
            }),
          );
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(sse("stub answer"));
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}/v1`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function collect() {
  const deltas: string[] = [];
  let done = false;
  let error: Error | null = null;
  const events: StreamEvents = {
    onDelta: (text) => deltas.push(text),
    onToolCall: () => {},
    onDone: () => {
      done = true;
    },
    onError: (err) => {
      error = err;
    },
  };
  return { events, deltas, isDone: () => done, getError: () => error };
}

describe("quickstart Scenario A/B against a real loopback stub", () => {
  it("Scenario A: falls back to the live-listed model and streams the answer", async () => {
    chatCalls.length = 0;
    modelsPayload = { data: [{ id: "good-model" }] };
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl,
      model: "dead-model",
      apiKey: "sk-any",
      fallbacks: {
        candidates: async (attempted) =>
          orderFallbackCandidates(
            "custom",
            await listOpenAIModels({ baseUrl, apiKey: "sk-any" }),
            attempted,
          ),
      },
    });
    const { events, deltas, isDone, getError } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(isDone()).toBe(true);
    expect(getError()).toBeNull();
    expect(deltas).toEqual(["stub answer"]);
    expect(chatCalls).toEqual(["dead-model", "good-model"]);
  });

  it("Scenario B: exhaustion yields the plain-language error without a retry storm", async () => {
    chatCalls.length = 0;
    modelsPayload = { data: [{ id: "dead-model" }] };
    const provider = new OpenAICompatibleProvider({
      providerId: "custom",
      baseUrl,
      model: "dead-model",
      apiKey: "sk-any",
      fallbacks: {
        candidates: async (attempted) =>
          orderFallbackCandidates(
            "custom",
            await listOpenAIModels({ baseUrl, apiKey: "sk-any" }),
            attempted,
          ),
      },
    });
    const { events, getError } = collect();
    await provider.streamChat([{ role: "user", content: "hi" }], [], events);

    expect(chatCalls.length).toBeLessThanOrEqual(3);
    expect(chatCalls).toEqual(["dead-model"]);
    const message = getError()?.message ?? "";
    expect(message).toMatch(/model dead-model is unavailable/);
    expect(message).toMatch(/settings/);
    expect(message).not.toContain("model_not_found");
  });
});
