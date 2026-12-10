/**
 * The one place a request is made and the one place a credential exists.
 *
 * Redaction lives here rather than at each call site on purpose. A generic
 * error handler that logged a whole failing request, headers included, is how
 * a live API key reached a log table in the codebase this SDK came from. If
 * the token never leaves this module, no call site can leak it.
 */
import { isUuid } from "./query.js";
import { AryeoDeletedUpstreamError, AryeoHttpError, AryeoPayrollWriteOutcomeError, AryeoOrderItemWriteOutcomeError } from "./errors.js";

export interface TransportOptions {
  apiKey: string;
  baseUrl: string;
  /** Defaults to globalThis.fetch. Injectable for tests and odd runtimes. */
  fetch?: typeof globalThis.fetch;
  /** Total attempts for safe reads, including the first. Writes get one attempt. Default 4. */
  maxAttempts?: number;
  /** First backoff step in milliseconds, doubled each attempt. Default 500. */
  baseDelayMs?: number;
  maxDelayMs?: number;
  timeoutMs?: number;
  /** Called with already-redacted detail. Never receives the token. */
  onRetry?: (info: { attempt: number; delayMs: number; status?: number; path: string }) => void;
}

export interface RequestSpec {
  method: string;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  /** Set when the caller knows the record existed, so a 404 means deleted. */
  expectExisting?: boolean;
  payRunItemId?: string;
  orderItemTarget?: string;
}

