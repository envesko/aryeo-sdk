import { isUuid } from "./query.js";
import { ScanCoverage, type ScanPage } from "./scan-coverage.js";

/** Track gaps as well as page limits so callers can distinguish absence from an incomplete scan. */
export class FilteredScan {
  readonly matched: unknown[] = [];
  readonly #seen = new Set<string>();
  readonly #coverage = new ScanCoverage();
  #uncertain = false;

  get scanned(): number {
    return this.#coverage.scanned;
  }

  constructor(private readonly filters: ReadonlyArray<{ name: string; value: unknown }>) {}

  get truncated(): boolean {
    return !this.#coverage.complete || this.#uncertain;
  }

  accept(response: ScanPage, page: number): boolean {
    if (!Array.isArray(response?.data)) return false;
    const { status = "success", meta = {} } = response;
    if (status !== "success" || !meta) return false;
    if (!this.#coverage.accepts(meta, page)) return false;
    for (const row of response.data) {
      if (this.#matches(row)) this.matched.push(row);
    }
    return this.#coverage.advance(meta, page, response.data.length);
  }

  #matches(item: unknown): boolean {
    if (typeof item !== "object" || item === null) {
      this.#uncertain = true;
      return false;
    }
    const row = item as Record<string, unknown>;
    if (this.#repeated(row.id)) return false;
    return this.filters.every(({ name, value }) => {
      const actual = readField(row, name);
      if (actual === undefined) this.#uncertain = true;
      if (typeof actual === "string" && typeof value === "string") return actual.toLowerCase() === value.toLowerCase();
      return actual === value;
    });
  }

  #repeated(id: unknown): boolean {
    if (typeof id !== "string" || !id) {
      this.#uncertain = true;
      return false;
    }
    // Compare UUIDs by value, retaining the provider's spelling on the row.
    const key = isUuid(id) ? id.toLowerCase() : id;
    if (this.#seen.has(key)) {
      this.#uncertain = true;
      return true;
    }
    this.#seen.add(key);
    return false;
  }
}

function readField(row: Record<string, unknown>, name: string): unknown {
  const key = name.replace(/[A-Z]/g, c => "_" + c.toLowerCase());
  const direct = row[key];
  if (!key.endsWith("_id")) return direct;
  const link = row[key.slice(0, -3)] as { id?: unknown } | null | undefined;
  if (link === undefined) return direct;
  const nested = link === null ? null : link.id ?? undefined;
  if (direct !== undefined && direct !== nested) return undefined;
  return nested;
}
