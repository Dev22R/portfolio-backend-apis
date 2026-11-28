/**
 * Base operational error class with HTTP status code and machine-readable code.
 */
export class AppError extends Error {
  /**
   * @param {number} statusCode - HTTP status code.
   * @param {string} code - Machine-readable error code.
   * @param {string} message - Human-readable error message.
   * @param {boolean} [isOperational=true] - Whether the error is operational.
   */
  constructor(statusCode, code, message, isOperational = true) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class BadRequestError extends AppError {
  /**
   * @param {string} [message='Bad request']
   * @param {string} [code='BAD_REQUEST']
   */
  constructor(message = 'Bad request', code = 'BAD_REQUEST') {
    super(400, code, message);
  }
}

export class UnauthorizedError extends AppError {
  /**
   * @param {string} [message='Authentication required']
   * @param {string} [code='UNAUTHORIZED']
   */
  constructor(message = 'Authentication required', code = 'UNAUTHORIZED') {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  /**
   * @param {string} [message='Forbidden']
   * @param {string} [code='FORBIDDEN']
   */
  constructor(message = 'Forbidden', code = 'FORBIDDEN') {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  /**
   * @param {string} [message='Resource not found']
   * @param {string} [code='NOT_FOUND']
   */
  constructor(message = 'Resource not found', code = 'NOT_FOUND') {
    super(404, code, message);
  }
}

export class TooManyRequestsError extends AppError {
  /**
   * @param {string} [message='Too many requests']
   * @param {string} [code='RATE_LIMIT_EXCEEDED']
   */
  constructor(message = 'Too many requests', code = 'RATE_LIMIT_EXCEEDED') {
    super(429, code, message);
  }
}