const RETRYABLE_NETWORK = new Set(["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN"]);
const RETRYABLE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export class Transport {
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #maxAttempts: number;
  readonly #baseDelayMs: number;
  readonly #maxDelayMs: number;
  readonly #timeoutMs: number;
  readonly #onRetry: TransportOptions["onRetry"];

  constructor(options: TransportOptions) {
    if (!options.apiKey) throw new Error("An Aryeo API key is required.");
    this.#apiKey = options.apiKey;
    this.#baseUrl = options.baseUrl.replace(/\/$/, "");
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#maxAttempts = options.maxAttempts ?? 4;
    this.#baseDelayMs = options.baseDelayMs ?? 500;
    this.#maxDelayMs = options.maxDelayMs ?? 8000;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
    this.#onRetry = options.onRetry;
  }

  async request<T>(spec: RequestSpec): Promise<T> {
    const url = this.#url(spec);
    const maxAttempts = RETRYABLE_METHODS.has(spec.method.toUpperCase()) ? this.#maxAttempts : 1;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { response, text } = await this.#send(url, spec);

        if (response.ok) {
          if (spec.orderItemTarget) return readOrderItemResponse<T>(spec, spec.orderItemTarget, response.status, text);
          if (spec.payRunItemId) return readPayrollResponse<T>(spec.payRunItemId, spec, response.status, text);
          return (text.length > 0 ? JSON.parse(text) : {}) as T;
        }

        // A record known to have existed and now 404ing was deleted upstream.
        // That is a reconciliation problem, not a transient failure.
        if (response.status === 404 && spec.expectExisting) {
          throw new AryeoDeletedUpstreamError(spec.path);
        }

        const error = new AryeoHttpError({
          status: response.status,
          body: text,
          path: spec.path,
          ...(fieldErrors(text) ? { fields: fieldErrors(text)! } : {}),
        });

        if (!error.retryable || attempt === maxAttempts) throw error;
        lastError = error;
        await this.#backoff(attempt, response, spec.path, response.status);
        continue;
      } catch (err) {
        if (spec.orderItemTarget) {
          if (err instanceof AryeoOrderItemWriteOutcomeError) throw err;
          if (err instanceof AryeoHttpError && err.status !== 408 && err.status < 500) throw err;
          throw new AryeoOrderItemWriteOutcomeError(spec.orderItemTarget, spec.method, err instanceof AryeoHttpError ? err.status : undefined);
        }
        if (spec.payRunItemId) throw payrollWriteFailure(spec.payRunItemId, err);
        if (err instanceof AryeoDeletedUpstreamError) throw err;
        if (err instanceof AryeoHttpError && !err.retryable) throw err;
        if (attempt === maxAttempts) throw err;
        if (!(err instanceof AryeoHttpError) && !isRetryableNetworkError(err)) throw err;
        lastError = err;
        await this.#backoff(attempt, undefined, spec.path);
      }
    }

    throw lastError;
  }

  #url(spec: RequestSpec): string {
    const url = new URL(this.#baseUrl + spec.path);
    for (const [key, value] of Object.entries(spec.query ?? {})) {
      url.searchParams.set(key, value);
    }
    return url.toString();
  }

  async #send(url: string, spec: RequestSpec): Promise<{ response: Response; text: string }> {
    const controller = new AbortController();
    let received: Response | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new DOMException("The request timed out.", "AbortError"));
      }, this.#timeoutMs);
    });
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.#apiKey}`,
        Accept: "application/json",
      };
      if (spec.body !== undefined) headers["Content-Type"] = "application/json";

      const request = (async () => {
        const response = await this.#fetch(url, {
          method: spec.method,
          headers,
          ...(spec.body !== undefined ? { body: JSON.stringify(spec.body) } : {}),
          signal: controller.signal,
        });
        received = response;
        return { response, text: await response.text() };
      })();
      return await Promise.race([request, deadline]);
    } catch (error) {
      // Preserve a received HTTP status even if its body stream was lost.
      if ((spec.payRunItemId || spec.orderItemTarget) && received) return { response: received, text: "" };
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async #backoff(attempt: number, response?: Response, path = "", status?: number): Promise<void> {
    const retryAfter = response?.headers.get("retry-after");
    const fromHeader = retryAfter ? Number(retryAfter) * 1000 : Number.NaN;
    const delayMs = Number.isFinite(fromHeader)
      ? Math.min(fromHeader, this.#maxDelayMs)
      : Math.min(this.#baseDelayMs * 2 ** (attempt - 1), this.#maxDelayMs);

    this.#onRetry?.({ attempt, delayMs, path, ...(status !== undefined ? { status } : {}) });
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

function readOrderItemResponse<T>(spec: RequestSpec, target: string, status: number, text: string): T {
  if (spec.method === "DELETE" && status === 204 && text === "") return {} as T;
  if ((spec.method === "POST" && status === 201) || (spec.method === "PUT" && status === 200)) {
    try {
      const payload = JSON.parse(text);
      const id = payload?.data?.id;
      const body = spec.body as Record<string, unknown>;
      if (payload?.status === "success" && typeof id === "string" &&
          (spec.method === "POST" ? isUuid(id) : id === target) &&
          ["unit_price_amount", "quantity"].every((key) => body[key] === undefined || payload.data[key] === body[key]) &&
          ["title", "subtitle", "description", "duration"].every((key) =>
            body[key] === undefined || !Object.hasOwn(payload.data, key) || payload.data[key] === body[key])) {
        return payload as T;
      }
    } catch {
      // A lost or malformed acknowledgement leaves the outcome unknown.
    }
  }
  throw new AryeoOrderItemWriteOutcomeError(target, spec.method, status);
}

function readPayrollResponse<T>(itemId: string, spec: RequestSpec, status: number, text: string): T {
  if (spec.method === "DELETE" && status === 204 && text === "") return {} as T;
  if (spec.method === "PUT" && status === 200) {
    const amount = (spec.body as { amount: number }).amount;
    try {
      const payload = JSON.parse(text);
      if (payload?.status === "success" && payload.data?.id === itemId && payload.data.amount === amount) {
        return payload as T;
      }
    } catch {
      // A malformed success response cannot confirm the outcome.
    }
  }
  throw new AryeoPayrollWriteOutcomeError(itemId, status);
}

function payrollWriteFailure(itemId: string, error: unknown): unknown {
  if (error instanceof AryeoPayrollWriteOutcomeError) return error;
  if (error instanceof AryeoHttpError) {
    if (error.status !== 408 && error.status < 500) return error;
    return new AryeoPayrollWriteOutcomeError(itemId, error.status);
  }
  return new AryeoPayrollWriteOutcomeError(itemId);
}

/**
 * Aryeo puts validation detail under `data` as {field: [message]}, with no
 * top-level message. Without pulling it out, every 422 reads as an
 * unexplained "unprocessable entity".
 */
function fieldErrors(body: string): Record<string, string[]> | undefined {
  try {
    const parsed = JSON.parse(body) as { data?: unknown };
    if (typeof parsed.data !== "object" || parsed.data === null || Array.isArray(parsed.data)) {
      return undefined;
    }
    const out: Record<string, string[]> = {};
    for (const [field, messages] of Object.entries(parsed.data as Record<string, unknown>)) {
      const list = (Array.isArray(messages) ? messages : [messages]).filter(
        (m): m is string => typeof m === "string",
      );
      if (list.length > 0) out[field] = list;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

function isRetryableNetworkError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: unknown }).code;
  const name = (err as { name?: unknown }).name;
  return (typeof code === "string" && RETRYABLE_NETWORK.has(code)) || name === "AbortError";
}
