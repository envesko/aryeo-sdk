type PageMeta = { current_page?: number; last_page?: number; total?: number };

/** Coverage includes records excluded by the local filters. */
export class ScanCoverage {
  scanned = 0;
  complete = false;
  #total: number | undefined;
  #lastPage: number | undefined;

  accepts(meta: PageMeta, page: number): boolean {
    if (meta.current_page !== undefined && meta.current_page !== page) return false;
    return this.#lastPage === undefined || this.#lastPage === meta.last_page;
  }

  /** Whether the provider identified another page worth reading. */
  advance(meta: PageMeta, page: number, count: number): boolean {
    this.scanned += count;
    if (meta.total !== undefined && !this.#recordTotal(meta.total)) return false;
    const last = meta.last_page;
    if (last === undefined) {
      this.complete = this.#total === this.scanned;
      return false;
    }
    return this.#advanceToLastPage(last, page, count);
  }

  #advanceToLastPage(last: number, page: number, count: number): boolean {
    this.#lastPage = last;
    if (last === page) this.complete = this.#total === undefined || this.#total === this.scanned;
    return count > 0 && Number.isSafeInteger(last) && last > page;
  }

  #recordTotal(total: number): boolean {
    if (!Number.isSafeInteger(total) || total < 0) return false;
    this.#total ??= total;
    return this.#total === total;
  }
}

export interface ScanPage {
  status?: string;
  data?: unknown[];
  meta?: PageMeta;
}
