export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export const Errors = {
  unauthorized: (msg = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', msg),
  forbidden: (msg = 'Insufficient permissions for this resource') =>
    new AppError(403, 'FORBIDDEN', msg),
  tenantViolation: (msg = 'Cross-tenant access denied') =>
    new AppError(403, 'TENANT_ISOLATION_VIOLATION', msg),
  notFound: (resource = 'Resource') => new AppError(404, 'NOT_FOUND', `${resource} not found`),
  conflict: (msg: string, code = 'CONFLICT') => new AppError(409, code, msg),
  badRequest: (msg: string, details?: unknown, code = 'VALIDATION_ERROR') =>
    new AppError(400, code, msg, details),
  quotaExceeded: (msg: string) => new AppError(429, 'QUOTA_EXCEEDED', msg),
  tooManyRequests: (msg = 'Rate limit exceeded') => new AppError(429, 'RATE_LIMITED', msg),
  serviceUnavailable: (msg: string) => new AppError(503, 'SERVICE_UNAVAILABLE', msg),
};
