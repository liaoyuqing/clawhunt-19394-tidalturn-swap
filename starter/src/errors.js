export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const asyncRoute = (handler) => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

export function notFoundHandler(req, res) {
  res.status(404).json({ ok: false, error: "NOT_FOUND", message: "未找到对应资源或路由" });
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) {
    const payload = { ok: false, error: error.code, message: error.message };
    if (error.details !== undefined) payload.details = error.details;
    return res.status(error.status).json(payload);
  }
  if (error && error.type === "entity.parse.failed") {
    return res.status(400).json({ ok: false, error: "VALIDATION_ERROR", message: "请求体不是合法 JSON" });
  }
  if (error && error.code === 11000) {
    return res.status(409).json({ ok: false, error: "DUPLICATE_RESOURCE", message: "同名资源已存在" });
  }
  console.error("Unexpected request failure", error && error.message ? error.message : error);
  return res.status(500).json({ ok: false, error: "INTERNAL_ERROR", message: "服务器内部错误" });
}
