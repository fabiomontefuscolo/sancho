import { describe, expect, it } from "vitest";
import { APICallError } from "ai";
import { isModelUnavailableError } from "../../src/providers/model-errors";

function apiError(options: {
  statusCode?: number;
  responseBody?: string;
  message?: string;
  data?: unknown;
}): APICallError {
  return new APICallError({
    message: options.message ?? "request failed",
    url: "https://api.test/v1/chat/completions",
    requestBodyValues: {},
    ...(options.statusCode !== undefined ? { statusCode: options.statusCode } : {}),
    ...(options.responseBody !== undefined ? { responseBody: options.responseBody } : {}),
    ...(options.data !== undefined ? { data: options.data } : {}),
  });
}

describe("isModelUnavailableError", () => {
  it("matches a 404 with a model_not_found body", () => {
    const error = apiError({
      statusCode: 404,
      responseBody: JSON.stringify({
        error: { message: "The model 'dead-model' does not exist", code: "model_not_found" },
      }),
    });
    expect(isModelUnavailableError(error)).toBe(true);
  });

  it("matches 400/422 statuses with model failure bodies", () => {
    expect(
      isModelUnavailableError(
        apiError({ statusCode: 400, responseBody: '{"error":{"code":"model_not_supported"}}' }),
      ),
    ).toBe(true);
    expect(
      isModelUnavailableError(
        apiError({ statusCode: 422, responseBody: "The model 'x' has been retired" }),
      ),
    ).toBe(true);
  });

  it("matches retirement and no-longer-available phrasing", () => {
    expect(
      isModelUnavailableError(
        apiError({ statusCode: 404, responseBody: "model 'x' is no longer available" }),
      ),
    ).toBe(true);
    expect(
      isModelUnavailableError(
        apiError({ statusCode: 400, responseBody: "The requested model has been deprecated" }),
      ),
    ).toBe(true);
  });

  it("matches when only the error message carries the pattern", () => {
    expect(
      isModelUnavailableError(
        apiError({ statusCode: 404, message: "The model 'g' does not exist" }),
      ),
    ).toBe(true);
  });

  it("matches when only the data payload carries the pattern", () => {
    expect(
      isModelUnavailableError(
        apiError({ statusCode: 404, data: { error: { code: "model_not_found" } } }),
      ),
    ).toBe(true);
  });

  it("rejects auth, rate-limit and server statuses even with model-ish bodies", () => {
    const body = "The model 'x' does not exist";
    for (const statusCode of [401, 403, 429, 500, 503]) {
      expect(isModelUnavailableError(apiError({ statusCode, responseBody: body }))).toBe(false);
    }
  });

  it("rejects non-API errors", () => {
    expect(isModelUnavailableError(new Error("The model 'x' does not exist"))).toBe(false);
    expect(isModelUnavailableError("model_not_found")).toBe(false);
    expect(isModelUnavailableError(null)).toBe(false);
    expect(isModelUnavailableError(undefined)).toBe(false);
  });

  it("rejects 400s whose body does not mention a model failure", () => {
    expect(
      isModelUnavailableError(
        apiError({
          statusCode: 400,
          responseBody: '{"error":{"message":"content policy violation"}}',
        }),
      ),
    ).toBe(false);
    expect(
      isModelUnavailableError(
        apiError({ statusCode: 400, responseBody: "invalid request: messages must not be empty" }),
      ),
    ).toBe(false);
  });

  it("rejects ambiguous bodies that mention a model without a failure pattern", () => {
    expect(
      isModelUnavailableError(
        apiError({
          statusCode: 400,
          responseBody: "model context length exceeded for this request",
        }),
      ),
    ).toBe(false);
  });

  it("rejects errors without a status code", () => {
    expect(
      isModelUnavailableError(apiError({ responseBody: "The model 'x' does not exist" })),
    ).toBe(false);
  });
});
