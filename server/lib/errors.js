// Throw an HttpError anywhere in a route and the error handler in
// server/app.js turns it into a JSON response: { error, code }.
export class HttpError extends Error {
  constructor(status, message, code = undefined, extra = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const badRequest = (message) => new HttpError(400, message, 'BAD_REQUEST');
export const notFound = (message = 'Not found.') => new HttpError(404, message, 'NOT_FOUND');
export const conflict = (message, extra) => new HttpError(409, message, 'CONFLICT', extra);
