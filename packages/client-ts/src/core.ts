/**
 * The client core. Drives every call from the generated descriptor table, so
 * adding an operation to the manifest is all it takes to make it callable.
 */
import {
  AryeoError,
  AryeoConfirmationError,
  AryeoUnavailableOperationError,
} from "./errors.js";
import { buildPath, buildQuery, isUuid } from "./query.js";
import { validatePayroll, verifyCompanies, type Target } from "./payroll-validation.js";
import { FilteredScan } from "./filtered-scan.js";
import type { ScanPage } from "./scan-coverage.js";
import { Transport, type TransportOptions } from "./transport.js";
import {
  BASE_URL,
  OPERATIONS,
  type OperationDescriptor,
  type OperationId,
} from "./generated/operations.v1.js";

export interface ClientOptions extends Omit<TransportOptions, "baseUrl"> {
  baseUrl?: string;
  /**
   * How many pages a client-side filter may walk. The API ignores a handful of
   * filters, and those are applied here instead; this bounds that work.
   */
  scanMaxPages?: number;
}

/** What the client did, stated plainly enough to act on. */
export interface ResultMeta {
  /** True when every filter was applied by the API. */
  serverSideFiltered: boolean;
  appliedInClient?: string[];
  recordsScanned?: number;
  recordsMatched?: number;
  pagesScanned?: number;
  scanLimit?: number;
  /**
   * True when a page limit, missing identity or inconsistent metadata prevents
   * the client from establishing complete coverage.
   */
  truncated?: boolean;
  note?: string;
}

export interface Result<T> {
  data: T;
  meta: ResultMeta & Record<string, unknown>;
}

export class AryeoCore {
  readonly #transport: Transport;
  readonly #scanMaxPages: number;
  readonly #pending = new Set<string>();

  constructor(options: ClientOptions) {
    const { baseUrl, scanMaxPages, ...rest } = options;
    this.#transport = new Transport({ ...rest, baseUrl: baseUrl ?? BASE_URL });
    this.#scanMaxPages = scanMaxPages ?? 20;
  }

  descriptorFor(operationId: OperationId): OperationDescriptor {
    return OPERATIONS[operationId] as OperationDescriptor;
  }

  /**
   * `params` is a plain object rather than a Record because the generated
   * parameter types are interfaces, which have no index signature. Narrowing
   * once here beats a cast at every generated call site.
   */
  async call<T = unknown>(
    operationId: OperationId,
    paramsIn: object = {},
  ): Promise<Result<T>> {
    const params = { ...paramsIn } as Record<string, unknown>;
    const descriptor = this.descriptorFor(operationId);

    if (operationId === "scheduling.itemGroupings.list") {
      const itemId = params["item_ids"];
      if (!isUuid(itemId)) {
        throw new AryeoError("item_ids must be one UUID string");
      }
    }

    if (descriptor.availability !== "available") {
      throw new AryeoUnavailableOperationError(operationId, descriptor.availability);
    }

    const orderItemWrite = descriptor.mutates && operationId.startsWith("orderItems.");
    if (descriptor.mutates) {
      const field = descriptor.confirmField ?? "identifier";
      const confirmation = params["confirm"];
      if (typeof confirmation !== "string" || !confirmation.trim() ||
          ((descriptor.confirmInBody || descriptor.path.includes(`{${field}}`)) && confirmation !== params[field])) {
        throw new AryeoConfirmationError(operationId, field);
      }
      if (["payRunItemId", "orderItemId", "order_id"].includes(field) && !isUuid(params[field])) {
        throw new AryeoError(`${field} must be one UUID string`);
      }
    }

    if (orderItemWrite) {
      const allowed = new Set(["confirm", descriptor.confirmField, ...(descriptor.body ?? [])]);
      const unknown = Object.keys(params).find((key) => !allowed.has(key));
      if (unknown !== undefined) throw new AryeoError(`Unsupported order item field: ${unknown}`);
    }

    const { path, used } = buildPath(descriptor.path, params);
    const rest: Record<string, unknown> = Object.create(null);
    for (const [key, value] of Object.entries(params)) {
      if (!used.has(key)) rest[key] = value;
    }

    const { query, clientSide } = buildQuery(operationId, descriptor, rest);

    // A body-bearing method sends whatever the descriptor names as body.
    let body: Record<string, unknown> | undefined;
    if (descriptor.method !== "GET" && descriptor.body) {
      body = {};
      for (const key of descriptor.body) {
        if (rest[key] !== undefined) body[key] = rest[key];
      }
      if (descriptor.writeFields) validateWriteBody(descriptor, body);
      if (operationId === "payroll.items.update" || operationId === "payroll.items.create") validatePayroll(body);
    }

    if (clientSide.length === 0) {
      const key = descriptor.mutates ? writeTarget(operationId, params) : undefined;
      if (key && this.#pending.has(key)) throw new AryeoError("A write to this target is already in progress.");
      if (key) this.#pending.add(key);
      try {
        const verifiedWrite = operationId === "orders.deliver" || operationId === "payroll.items.create"
          ? { operation: operationId, orderId: await this.#verifyOrder(operationId, params) } as const
          : undefined;
        const data = await this.#transport.request<T>({
          method: descriptor.method, path, query,
          ...(orderItemWrite ? { orderItemTarget: params["confirm"] as string } : {}),
          ...(descriptor.confirmField === "payRunItemId" ? { payRunItemId: params["payRunItemId"] as string } : {}),
          ...(verifiedWrite ? { verifiedWrite } : {}),
          ...(body ? { body } : {}),
        });
        return { data, meta: { serverSideFiltered: true } };
      } finally {
        if (key) this.#pending.delete(key);
      }
    }

    if (operationId === "orders.list" && clientSide.some((filter) => filter.name === "listingId")) {
      const includes = new Set((query["include"] ?? "").split(",").filter(Boolean));
      includes.add("listing");
      query["include"] = [...includes].join(",");
    }
    return this.#scan<T>(operationId, descriptor, path, query, clientSide);
  }

