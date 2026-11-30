import { readJson } from '../http/body.js';
import { validate } from '../lib/validate.js';
import { TEAM_ROLES } from '../services/team-service.js';
import { idParam } from './clients.js';

const INVITE = {
  email: { type: 'email', required: true, max: 254 },
  role: { type: 'enum', values: TEAM_ROLES, default: 'member' },
};

/** The team page: who is in the workspace, invitations, and leaving or removing people. */
export function registerTeamRoutes(router, { sessionHttp, teamService }) {
  router.get(
    '/api/app/team',
    sessionHttp.requireUser((ctx) =>
      teamService.list(ctx.session.workspace.id, {
        userId: ctx.session.user.id,
        role: ctx.session.workspace.role,
      }),
    ),
  );

  // Leaving is the one change every member may make, and only to themselves.
  router.post(
    '/api/app/team/leave',
    sessionHttp.requireUser((ctx) => {
      teamService.removeMember(ctx.session.workspace.id, ctx.session.user.id);
      return { left: true };
    }),
  );

  router.delete(
    '/api/app/team/members/:userId',
    sessionHttp.requireOwner((ctx) => {
      teamService.removeMember(ctx.session.workspace.id, idParam(ctx.params, 'userId'));
      return { removed: true };
    }),
  );

  router.post(
    '/api/app/invitations',
    sessionHttp.requireOwner(async (ctx) => {
      const input = validate(INVITE, await readJson(ctx.req));
      const invitation = teamService.invite(ctx.session.workspace.id, input, ctx.session.user.id);
      return { status: 201, body: { invitation } };
    }),
  );

  router.delete(
    '/api/app/invitations/:id',
    sessionHttp.requireOwner((ctx) => {
      teamService.revokeInvitation(ctx.session.workspace.id, idParam(ctx.params));
      return { revoked: true };
    }),
  );
}
