import { readJson } from '../http/body.js';
import { validate } from '../lib/validate.js';
import { TEAM_ROLES } from '../services/team-service.js';
import { idParam } from './clients.js';

const INVITE = {
  workspaceId: { type: 'integer', required: true, min: 1 },
  email: { type: 'email', required: true, max: 254 },
  role: { type: 'enum', values: TEAM_ROLES, default: 'member' },
};

/** The administrator area: accounts, workspaces and invitations across the whole installation. */
export function registerAdminRoutes(router, { sessionHttp, adminService }) {
  router.get(
    '/api/admin/users',
    sessionHttp.requireAdmin(() => ({ users: adminService.listUsers() })),
  );

  router.get(
    '/api/admin/workspaces',
    sessionHttp.requireAdmin(() => ({ workspaces: adminService.listWorkspaces() })),
  );

  router.get(
    '/api/admin/workspaces/:id',
    sessionHttp.requireAdmin((ctx) => ({
      workspace: adminService.workspaceDetail(idParam(ctx.params)),
    })),
  );

  router.get(
    '/api/admin/invites',
    sessionHttp.requireAdmin(() => ({ invitations: adminService.listInvitations() })),
  );

  router.post(
    '/api/admin/invites',
    sessionHttp.requireAdmin(async (ctx) => {
      const input = validate(INVITE, await readJson(ctx.req));
      const invitation = adminService.invite(input, ctx.session.user.id);
      return { status: 201, body: { invitation } };
    }),
  );
}
