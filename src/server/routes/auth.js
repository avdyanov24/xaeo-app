import { readJson } from '../http/body.js';
import { HttpError, tooManyRequests, unauthorized, validationFailed } from '../lib/errors.js';
import { validate } from '../lib/validate.js';
import { INVALID_CREDENTIALS } from '../services/auth-service.js';

const EMAIL = { type: 'email', required: true, max: 254 };

/** Length rules for a new password; the same limits apply at sign-up and when changing it. */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;

const SIGNUP = {
  name: { type: 'string', required: true, min: 1, max: 100 },
  email: EMAIL,
  // Checked by checkNewPassword: length is the rule that matters, and the cap keeps hashing bounded.
  password: { type: 'raw', required: true },
  workspaceName: { type: 'string', required: true, min: 1, max: 100 },
};

const LOGIN = {
  email: EMAIL,
  password: { type: 'raw', required: true },
};

/**
 * Sign-up, sign-in, sign-out and the current session.
 * @param {ReturnType<import('../http/router.js').createRouter>} router
 * @param {{
 *   auth: ReturnType<import('../services/auth-service.js').createAuthService>,
 *   sessionHttp: ReturnType<import('../http/session.js').createSessionHttp>,
 *   loginLimiter: ReturnType<import('../lib/rate-limit.js').createFailureLimiter>,
 * }} deps
 */
export function registerAuthRoutes(router, { auth, sessionHttp, loginLimiter }) {
  router.post('/api/signup', async (ctx) => {
    const input = validate(SIGNUP, await readJson(ctx.req));
    checkNewPassword(input.password);
    const result = await auth.signup(input);
    sessionHttp.setSessionCookie(ctx.res, result);
    return { status: 201, body: sessionBody(result.session) };
  });

  router.post('/api/login', async (ctx) => {
    const input = validate(LOGIN, await readJson(ctx.req));
    // Failed attempts are counted per client address and email, so guessing one
    // account's password is slowed without locking that account for everyone else.
    const limitKey = `${ctx.req.socket.remoteAddress}|${input.email.toLowerCase()}`;
    const retryAfter = loginLimiter.retryAfterSeconds(limitKey);
    if (retryAfter > 0) throw tooManyRequests(retryAfter);

    let result;
    try {
      if (typeof input.password !== 'string') throw unauthorized(INVALID_CREDENTIALS);
      result = await auth.login(input);
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) loginLimiter.recordFailure(limitKey);
      throw error;
    }
    loginLimiter.reset(limitKey);
    // Signing in again replaces any session this browser already had.
    auth.logout(sessionHttp.readToken(ctx.req));
    sessionHttp.setSessionCookie(ctx.res, result);
    return sessionBody(result.session);
  });

  router.post('/api/logout', (ctx) => {
    auth.logout(sessionHttp.readToken(ctx.req));
    sessionHttp.clearSessionCookie(ctx.res);
  });

  router.get(
    '/api/session',
    sessionHttp.requireUser((ctx) => sessionBody(ctx.session)),
  );
}

/** What the browser learns about a session: never the token, never the password hash. */
const sessionBody = ({ user, workspace }) => ({ user, workspace });

/** Passwords are raw input (never trimmed): every character the user typed counts. */
export function checkNewPassword(password, field = 'password') {
  let message;
  if (typeof password !== 'string') message = 'must be a string';
  else if (password.length < PASSWORD_MIN_LENGTH)
    message = `must be at least ${PASSWORD_MIN_LENGTH} characters`;
  else if (password.length > PASSWORD_MAX_LENGTH)
    message = `must be at most ${PASSWORD_MAX_LENGTH} characters`;
  if (message) throw validationFailed([{ field, message }]);
}
