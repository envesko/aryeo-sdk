import { AryeoConfirmationError, AryeoError } from "./errors.js";
import { isUuid } from "./query.js";

export type Target = { id: string; number?: unknown; company_id?: string; company?: { id?: string } };

function companyIds(record: Target): unknown[] {
  const ids: unknown[] = [];
  if (Object.hasOwn(record, "company_id")) ids.push(record.company_id);
  if (Object.hasOwn(record, "company")) ids.push(record.company?.id);
  return ids;
}

export function verifyCompanies(order: Target, member: Target): void {
  const ids = [...companyIds(order), ...companyIds(member)];
  const invalid = ids.some(id => typeof id !== "string" || !id.trim());
  if (invalid || new Set(ids).size > 1) {
    throw new AryeoConfirmationError("payroll.items.create", "company_team_member_id");
  }
}

export function validatePayroll(body: Record<string, unknown>): void {
  for (const field of ["order_id", "company_team_member_id"]) {
    if (!isUuid(body[field])) throw new AryeoError(`${field} must be one UUID string`);
  }
  if (!Number.isSafeInteger(body.amount)) throw new AryeoError("amount must be integer cents");
  if (!isCalendarDate(body.submitted_date)) {
    throw new AryeoError("submitted_date must be YYYY-MM-DD");
  }
  validateText(body);
}

function validateText(body: Record<string, unknown>): void {
  if (typeof body.title !== "string" || !body.title.trim()) throw new AryeoError("title is required");
  if (body.note != null && typeof body.note !== "string") throw new AryeoError("note must be a string");
}

function isCalendarDate(date: unknown): boolean {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  if (date.startsWith("0000") || !Number.isFinite(Date.parse(date))) return false;
  return new Date(date).toISOString().slice(0, 10) === date;
}