  async #verifyOrder(operationId: string, params: Record<string, unknown>): Promise<string> {
    const orderId = operationId === "orders.deliver" ? params.orderId : params.order_id;
    if (!isUuid(orderId)) throw new AryeoError("The order ID must be a UUID.");
    const order = await this.#readTarget("orders.get", { orderId }, orderId);
    const number = order.number;
    const valid = typeof number === "string" || Number.isSafeInteger(number);
    if (!valid || String(number) !== params.confirm) {
      throw new AryeoConfirmationError(operationId, "number");
    }
    if (operationId === "payroll.items.create") {
      const memberId = params.company_team_member_id as string;
      const member = await this.#readTarget("companyTeamMembers.get", { memberId }, memberId);
      verifyCompanies(order, member);
    }
    return orderId;
  }

  async #readTarget(operation: OperationId, params: object, id: string) {
    const { data: result } = await this.call<{ status?: string; data?: Target }>(operation, params);
    const failed = result?.status !== undefined && result.status !== "success";
    if (result?.data?.id !== id || failed) {
      throw new AryeoConfirmationError(operation, "id");
    }
    return result.data;
  }

  /**
   * Walk pages applying the filters the API will not, and say exactly what was
   * covered. The alternative, returning an unfiltered page as though it were
   * filtered, is the failure this whole SDK exists to prevent.
   */
  async #scan<T>(
    operationId: string,
    descriptor: OperationDescriptor,
    path: string,
    query: Record<string, string>,
    clientSide: Array<{ name: string; value: unknown }>,
  ): Promise<Result<T>> {
    const perPage = descriptor.perPageMax ?? 100;
    const scan = new FilteredScan(clientSide);
    let pages = 0;
    while (pages < this.#scanMaxPages) {
      pages++;
      const response = await this.#transport.request<ScanPage>({
        method: "GET",
        path,
        query: { ...query, page: String(pages), per_page: String(perPage) },
      });
      if (!scan.accept(response, pages)) break;
    }
    const { matched, scanned, truncated } = scan;
    const names = clientSide.map((f) => f.name);

    return {
      data: matched as T,
      meta: {
        serverSideFiltered: false,
        appliedInClient: names,
        recordsScanned: scanned,
        recordsMatched: matched.length,
        pagesScanned: pages,
        scanLimit: this.#scanMaxPages * perPage,
        truncated,
        note:
          `Aryeo does not filter ${operationId} by ${names.join(", ")}, so it was applied here ` +
          `over a bounded scan.` +
          (truncated
            ? " The scan could not verify full coverage, so this result is INCOMPLETE."
            : ""),
      },
    };
  }
}

function validateWriteBody(descriptor: OperationDescriptor, body: Record<string, unknown>): void {
  if (Object.keys(body).length === 0) throw new AryeoError("Supply at least one writable order item field.");
  for (const [key, spec] of Object.entries(descriptor.writeFields!)) {
    const value = body[key];
    if ((value === undefined && !spec.required) || (value === null && spec.nullable)) continue;
    if (spec.type === "uuid" && !isUuid(value)) throw new AryeoError(`${key} must be one UUID string`);
    if (spec.type === "string" && (typeof value !== "string" || (spec.maxLength !== undefined && [...value].length > spec.maxLength))) {
      throw new AryeoError(`${key} must be a string of at most ${spec.maxLength} characters`);
    }
    if (spec.type === "integer" && (typeof value !== "number" || !Number.isSafeInteger(value)
        || value < (spec.min ?? 0) || (spec.max !== undefined && value > spec.max))) {
      throw new AryeoError(`${key} must be an integer of at least ${spec.min ?? 0}${spec.max === undefined ? "" : ` and at most ${spec.max}`}`);
    }
  }
  if (descriptor.bodyAlternatives && !descriptor.bodyAlternatives.some((keys) => keys.every((key) => {
    const value = body[key];
    return value != null && (typeof value !== "string" || value.trim().length > 0);
  }))) {
    throw new AryeoError("Supply " + descriptor.bodyAlternatives.map((keys) => keys.join(", ")).join(" or ") + ".");
  }
}

function writeTarget(operation: string, params: Record<string, unknown>): string | undefined {
  if (operation === "orders.deliver") return "delivery:" + params.orderId;
  if (operation === "payroll.items.create") return "payroll:" + params.order_id;
  if (operation === "orderItems.create") return "items:" + params.order_id;
  if (operation.startsWith("payroll.items.")) return "pay-item:" + params.payRunItemId;
  if (operation.startsWith("orderItems.")) return "order-item:" + params.orderItemId;
  return undefined;
}
