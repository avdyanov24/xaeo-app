import { readJson } from '../http/body.js';
import { HttpError, tooManyRequests } from '../lib/errors.js';
import { validate } from '../lib/validate.js';
import { checkNewPassword } from './auth.js';

const CHANGE_PASSWORD = {
  currentPassword: { type: 'raw', required: true },
  newPassword: { type: 'raw', required: true },
};

/** The signed-in person's own sign-in settings: password and other browsers' sessions. */
export function registerAccountRoutes(router, { auth, sessionHttp, loginLimiter }) {
  router.post(
    '/api/account/password',
    sessionHttp.requireUser(async (ctx) => {
      const input = validate(CHANGE_PASSWORD, await readJson(ctx.req));
      checkNewPassword(input.newPassword, 'newPassword');
      // Wrong current passwords are counted per user, so a stolen session cannot be used to guess it.
      const limitKey = `password|${ctx.session.user.id}`;
      const retryAfter = loginLimiter.retryAfterSeconds(limitKey);
      if (retryAfter > 0) throw tooManyRequests(retryAfter);
      try {
        const ended = await auth.changePassword({
          userId: ctx.session.user.id,
          token: sessionHttp.readToken(ctx.req),
          currentPassword: input.currentPassword,
          newPassword: input.newPassword,
        });
        loginLimiter.reset(limitKey);
        return { otherSessionsEnded: ended };
      } catch (error) {
        if (error instanceof HttpError && error.status === 422)
          loginLimiter.recordFailure(limitKey);
        throw error;
      }
    }),
  );

  router.post(
    '/api/account/sessions/revoke-others',
    sessionHttp.requireUser((ctx) => ({
      ended: auth.revokeOtherSessions(ctx.session.user.id, sessionHttp.readToken(ctx.req)),
    })),
  );
}
