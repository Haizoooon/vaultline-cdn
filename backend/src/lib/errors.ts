export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Not authenticated.') =>
  new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have permission to perform this action.') =>
  new AppError(403, 'forbidden', message);
export const notFound = (message = 'Resource not found.') =>
  new AppError(404, 'not_found', message);
export const conflict = (message: string, details?: unknown) =>
  new AppError(409, 'conflict', message, details);
export const tooLarge = (message: string) => new AppError(413, 'too_large', message);
export const quotaExceeded = (message: string) => new AppError(507, 'quota_exceeded', message);
export const tooManyRequests = (message = 'Too many requests. Please try again later.') =>
  new AppError(429, 'rate_limited', message);
