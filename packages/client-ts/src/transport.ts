/**
 * The one place a request is made and the one place a credential exists.
 *
 * The Authorization header contains the API key. Keep request headers out
 * of errors, retry callbacks and logs.
 */
import { isUuid } from "./query.js";
import { AryeoDeletedUpstreamError, AryeoHttpError, AryeoPayrollWriteOutcomeError, AryeoOrderItemWriteOutcomeError, AryeoWriteOutcomeError } from "./errors.js";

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
  verifiedWrite?: { operation: "orders.deliver" | "payroll.items.create"; orderId: string };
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
          if (spec.verifiedWrite) return readVerifiedResponse<T>(spec, response.status, text);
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
        if (isCheckedWrite(spec)) throw writeFailure(spec, err);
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
          ...(spec.method !== "GET" ? { redirect: "manual" as const } : {}),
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
      if (received && isCheckedWrite(spec)) return { response: received, text: "" };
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

function matchesLinks(body: Record<string, unknown>, data: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(body)) {
    if (!key.endsWith("_id")) continue;
    if (Object.hasOwn(data, key) && data[key] !== value) return false;
    const relation = key.slice(0, -3);
    if (!Object.hasOwn(data, relation)) continue;
    const link = data[relation] as { id?: unknown } | null;
    if (link === null ? value !== null : link.id !== value) return false;
  }
  return true;
}

function isCheckedWrite(spec: RequestSpec): boolean {
  return Boolean(spec.payRunItemId || spec.orderItemTarget || spec.verifiedWrite);
}

function unknownOutcome(spec: RequestSpec, status?: number): Error {
  if (spec.orderItemTarget) return new AryeoOrderItemWriteOutcomeError(spec.orderItemTarget, spec.method, status);
  if (spec.payRunItemId) return new AryeoPayrollWriteOutcomeError(spec.payRunItemId, status);
  return new AryeoWriteOutcomeError(spec.verifiedWrite!.operation, status);
}

function writeFailure(spec: RequestSpec, error: unknown): unknown {
  if (error instanceof AryeoHttpError) {
    if (error.status >= 400 && error.status < 500 && error.status !== 408) return error;
    return unknownOutcome(spec, error.status);
  }
  if (error instanceof AryeoOrderItemWriteOutcomeError || error instanceof AryeoPayrollWriteOutcomeError ||
      error instanceof AryeoWriteOutcomeError) return error;
  return unknownOutcome(spec);
}

type Acknowledgement = { status: "success"; data?: Record<string, unknown> };

function acknowledged(text: string): Acknowledgement | undefined {
  try {
    const payload = JSON.parse(text);
    if (payload?.status === "success") return payload;
  } catch {
    // A lost or invalid acknowledgement requires read-back before retrying.
  }
  return undefined;
}

function readVerifiedResponse<T>(spec: RequestSpec, status: number, text: string): T {
  const { operation, orderId } = spec.verifiedWrite!;
  const delivery = operation === "orders.deliver";
  if (delivery && status === 204 && !text) return {} as T;
  const payload = acknowledged(text);
  if (!payload) throw unknownOutcome(spec, status);
  const matches = delivery
    ? deliveryMatches(orderId, payload.data)
    : createdPayrollMatches(spec.body as Record<string, unknown>, payload.data);
  if (!matches) throw unknownOutcome(spec, status);
  return payload as T;
}

function deliveryMatches(orderId: string, data?: Record<string, unknown>): boolean {
  if (data == null) return true;
  if (Array.isArray(data)) return data.length === 0;
  if (typeof data !== "object") return false;
  if (Object.hasOwn(data, "id") && data.id !== orderId) return false;
  return matchesLinks({ order_id: orderId }, data);
}

function createdPayrollMatches(sent: Record<string, unknown>, data?: Record<string, unknown>): boolean {
  if (!data || !isUuid(data.id)) return false;
  if (Object.hasOwn(data, "amount") && sent.amount !== data.amount) return false;
  return matchesLinks(sent, data);
}

function matchesOrderItem(spec: RequestSpec, target: string, data: Record<string, unknown>): boolean {
  const body = spec.body as Record<string, unknown>;
  const correctId = spec.method === "POST" ? isUuid(data.id) : data.id === target;
  if (!correctId || !matchesLinks(body, data)) return false;
  const required = ["unit_price_amount", "quantity"];
  const optional = ["title", "subtitle", "description", "duration"].filter(field => Object.hasOwn(data, field));
  return [...required, ...optional].every(field => body[field] === undefined || data[field] === body[field]);
}

function readOrderItemResponse<T>(spec: RequestSpec, target: string, status: number, text: string): T {
  if (spec.method === "DELETE" && status === 204 && text === "") return {} as T;
  const expected = spec.method === "POST" ? 201 : spec.method === "PUT" ? 200 : undefined;
  const payload = acknowledged(text);
  if (status === expected && payload?.data && matchesOrderItem(spec, target, payload.data)) return payload as T;
  throw unknownOutcome(spec, status);
}

function readPayrollResponse<T>(itemId: string, spec: RequestSpec, status: number, text: string): T {
  if (spec.method === "DELETE" && status === 204 && text === "") return {} as T;
  const payload = acknowledged(text);
  if (spec.method !== "PUT" || status !== 200 || payload?.data?.id !== itemId) throw unknownOutcome(spec, status);
  const body = spec.body as Record<string, unknown>;
  if (payload.data.amount !== body.amount || !matchesLinks(body, payload.data)) throw unknownOutcome(spec, status);
  return payload as T;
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
