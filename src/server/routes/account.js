import { readJson } from '../http/body.js';
import { HttpError, tooManyRequests } from '../lib/errors.js';
import { validate } from '../lib/validate.js';
import { checkNewPassword } from './auth.js';
import { sendWorkspaceExport } from './workspace.js';

const CHANGE_PASSWORD = {
  currentPassword: { type: 'raw', required: true },
  newPassword: { type: 'raw', required: true },
};

/**
 * The signed-in person's own account: sign-in settings (password, other browsers' sessions) and,
 * for a workspace owner, the data download and the deletion of the whole workspace.
 */
export function registerAccountRoutes(
  router,
  { auth, sessionHttp, loginLimiter, db, lifecycleService },
) {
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

  // The same file as /api/app/export; the account page and the settings view both link here.
  router.get(
    '/api/account/export',
    sessionHttp.requireOwner((ctx) => sendWorkspaceExport(ctx, db)),
  );

  // Deleting the workspace waits seven days, like deleting a client, so a mistake can be undone.
  router.get(
    '/api/account/deletion',
    sessionHttp.requireOwner((ctx) =>
      lifecycleService.getWorkspaceDeletion(ctx.session.workspace.id),
    ),
  );
  router.post(
    '/api/account/deletion-request',
    sessionHttp.requireOwner((ctx) =>
      lifecycleService.requestWorkspaceDeletion(ctx.session.workspace.id),
    ),
  );
  router.post(
    '/api/account/deletion-cancel',
    sessionHttp.requireOwner((ctx) =>
      lifecycleService.cancelWorkspaceDeletion(ctx.session.workspace.id),
    ),
  );
}
