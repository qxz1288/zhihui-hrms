'use strict';

class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const errors = {
  badRequest: (message, extra) => new HttpError(400, 'BAD_REQUEST', message, extra),
  unauthorized: (message = '请先登录', extra) => new HttpError(401, 'UNAUTHORIZED', message, extra),
  forbidden: (message = '没有权限', extra) => new HttpError(403, 'FORBIDDEN', message, extra),
  notFound: (message = '请求的资源不存在') => new HttpError(404, 'NOT_FOUND', message),
  conflict: (message, extra) => new HttpError(409, 'CONFLICT', message, extra),
  tooMany: (message, retryAfter) => new HttpError(429, 'TOO_MANY_REQUESTS', message, { retryAfter }),
  locked: (message, retryAfter) => new HttpError(423, 'LOCKED', message, { retryAfter }),
  upstream: (message) => new HttpError(502, 'CHANNEL_FAILED', message),
  internal: (message = '服务器开小差了，请稍后重试') => new HttpError(500, 'INTERNAL', message),
};

/** 把任意异常归一成 HttpError，避免向客户端泄露堆栈。 */
function toHttpError(err) {
  if (err instanceof HttpError) return err;
  const wrapped = new HttpError(500, 'INTERNAL', '服务器开小差了，请稍后重试');
  wrapped.cause = err;
  return wrapped;
}

module.exports = { HttpError, errors, toHttpError };
