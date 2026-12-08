import { APICallError } from "ai";

const MODEL_FAILURE_STATUSES: ReadonlySet<number> = new Set([400, 404, 422]);

const MODEL_MENTION = /model/i;
const FAILURE_PATTERN =
  /not found|not supported|not available|does not exist|unknown|invalid|retired|disabled|deprecated|no longer|model_not_found|model_not_supported/i;

export function isModelUnavailableError(error: unknown): boolean {
  if (!APICallError.isInstance(error)) return false;
  const status = error.statusCode;
  if (status === undefined || !MODEL_FAILURE_STATUSES.has(status)) return false;
  const haystack = [
    error.responseBody ?? "",
    typeof error.data === "string" ? error.data : JSON.stringify(error.data ?? ""),
    error.message,
  ].join("\n");
  return MODEL_MENTION.test(haystack) && FAILURE_PATTERN.test(haystack);
}
