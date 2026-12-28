import { HttpError } from "../errors.js";

export function requireString(value, field, options = {}) {
  const min = options.min ?? 1;
  const max = options.max ?? 200;
  if (typeof value !== "string") throw new HttpError(400, "VALIDATION_ERROR", field + " 必须是字符串");
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new HttpError(400, "VALIDATION_ERROR", field + " 长度必须在 " + min + "-" + max + " 之间");
  }
  return trimmed;
}

export function optionalString(value, field, max = 200) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new HttpError(400, "VALIDATION_ERROR", field + " 必须是字符串");
  const trimmed = value.trim();
  if (trimmed.length > max) throw new HttpError(400, "VALIDATION_ERROR", field + " 过长");
  return trimmed;
}

export function parseId(value, field) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{2,80}$/.test(value)) {
    throw new HttpError(400, "VALIDATION_ERROR", field + " 格式不正确");
  }
  return value;
}

export function parseDate(value, field) {
  if (typeof value !== "string" && !(value instanceof Date)) {
    throw new HttpError(400, "VALIDATION_ERROR", field + " 必须是日期时间字符串");
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, "VALIDATION_ERROR", field + " 不是合法日期");
  return date;
}

export function iso(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function parsePagination(query, defaults = {}) {
  const limitDefault = defaults.limit ?? 10;
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? limitDefault : Number(query.limit);
  if (!Number.isInteger(page) || page < 1) throw new HttpError(400, "VALIDATION_ERROR", "page 必须为正整数");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new HttpError(400, "VALIDATION_ERROR", "limit 必须为 1-50 的整数");
  return { page, limit, skip: (page - 1) * limit };
}

export function parseDateFilter(value, field = "date") {
  if (value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, "VALIDATION_ERROR", field + " 必须为 YYYY-MM-DD");
  }
  const start = new Date(value + "T00:00:00.000Z");
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, "VALIDATION_ERROR", field + " 不是有效日期");
  }
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}
