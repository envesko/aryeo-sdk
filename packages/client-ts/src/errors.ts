/**
 * Errors the client raises.
 *
 * The distinctions here are not decoration. Each one exists because callers
 * were observed doing the wrong thing when the failure arrived as a generic
 * HTTP error: retrying something that will never succeed, or treating an
 * unfiltered collection as a filtered one.
 */

export class AryeoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** A non-success response from the API. */
export class AryeoHttpError extends AryeoError {
  readonly status: number;
  readonly body: string;
  readonly path: string;
  /** Field errors, when the API returned its `data` map of them. */
  readonly fields: Record<string, string[]> | undefined;

  constructor(args: {
    status: number;
    body: string;
    path: string;
    fields?: Record<string, string[]>;
  }) {
    super(`Aryeo ${args.status} on ${args.path}: ${summarise(args.fields)}`);
    this.status = args.status;
    this.body = args.body;
    this.path = args.path;
    this.fields = args.fields;
    // Explicit diagnostics remain available to the caller, outside ordinary log serialization.
    Object.defineProperty(this, "body", { enumerable: false });
    Object.defineProperty(this, "fields", { enumerable: false });
  }

  /**
   * Whether retrying could plausibly help. True only when the API is talking
   * about its own problems. A 404 is never retryable: a record deleted
   * upstream returns one forever, and a checker that retried them in a loop is
   * how this rule was learned.
   */
  get retryable(): boolean {
    return this.status === 429 || (this.status >= 500 && this.status < 600);
  }
}

export class AryeoWriteOutcomeError extends AryeoError {
  readonly retryable = false;
  readonly outcomeUnknown = true;
  constructor(readonly operation: string, readonly status?: number) {
    const guidance = operation === "payroll.items.create"
      ? 'List all pages of payroll items for this order using orderIds and include: ["order", "company_team_member"]. ' +
        'Compare the team member ID, amount, submitted date and title. Do not resubmit if a match exists or the result is unclear.'
      : "Check the order before retrying.";
    super(`Aryeo may have applied ${operation}. ${guidance}`);
  }
}

/** A line-item write was sent, but its effect needs a read-back before another attempt. */
export class AryeoOrderItemWriteOutcomeError extends AryeoError {
  readonly retryable = false;
  readonly outcomeUnknown = true;
  constructor(readonly targetId: string, method: string, readonly status?: number) {
    const check = method === "POST" ? `Read order ${targetId} with its items` : `Check order item ${targetId} on its order`;
    super(`Aryeo may have applied the line-item write${status === undefined ? "." : ` (HTTP ${status}).`} ${check} before retrying.`);
  }
}

/** A payroll write was sent and its outcome needs an order-scoped read-back. */
export class AryeoPayrollWriteOutcomeError extends AryeoError {
  readonly retryable = false;
  readonly outcomeUnknown = true;
  constructor(readonly payRunItemId: string, readonly status?: number) {
    super(`Aryeo may have applied the payroll write${status === undefined ? "." : ` (HTTP ${status}).`} ` +
      `List the order's payroll items and check item ${payRunItemId} before retrying.`);
  }
}

/**
 * A record that was known to exist and no longer does. Callers should
 * reconcile their own copy rather than retry.
 */
export class AryeoDeletedUpstreamError extends AryeoError {
  readonly path: string;
  constructor(path: string) {
    super(
      `The record at ${path} no longer exists upstream. It was deleted in Aryeo. ` +
        `Reconcile your local copy; retrying will return 404 forever.`,
    );
    this.path = path;
  }
}

/** An operation the manifest records as not usable on this generation. */
export class AryeoUnavailableOperationError extends AryeoError {
  constructor(operationId: string, state: string, note?: string, alternative?: string) {
    const why =
      state === "absent"
        ? "does not exist on this API"
        : state === "unauthorised"
          ? "is refused for a standard API key"
          : "has not been verified and is not callable";
    super(
      `${operationId} ${why}.${note ? ` ${note}` : ""}` +
        (alternative ? ` Use ${alternative} instead.` : ""),
    );
  }
}

/**
 * A mutating call that did not carry its confirmation, or carried the wrong
 * one. The value has to be read off the target record, which means the caller
 * has to have fetched it.
 */
export class AryeoConfirmationError extends AryeoError {
  constructor(operationId: string, field: string, warns?: string) {
    super(
      `${operationId} changes data in Aryeo and needs confirmation. ` +
        `Pass confirm set to the target's ${field}.` +
        (warns ? ` ${warns}` : ""),
    );
  }
}

/**
 * A parameter the API accepts and then ignores, returning everything. Raised
 * rather than silently dropped, because a caller who passes one believes their
 * result is narrowed.
 */
export class AryeoIgnoredFilterError extends AryeoError {
  constructor(operationId: string, filter: string, useInstead?: string) {
    super(
      `${filter} is not supported on ${operationId}. Aryeo accepts it and returns the ` +
        `complete unfiltered collection, so passing it would give you results that look ` +
        `filtered and are not.` + (useInstead ? ` Use ${useInstead} instead.` : ""),
    );
  }
}

function summarise(fields?: Record<string, string[]>): string {
  if (!fields) return "Request failed.";
  for (const [name, messages] of Object.entries(fields)) {
    if (!/^[a-z_]{1,50}$/.test(name)) continue;
    const required = "The " + name.replaceAll("_", " ") + " field is required.";
    if (messages.includes(required)) return required;
  }
  return "Validation failed. Check the submitted fields.";
}
