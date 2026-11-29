/**
 * Errors that carry an HTTP status and a stable machine-readable code.
 * Services throw these; the HTTP layer turns them into the JSON error envelope.
 */
export class HttpError extends Error {
  /**
   * @param {number} status HTTP status code
   * @param {string} code stable snake_case code clients can branch on
   * @param {string} message human-readable message, safe to show to users
   * @param {object} [details] optional extra fields (for example validation issues)
   */
  constructor(status, code, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/** 400: the request cannot be understood or breaks a rule that is not about one field. */
export const badRequest = (message = 'The request is invalid.', details) =>
  new HttpError(400, 'bad_request', message, details);
/** 422: one or more fields are invalid; `issues` is a list of `{ field, message }`. */
export const validationFailed = (issues) =>
  new HttpError(422, 'validation_failed', 'Some fields are invalid.', { issues });
/** 401: no valid session. */
export const unauthorized = (message = 'Sign in to continue.') =>
  new HttpError(401, 'unauthorized', message);
/** 403: signed in, but not allowed to do this. */
export const forbidden = (message = 'You do not have access to this resource.') =>
  new HttpError(403, 'forbidden', message);
/** 404: the thing does not exist, or belongs to another workspace. */
export const notFound = (message = 'Not found.') => new HttpError(404, 'not_found', message);
/** 405: the path exists but not for this method; `allowed` lists the methods that work. */
export const methodNotAllowed = (allowed) =>
  new HttpError(405, 'method_not_allowed', 'Method not allowed.', { allowed });
/** 409: the request clashes with the current state, such as a duplicate or a scan already running. */
export const conflict = (message = 'The resource already exists.') =>
  new HttpError(409, 'conflict', message);
/** 429: too many failed attempts; `retryAfterSeconds` is how long to wait. */
export const tooManyRequests = (retryAfterSeconds) =>
  new HttpError(429, 'too_many_requests', 'Too many attempts. Try again later.', {
    retryAfterSeconds,
  });
/** 413: the body is over the `limit` in bytes. */
export const payloadTooLarge = (limit) =>
  new HttpError(413, 'payload_too_large', `Request body is larger than ${limit} bytes.`);
/** 415: the body is not the `expected` content type. */
export const unsupportedMediaType = (expected) =>
  new HttpError(415, 'unsupported_media_type', `Expected ${expected}.`);
